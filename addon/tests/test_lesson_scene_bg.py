"""Run with Blender --background --factory-startup --python this_file."""
from __future__ import annotations

import json
import queue
import sys
from pathlib import Path
from tempfile import TemporaryDirectory

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "addon"))


def main() -> None:
    import bpy
    from msmd_guided import watcher

    class Capture:
        def __init__(self):
            self.messages = []
            self.inbox = queue.Queue()

        def enqueue(self, message):
            self.messages.append(message)

    original_scene = bpy.context.scene
    original_cube = original_scene.objects.get("Cube")
    assert original_cube is not None
    original_cube.location.x = 3.25

    # Force global ID collisions without modifying those user objects.
    user_scene = bpy.data.scenes.new("User Work")
    user_cylinder = bpy.data.meshes.new("Cylinder")
    user_cylinder_obj = bpy.data.objects.new("Cylinder", user_cylinder)
    user_scene.collection.objects.link(user_cylinder_obj)
    user_cube_mesh = bpy.data.meshes.new("User Cube Mesh")
    user_cube = bpy.data.objects.new("Cube", user_cube_mesh)
    user_scene.collection.objects.link(user_cube)
    saved_user_names = (user_cylinder_obj.name, user_cube.name)

    capture = Capture()
    watcher._server = capture
    watcher._studio = __import__("msmd_guided.studio", fromlist=["Studio"]).Studio()

    scene_count = len(bpy.data.scenes)
    watcher._handle_message({"type": "lesson_scene_begin", "request_id": "bad-id",
                             "lesson_id": "not-allowlisted"})
    assert capture.messages[-1]["type"] == "lesson_scene_result" and not capture.messages[-1]["ok"]
    assert len(bpy.data.scenes) == scene_count and not watcher._lesson_scenes.active
    watcher._handle_message({"type": "lesson_scene_begin", "lesson_id": "low-poly-car"})
    assert capture.messages[-1]["type"] == "lesson_scene_result" and not capture.messages[-1]["ok"]
    assert len(bpy.data.scenes) == scene_count
    watcher._handle_message({"type": "lesson_scene_end", "request_id": "x" * 129})
    assert capture.messages[-1]["type"] == "lesson_scene_result" and not capture.messages[-1]["ok"]

    # Starting from Edit Mode is rejected without changing scenes or committing
    # the user's in-progress mesh edit.
    original_view_layer = bpy.context.view_layer
    original_view_layer.objects.active = original_cube
    original_cube.select_set(True)
    assert bpy.ops.object.mode_set(mode="EDIT") == {"FINISHED"}
    watcher._handle_message({"type": "lesson_scene_begin", "request_id": "edit-reject",
                             "lesson_id": "low-poly-car"})
    assert not capture.messages[-1]["ok"]
    assert "Object Mode" in capture.messages[-1]["error"]
    assert bpy.context.mode.startswith("EDIT") and len(bpy.data.scenes) == scene_count
    assert bpy.ops.object.mode_set(mode="OBJECT") == {"FINISHED"}

    watcher._handle_message({"type": "lesson_scene_begin", "request_id": "begin-1",
                             "lesson_id": "low-poly-car"})
    ready = capture.messages[-1]
    assert ready["type"] == "lesson_scene_result" and ready["ok"], ready
    assert ready["object_names"]["Cube"] == "Cube", ready
    lesson_cube_name = ready["actual_object_names"]["Cube"]
    assert lesson_cube_name.startswith("Cube."), ready
    lesson_scene = watcher._lesson_scenes.scene
    assert lesson_scene and lesson_scene.name.startswith("Rivet Lesson")
    assert lesson_scene.objects.get(lesson_cube_name)
    assert lesson_scene.camera is not None and lesson_scene.camera.type == "CAMERA"
    camera = lesson_scene.camera
    assert tuple(round(v, 5) for v in camera.location) == (7.0, -7.0, 5.0)
    assert tuple(round(v, 5) for v in camera.rotation_euler) == (1.10932, 0.0, 0.7854)
    lights = [obj for obj in lesson_scene.objects if obj.type == "LIGHT"]
    assert len(lights) == 1 and lights[0].data.type == "POINT"
    assert tuple(round(v, 5) for v in lights[0].location) == (4.07624, -1.00545, 5.90386)
    assert original_scene.objects.get("Cube") == original_cube
    assert original_cube.location.x == 3.25
    assert (user_cylinder_obj.name, user_cube.name) == saved_user_names

    # Quest checks see factory-scene aliases despite Blender's global naming.
    cube = lesson_scene.objects.get(lesson_cube_name)
    cube.scale.y = 1.5
    snapshot = watcher.build_snapshot()
    assert any(obj["name"] == "Cube" and obj["scale"][1] == 1.5 for obj in snapshot["objects"])
    assert snapshot["object_aliases"][lesson_cube_name] == "Cube"
    assert snapshot["active_object"] == "Cube" and snapshot["selected"] == ["Cube"]

    # A second begin is rejected and cannot replace or restore the active
    # lesson scene behind the UI.
    watcher._handle_message({"type": "lesson_scene_begin", "request_id": "nested",
                             "lesson_id": "snowman"})
    assert not capture.messages[-1]["ok"]
    assert watcher._lesson_scenes.scene == lesson_scene
    assert bpy.data.scenes.get(lesson_scene.name) == lesson_scene

    # Two tutorial cylinders retain their expected lesson-local names while
    # the user's global Cylinder remains untouched.
    for _ in range(2):
        mesh = bpy.data.meshes.new("Cylinder mesh")
        obj = bpy.data.objects.new("Cylinder", mesh)
        lesson_scene.collection.objects.link(obj)
    snap = watcher.build_snapshot()
    lesson_cylinders = [obj["name"] for obj in snap["objects"] if obj["name"].startswith("Cylinder")]
    assert lesson_cylinders == ["Cylinder", "Cylinder.001"], lesson_cylinders
    assert watcher.checks.evaluate({"type": "scene_exists", "name": "Cylinder.001"}, snap, [])
    assert watcher.checks.evaluate({"type": "scene_missing", "name": "Cylinder.001"},
                                   {**snap, "objects": [o for o in snap["objects"] if o["name"] != "Cylinder.001"]}, [])
    assert user_scene.objects.get("Cylinder") == user_cylinder_obj
    assert (user_cylinder_obj.name, user_cube.name) == saved_user_names

    # Stopping a quest disarms verification, restores the old scene in GUI
    # mode, and leaves both the lesson scene and its work saved in the file.
    watcher._quest_id = "car"
    watcher._steps = [{"id": "final", "check": {"type": "saved"}}]
    watcher._step_by_id = {"final": watcher._steps[0]}
    watcher._active_step_id = "final"
    watcher._active_check = watcher._steps[0]["check"]
    watcher._handle_message({"type": "quest_stop", "request_id": "stop-1"})
    stopped = capture.messages[-1]
    assert stopped["type"] == "quest_stopped" and stopped["ok"]
    assert watcher._quest_id is None and watcher._active_step_id is None
    assert watcher._lesson_scenes.active
    watcher._handle_message({"type": "lesson_scene_end", "request_id": "end-1"})
    lesson_ended = capture.messages[-1]
    assert lesson_ended["type"] == "lesson_scene_result" and lesson_ended["ok"]
    assert bpy.data.scenes.get(lesson_scene.name) == lesson_scene
    assert lesson_scene.objects.get(lesson_cube_name) == cube
    assert original_scene.objects.get("Cube") == original_cube
    assert user_scene.objects.get("Cylinder") == user_cylinder_obj

    # Repeated lessons create fresh independent scenes; ending an inactive
    # lesson is harmless and never deletes the prior scene.
    watcher._handle_message({"type": "lesson_scene_begin", "request_id": "begin-2",
                             "lesson_id": "snowman"})
    ready2 = capture.messages[-1]
    assert ready2["ok"] and ready2["scene_name"] != lesson_scene.name
    edit_lesson_scene = watcher._lesson_scenes.scene
    edit_cube = bpy.data.objects.get(ready2["actual_object_names"]["Cube"])
    edit_view_layer = edit_lesson_scene.view_layers[0]
    with bpy.context.temp_override(scene=edit_lesson_scene, view_layer=edit_view_layer):
        edit_cube.select_set(True, view_layer=edit_view_layer)
        edit_view_layer.objects.active = edit_cube
        assert bpy.ops.object.mode_set(mode="EDIT") == {"FINISHED"}
        assert bpy.context.mode.startswith("EDIT")
        watcher._handle_message({"type": "lesson_scene_end", "request_id": "end-2"})
        assert bpy.context.mode == "OBJECT"
    ended = capture.messages[-1]
    assert ended["type"] == "lesson_scene_result" and ended["ok"]
    assert bpy.data.scenes.get(lesson_scene.name) == lesson_scene
    assert bpy.data.scenes.get(ready2["scene_name"]) is not None

    # Verify actual scene changes after previous steps have cached the sphere's name.
    for name in ("Sphere", "Belly", "Head"):
        user_scene.collection.objects.link(bpy.data.objects.new(name, bpy.data.meshes.new(name)))
    watcher._handle_message({"type": "lesson_scene_begin", "request_id": "snowman-run",
                             "lesson_id": "snowman"})
    snowman = watcher._lesson_scenes.scene
    quest = json.loads((ROOT / "quests" / "snowman" / "quest.json").read_text(encoding="utf-8"))
    watcher._handle_message({"type": "quest_load", "quest_id": quest["id"], "steps": quest["steps"]})

    def arm(step_id):
        watcher._handle_message({"type": "step_begin", "step_id": step_id})
        watcher.tick()
        assert watcher._active_step_id == step_id, step_id

    def confirmed(step_id):
        watcher._handle_message({"type": "snapshot_request"})
        watcher.tick()
        assert watcher._active_step_id is None, step_id
        assert any(m["type"] == "step_verified" and m["step_id"] == step_id for m in capture.messages), step_id

    with bpy.context.temp_override(scene=snowman, view_layer=snowman.view_layers[0]):
        arm("s0")
        bpy.data.objects.remove(snowman.view_layers[0].objects.active, do_unlink=True)
        confirmed("s0")
        arm("s1")
        bpy.ops.mesh.primitive_uv_sphere_add()
        sphere = snowman.view_layers[0].objects.active
        confirmed("s1")
        arm("s2")
        sphere.scale = (1.5, 1.5, 1.5)
        confirmed("s2")
        arm("s3")
        sphere.name = "Belly"
        confirmed("s3")
        arm("s4")
        bpy.ops.object.duplicate()
        head = snowman.view_layers[0].objects.active
        confirmed("s4")
        arm("s5")
        head.location.z = 2.0
        confirmed("s5")
        arm("s6")
        head.scale = (0.9, 0.9, 0.9)
        confirmed("s6")
        arm("s7")
        head.name = "Head"
        confirmed("s7")
        arm("s8")
        bpy.ops.mesh.primitive_cone_add()
        confirmed("s8")
        arm("s9")
        with TemporaryDirectory() as directory:
            bpy.ops.wm.save_as_mainfile(filepath=str(Path(directory) / "Snowman.blend"))
            confirmed("s9")

    assert any(m["type"] == "quest_complete" and m["quest_id"] == "snowman" for m in capture.messages)
    print("PASS all ten Snowman steps with existing Sphere, Belly, and Head objects")
    print("PASS lesson scene handoff background")


if __name__ == "__main__":
    main()
