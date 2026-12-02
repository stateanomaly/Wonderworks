"""Run with Blender --background --factory-startup --python this_file."""
from __future__ import annotations

import copy
import math
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "addon"))


def main():
    import bpy
    from mathutils import Vector
    from msmd_guided import studio

    original = bpy.context.scene
    cube = original.objects["Cube"]
    cube["keep_manual_work"] = "untouched"
    cube.location.x = 11
    modifier = cube.modifiers.new("Manual Bevel", "BEVEL")
    mesh = cube.data
    original_camera = original.camera
    camera_location = tuple(original_camera.location) if original_camera else None
    original_objects = tuple(original.objects)
    views = [space for screen in bpy.data.screens for area in screen.areas
             if area.type == "VIEW_3D" for space in area.spaces if space.type == "VIEW_3D"]
    assert views
    original_views = [(tuple(space.region_3d.view_location), space.region_3d.view_distance,
                       space.shading.type, space.shading.color_type) for space in views]
    engine = studio.Studio()
    revision = engine.snapshot()["revision"]
    plan = {
        "version": 1, "title": "My Colorful Robot", "description": "An editable primitive sketch",
        "parts": [
            {"id": "body", "name": "Body", "shape": "cube", "position": [0, 0, 20],
             "dimensions": [40, 30, 25], "rotation": [0, 0, 15], "color": "coral"},
            {"id": "head", "name": "Head", "shape": "sphere", "position": [0, 0, 43],
             "dimensions": [22, 20, 22], "rotation": [0, 0, 0], "color": "cream"},
            {"id": "arm", "name": "Arm", "shape": "cylinder", "position": [28, 0, 20],
             "dimensions": [8, 8, 28], "rotation": [0, 40, 0], "color": "sky"},
            {"id": "hat", "name": "Hat", "shape": "cone", "position": [0, 0, 60],
             "dimensions": [18, 18, 20], "rotation": [0, 0, -30], "color": "sunny"},
        ],
    }
    # Exercise framing of multiple rotated parts near the edge of the allowed
    # coordinate range, far from Blender's default origin view.
    for part in plan["parts"]:
        part["position"] = [part["position"][0] + 180,
                            part["position"][1] - 160,
                            part["position"][2] + 100]

    use_current_revision = object()
    def request(request_id, concept=plan, expected=use_current_revision):
        return {"type": "studio_request", "request_id": request_id,
                "expected_revision": revision if expected is use_current_revision else expected,
                "action": {"kind": "import_concept", "concept": concept}}

    invalids = []
    bad = copy.deepcopy(plan); bad["parts"][2]["dimensions"][1] = True; invalids.append(bad)
    bad = copy.deepcopy(plan); bad["parts"][2]["position"][0] = 251; invalids.append(bad)
    bad = copy.deepcopy(plan); bad["parts"][2]["id"] = "body"; invalids.append(bad)
    bad = copy.deepcopy(plan); bad["parts"][2]["code"] = "run this"; invalids.append(bad)
    bad = copy.deepcopy(plan); bad["title"] = " "; invalids.append(bad)
    scene_count = len(bpy.data.scenes)
    mesh_count = len(bpy.data.meshes)
    collection_count = len(bpy.data.collections)
    material_count = len(bpy.data.materials)
    for index, invalid in enumerate(invalids):
        result = engine.handle(request(f"invalid-{index}", invalid))
        assert not result["ok"], result
        assert bpy.context.scene == original and len(bpy.data.scenes) == scene_count
        assert tuple(original.objects) == original_objects and cube.data == mesh

    stale = engine.handle(request("stale", expected=revision - 1))
    assert not stale["ok"] and bpy.context.scene == original
    assert not engine.handle(request("missing-revision") | {"expected_revision": None})["ok"]

    # An original scene may contain manual advanced edits; the import never
    # checkpoints or rebuilds them.
    assert cube.modifiers.get("Manual Bevel") == modifier
    bpy.ops.object.select_all(action="DESELECT")
    cube.select_set(True)
    bpy.context.view_layer.objects.active = cube
    bpy.ops.object.mode_set(mode="EDIT")
    assert not engine.handle(request("edit-mode", expected=engine.snapshot()["revision"]))["ok"]
    assert bpy.context.mode.startswith("EDIT") and bpy.context.scene == original
    bpy.ops.object.mode_set(mode="OBJECT")
    revision = engine.snapshot()["revision"]

    # Force a construction error after one part; rollback removes the incomplete
    # scene and leaves the prior scene and its objects as the same datablocks.
    real_add = engine._add
    def fail_after_first(*args, **kwargs):
        real_add(*args, **kwargs)
        raise RuntimeError("injected construction failure")
    engine._add = fail_after_first
    failed = engine.handle(request("construction-error"))
    assert not failed["ok"], failed
    assert bpy.context.scene == original and len(bpy.data.scenes) == scene_count
    assert len(bpy.data.meshes) == mesh_count
    assert len(bpy.data.collections) == collection_count
    assert len(bpy.data.materials) == material_count
    assert tuple(original.objects) == original_objects and cube.data == mesh
    assert [(tuple(space.region_3d.view_location), space.region_3d.view_distance,
             space.shading.type, space.shading.color_type) for space in views] == original_views
    assert original.camera == original_camera
    if original_camera:
        assert tuple(original_camera.location) == camera_location
    engine._add = real_add

    imported_request = request("send")
    imported = engine.handle(imported_request, session_id=7)
    assert imported["ok"], imported
    concept_scene = bpy.context.scene
    assert concept_scene != original and len(bpy.data.scenes) == scene_count + 1
    assert concept_scene.name.startswith("Concept Sketch - My Colorful Robot")
    assert imported["snapshot"]["concept_title"] == plan["title"]
    assert imported["snapshot"]["can_undo"] is False
    assert len(imported["snapshot"]["objects"]) == len(plan["parts"])
    assert set(engine._ids()) == {p["id"] for p in plan["parts"]}
    assert imported["snapshot"]["selected_ids"] == [plan["parts"][0]["id"]]
    for part in plan["parts"]:
        obj = engine._ids()[part["id"]]
        assert obj.type == "MESH" and obj.name.startswith(part["name"])
        assert obj.get(studio.ROLE_KEY) == part["id"]
        assert obj.rotation_mode == "XYZ"
        for actual, desired in zip(obj.location, part["position"]):
            assert math.isclose(actual, desired, abs_tol=1e-5)
        for actual, desired in zip(obj.scale, (d / 2 for d in part["dimensions"])):
            assert math.isclose(actual, desired, abs_tol=1e-5)
        for actual, desired in zip(obj.rotation_euler, (math.radians(v) for v in part["rotation"])):
            assert math.isclose(actual, desired, abs_tol=1e-5)
        assert obj.get("msmd_studio_color") == part["color"]
        assert tuple(round(v, 4) for v in obj.color) == tuple(round(v, 4) for v in studio.COLORS[part["color"]])
        for actual, desired in zip(obj.material_slots[0].material.diffuse_color, studio.COLORS[part["color"]]):
            assert math.isclose(actual, desired, abs_tol=1e-5)
    points = [obj.matrix_world @ Vector(corner) for obj in engine._objects()
              for corner in obj.bound_box]
    low = Vector(tuple(min(point[axis] for point in points) for axis in range(3)))
    high = Vector(tuple(max(point[axis] for point in points) for axis in range(3)))
    center = (low + high) / 2
    radius = (high - low).length / 2
    assert center.x > 170 and center.y < -150 and center.z > 120
    for space in views:
        assert space.shading.type == "SOLID" and space.shading.color_type == "MATERIAL"
        assert (space.region_3d.view_location - center).length < 1e-4
        assert space.region_3d.view_distance >= radius * 3
        assert space.clip_end >= 10000
    assert original.objects["Cube"] == cube and cube.data == mesh
    assert tuple(original.objects) == original_objects
    assert cube["keep_manual_work"] == "untouched" and cube.location.x == 11
    assert cube.modifiers.get("Manual Bevel") == modifier
    assert original.camera == original_camera
    if original_camera:
        assert tuple(original_camera.location) == camera_location

    duplicate = engine.handle(imported_request, session_id=7)
    assert duplicate == imported and len(bpy.data.scenes) == scene_count + 1
    conflict = copy.deepcopy(imported_request)
    conflict["action"]["concept"]["title"] = "Changed"
    assert not engine.handle(conflict, session_id=7)["ok"]
    assert len(bpy.data.scenes) == scene_count + 1
    print("PASS concept scene handoff background")


if __name__ == "__main__":
    main()
