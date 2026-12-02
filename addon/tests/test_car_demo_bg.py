"""Run with Blender --background --factory-startup --python this_file."""

from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "addon"))


def main():
    import bpy
    from msmd_guided import watcher
    from msmd_guided.car_demo import PART_KEY, STAGES
    from msmd_guided.server import _INBOUND_TYPES

    class Capture:
        def enqueue(self, message):
            self.last = message

    def send(message_type, **payload):
        watcher._handle_message({"type": message_type, "request_id": "test", **payload})
        assert capture.last["type"] == "lesson_scene_result"
        return capture.last

    def build(action, **payload):
        return send("lesson_car_action", action=action, **payload)

    capture = Capture()
    watcher._server = capture
    workshop = bpy.context.scene
    workshop_cube = workshop.objects.get("Cube")
    assert "lesson_car_action" in _INBOUND_TYPES
    assert not build("body")["ok"]

    started = send("lesson_scene_begin", lesson_id="car-demo")
    assert started["ok"] and started["car_demo"] == {"completed": [], "color": None}, started
    scene = bpy.context.scene
    assert scene != workshop and scene.camera
    assert not any(obj.get(PART_KEY) for obj in scene.objects)
    assert not build("wheels")["ok"]
    assert not build("body", color="coral")["ok"]
    assert not build("body", request_id="")["ok"]
    assert not build([])["ok"]
    assert not build("execute_python")["ok"]
    bpy.context.window.scene = workshop
    assert not build("body")["ok"]
    bpy.context.window.scene = scene

    for index, action in enumerate(STAGES):
        parameters = {}
        if action == "paint":
            assert not build(action)["ok"]
            assert not build(action, color="purple")["ok"]
            parameters["color"] = "sky"
        response = build(action, **parameters)
        assert response["ok"], response
        assert response["car_demo"]["completed"] == list(STAGES[:index + 1])
        assert build("inspect")["car_demo"] == response["car_demo"]
        count = len(scene.objects)
        assert build(action, **parameters)["car_demo"] == response["car_demo"]
        assert len(scene.objects) == count

    parts = {obj.get(PART_KEY): obj for obj in scene.objects if obj.get(PART_KEY)}
    assert len(parts) == 29 and all(obj.data.polygons for obj in parts.values())
    assert len([key for key in parts if key.endswith("_tire")]) == 4
    assert parts["roof"].data.materials[0] == parts["body"].data.materials[0]
    assert build("paint", color="mint")["car_demo"]["color"] == "sky"

    # Real scene inspection discovers a removed wheel. Redoing the stage
    # rebuilds just the missing tire and preserves hand edits to other parts.
    parts["rear_left_tire"].location.z += 0.2
    edited_location = parts["rear_left_tire"].location.copy()
    bpy.data.objects.remove(parts["front_left_tire"], do_unlink=True)
    assert build("inspect")["car_demo"] == {"completed": ["body"], "color": None}
    assert build("wheels")["car_demo"]["completed"] == list(STAGES)
    assert parts["rear_left_tire"].location == edited_location

    ended = send("lesson_scene_end")
    assert ended["ok"] and not build("inspect")["ok"]
    assert bpy.context.scene == workshop and workshop.objects.get("Cube") == workshop_cube
    assert bpy.data.scenes.get(scene.name) == scene
    assert sum(obj.get(PART_KEY) is not None for obj in scene.objects) == 29
    print("PASS car demo staged Blender lesson and scene isolation")


if __name__ == "__main__":
    main()
