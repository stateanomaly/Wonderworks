"""Run with Blender --background --factory-startup --python this_file."""
from __future__ import annotations

import os
from pathlib import Path
import sys
import tempfile
import traceback

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "addon"))


def main() -> None:
    import bpy
    from msmd_guided import studio, watcher

    original_objects = set(bpy.context.scene.objects)
    original_selected = {o.name for o in bpy.context.selected_objects}
    original_path = bpy.data.filepath
    engine = studio.Studio()
    sequence = 0

    def call(kind, **action):
        nonlocal sequence
        sequence += 1
        return engine.handle({"type": "studio_request", "request_id": str(sequence),
                              "action": {"kind": kind, **action}})

    result = call("start_creature")
    assert result["ok"], result
    snap = result["snapshot"]
    assert len(snap["objects"]) >= 8
    assert all("id" in o and o["dimensions"] for o in snap["objects"])
    assert all(o.name in bpy.context.scene.objects for o in original_objects)
    assert "Cube" in bpy.context.scene.objects
    assert max(o["dimensions"][2] for o in snap["objects"]) >= 25
    ear = next(o for o in snap["objects"] if o["name"] == "Left Ear")
    ear_mesh = engine._ids()[ear["id"]].data
    bottom_z = min(v.co.z for v in ear_mesh.vertices)
    top_z = max(v.co.z for v in ear_mesh.vertices)
    bottom_radius = max((v.co.x ** 2 + v.co.y ** 2) ** 0.5 for v in ear_mesh.vertices if abs(v.co.z - bottom_z) < 0.001)
    top_radius = max((v.co.x ** 2 + v.co.y ** 2) ** 0.5 for v in ear_mesh.vertices if abs(v.co.z - top_z) < 0.001)
    assert bottom_radius > top_radius  # ear tip points upward
    views = [space for screen in bpy.data.screens for area in screen.areas
             if area.type == "VIEW_3D" for space in area.spaces if space.type == "VIEW_3D"]
    assert views and all(space.shading.color_type == "MATERIAL" for space in views)
    assert call("undo")["ok"]
    assert len(engine._objects()) == 0
    assert {o.name for o in bpy.context.selected_objects} == original_selected
    restored = call("redo")
    assert restored["ok"] and len(engine._objects()) == len(snap["objects"])
    snap = restored["snapshot"]
    head = next(o for o in snap["objects"] if o["role"] == "head")
    head_id = head["id"]
    assert engine._ids()[head_id].select_get()

    # Mouse-like native selection changes advance the optimistic revision.
    rev = snap["revision"]
    engine._ids()[head_id].select_set(False)
    snap = engine.snapshot()
    assert snap["revision"] == rev + 1
    stale = engine.handle({"type": "studio_request", "request_id": "stale",
                           "expected_revision": rev,
                           "action": {"kind": "move", "target_ids": [head_id], "delta": [5, 0, 0]}})
    assert not stale["ok"] and engine._ids()[head_id].location.x == 0

    before = list(engine._ids()[head_id].location)
    moved = call("move", target_ids=[head_id], delta=[5, 0, 0])
    assert moved["ok"] and engine._ids()[head_id].location.x == 5, moved
    selected = call("select", target_ids=[ear["id"]])
    assert selected["ok"] and selected["snapshot"]["can_undo"]
    undo = call("undo")
    # Selection should not consume an app undo step: the move is undone.
    assert undo["ok"] and list(engine._ids()[head_id].location) == before, undo
    assert engine._ids()[ear["id"]].select_get()
    redo = call("redo")
    assert redo["ok"] and engine._ids()[head_id].location.x == 5, redo

    count = len(engine._objects())
    duplicate_message = {"type": "studio_request", "request_id": "dup",
                         "action": {"kind": "duplicate", "target_ids": [head_id]}}
    first = engine.handle(duplicate_message, session_id=3)
    second = engine.handle(duplicate_message, session_id=3)
    assert first == second and len(engine._objects()) == count + 1
    copy_id = next(o["id"] for o in first["snapshot"]["objects"]
                   if o["name"].startswith("Head Copy"))
    assert first["snapshot"]["selected_ids"] == [copy_id]
    assert not engine._ids()[head_id].select_get()
    assert engine._ids()[copy_id].select_get()
    assert call("color", target_ids=first["snapshot"]["selected_ids"], color="sky")["ok"]
    assert engine._ids()[copy_id].get("msmd_studio_color") == "sky"
    assert engine._ids()[head_id].get("msmd_studio_color") == "coral"
    changed = dict(duplicate_message)
    changed["action"] = {"kind": "remove", "target_ids": [head_id]}
    assert not engine.handle(changed, session_id=3)["ok"]
    assert len(engine._objects()) == count + 1

    assert not call("resize", target_ids=[head_id], factor=float("nan"))["ok"]
    assert not call("add_shape", shape="script")["ok"]
    assert not call("move", target_ids=["other-object"], delta=[1, 2, 3])["ok"]
    assert call("color", target_ids=[head_id], color="mint")["ok"]
    assert call("rotate", target_ids=[head_id], axis="z", degrees=25)["ok"]
    added = call("add_shape", shape="cube")
    assert added["ok"] and len(added["snapshot"]["objects"]) == count + 2, added
    diagnostics = call("check_print")
    assert diagnostics["ok"] and len(diagnostics["data"]["parts"]) == count + 2

    with tempfile.TemporaryDirectory(prefix="msmd-studio-") as directory:
        export_message = {"type": "studio_request", "request_id": "export",
                          "export_dir": directory, "action": {"kind": "export_stl"}}
        exported = engine.handle(export_message)
        assert exported["ok"], exported
        export_path = Path(exported["data"]["path"])
        assert export_path.is_file() and export_path.stat().st_size > 1000
        text = export_path.read_text()
        assert "vertex " in text and "solid MSMD_Creature" in text
        assert exported["data"]["unioned"] and exported["data"]["non_manifold_edges"] == 0
        assert exported["data"]["parts"] == count + 2
        z_values = [float(line.split()[3]) for line in text.splitlines() if line.strip().startswith("vertex ")]
        assert 80 < max(z_values) < 100  # numeric STL coordinates are millimetres
        assert exported == engine.handle(export_message)
        saved = engine.handle({"type": "studio_request", "request_id": "save",
                               "export_dir": directory, "action": {"kind": "save"}})
        assert saved["ok"], saved
        assert Path(saved["data"]["path"]).is_file()
        assert bpy.data.filepath == original_path

    # Watcher snapshot and inbox path preserve the guided protocol shape.
    snap = watcher.build_snapshot()
    assert snap["studio"]["objects"] and "selected" in snap
    class Capture:
        def __init__(self):
            self.messages = []

        def enqueue(self, message):
            self.messages.append(message)

    capture = Capture()
    watcher._server = capture
    watcher._studio = engine
    watcher._handle_message({"type": "studio_request", "request_id": "route",
                             "_session_id": 99, "action": {"kind": "inspect"}})
    assert capture.messages[-1]["type"] == "studio_result"
    assert capture.messages[-1]["snapshot"]["objects"]

    # Manual complex edits change revision, discard old checkpoints, and are
    # rejected before a new app checkpoint could silently erase those edits.
    head_obj = engine._ids()[head_id]
    rev = engine.snapshot()["revision"]
    modifier = head_obj.modifiers.new("Manual Bevel", "BEVEL")
    changed = engine.snapshot()
    assert changed["revision"] == rev + 1 and not changed["can_undo"]
    assert not call("move", target_ids=[head_id], delta=[1, 0, 0])["ok"]
    head_obj.modifiers.remove(modifier)
    engine.snapshot()
    rev = engine.snapshot()["revision"]
    head_obj.parent = bpy.context.scene.objects["Cube"]
    assert engine.snapshot()["revision"] == rev + 1
    assert not call("move", target_ids=[head_id], delta=[1, 0, 0])["ok"]
    head_obj.parent = None
    engine.snapshot()
    material = head_obj.material_slots[0].material
    rev = engine.snapshot()["revision"]
    material.diffuse_color = (0.1, 0.2, 0.3, 1)
    assert engine.snapshot()["revision"] == rev + 1
    assert not call("move", target_ids=[head_id], delta=[1, 0, 0])["ok"]

    rev = engine.snapshot()["revision"]
    other_scene = bpy.data.scenes.new("Studio Revision Test")
    current_scene = bpy.context.scene
    bpy.context.window.scene = other_scene
    assert engine.snapshot()["revision"] == rev + 1
    bpy.context.window.scene = current_scene
    rev = engine.snapshot()["revision"]
    bpy.context.view_layer.objects.active = head_obj
    head_obj.select_set(True)
    bpy.ops.object.mode_set(mode="EDIT")
    assert engine.snapshot()["revision"] > rev
    assert not call("move", target_ids=[head_id], delta=[1, 0, 0])["ok"]
    bpy.ops.object.mode_set(mode="OBJECT")
    test_rover(bpy, studio)
    print("PASS studio background")


def test_rover(bpy, studio) -> None:
    previous_scene = bpy.context.scene
    scene = bpy.data.scenes.new("Rolling Rover Test")
    bpy.context.window.scene = scene
    bpy.ops.mesh.primitive_cube_add()
    original = bpy.context.object
    original.name = "Original User Cube"
    engine = studio.Studio()
    sequence = 0

    def call(kind, **fields):
        nonlocal sequence
        sequence += 1
        return engine.handle({"type": "studio_request", "request_id": "rover-" + str(sequence),
                              "action": {"kind": kind, **fields}})

    try:
        started = call("start_rover")
        assert started["ok"], started
        snap = started["snapshot"]
        engineering = snap["engineering"]
        assert len(snap["objects"]) == 9
        assert engineering["project"] == "rolling-rover" and engineering["configurable"], engineering
        assert engineering["parameters"] == {
            "wheel_diameter_mm": 32.0, "wheelbase_mm": 80.0, "track_width_mm": 64.0}
        assert engineering["metrics"] == {
            "side_clearance_mm": 4.0, "ground_clearance_mm": 23.0, "axle_overhang_mm": 0.0}
        assert all(item["ok"] for item in engineering["checks"])
        assert "No rolling" in engineering["notice"]
        assert original.name in scene.objects
        roles = {obj["role"]: obj for obj in snap["objects"]}
        assert set(roles) == set(studio.ROVER_ROLES)
        undone_start = call("undo")
        assert undone_start["ok"] and not undone_start["snapshot"]["objects"]
        assert "engineering" not in undone_start["snapshot"]
        assert original.name in scene.objects
        redone_start = call("redo")
        assert redone_start["ok"] and redone_start["snapshot"]["engineering"]["configurable"]
        assert {obj["id"] for obj in redone_start["snapshot"]["objects"]} == {
            obj["id"] for obj in snap["objects"]}
        for role, expected in (("rover_wheel_fl", (8.0, 32.0, 32.0)),
                               ("rover_axle_front", (75.0, 5.0, 5.0))):
            obj = engine._ids()[roles[role]["id"]]
            lower, upper = engine._world_bounds(obj)
            assert all(abs(float(upper[i] - lower[i]) - expected[i]) < 0.01 for i in range(3))
        assert not call("start_creature")["ok"]
        assert not call("start_rover")["ok"]

        assert not call("configure_rover")["ok"]
        assert not call("configure_rover", wheel_diameter_mm=float("nan"))["ok"]
        assert not call("configure_rover", wheelbase_mm=121)["ok"]
        assert not call("configure_rover", track_width_mm=True)["ok"]
        assert not call("configure_rover", unsupported=1)["ok"]
        stale = engine.handle({"type": "studio_request", "request_id": "rover-stale",
                               "expected_revision": snap["revision"] - 1,
                               "action": {"kind": "configure_rover", "wheelbase_mm": 100}})
        assert not stale["ok"]

        configured = call("configure_rover", wheel_diameter_mm=40,
                          wheelbase_mm=100, track_width_mm=80)
        assert configured["ok"], configured
        engineering = configured["snapshot"]["engineering"]
        assert engineering["configurable"]
        assert engineering["parameters"] == {
            "wheel_diameter_mm": 40.0, "wheelbase_mm": 100.0, "track_width_mm": 80.0}
        assert engineering["metrics"] == {
            "side_clearance_mm": 12.0, "ground_clearance_mm": 27.0, "axle_overhang_mm": 0.0}
        assert call("undo")["snapshot"]["engineering"]["parameters"] == studio.ROVER_DEFAULTS
        assert call("redo")["snapshot"]["engineering"]["parameters"] == engineering["parameters"]

        narrow = call("configure_rover", track_width_mm=54)
        assert narrow["ok"]
        check = narrow["snapshot"]["engineering"]
        assert check["configurable"] and check["metrics"]["side_clearance_mm"] == -1.0
        assert not next(item for item in check["checks"] if item["id"] == "side_clearance")["ok"]
        long = call("configure_rover", wheelbase_mm=120)
        assert long["ok"]
        check = long["snapshot"]["engineering"]
        assert check["metrics"]["axle_overhang_mm"] == 5.0
        assert not next(item for item in check["checks"] if item["id"] == "axle_on_deck")["ok"]

        wheel_id = roles["rover_wheel_fl"]["id"]
        wheel = engine._ids()[wheel_id]
        wheel.location.x += 1
        changed = engine.snapshot()
        assert not changed["engineering"]["configurable"] and not changed["can_undo"]
        assert not call("configure_rover", track_width_mm=64)["ok"]
        wheel.location.x -= 1
        assert engine.snapshot()["engineering"]["configurable"]

        added = call("add_shape", shape="cube")
        assert added["ok"] and not added["snapshot"]["engineering"]["configurable"]
        assert not call("configure_rover", wheelbase_mm=80)["ok"]
        assert call("undo")["snapshot"]["engineering"]["configurable"]
        removed = call("remove", target_ids=[wheel_id])
        assert removed["ok"] and not removed["snapshot"]["engineering"]["configurable"]
        assert not call("configure_rover", wheelbase_mm=80)["ok"]
        assert original.name in scene.objects
    finally:
        bpy.context.window.scene = previous_scene


if __name__ == "__main__":
    try:
        main()
        status = 0
    except Exception:
        traceback.print_exc()
        status = 1
    sys.stdout.flush()
    sys.stderr.flush()
    os._exit(status)
