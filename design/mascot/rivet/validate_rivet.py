"""Check the saved mechanical Rivet rig in a fresh Blender process.

Run: Blender --background --factory-startup rivet-v1.blend --python validate_rivet.py
This does not save or change the source file.
"""
import json
import math

import bpy
from mathutils import Vector
from mathutils.bvhtree import BVHTree


def bounds(obj):
    evaluated = obj.evaluated_get(bpy.context.evaluated_depsgraph_get())
    corners = [evaluated.matrix_world @ Vector(c) for c in evaluated.bound_box]
    return [[min(c[i] for c in corners) for i in range(3)],
            [max(c[i] for c in corners) for i in range(3)]]


def pose(**values):
    for key, value in values.items():
        control[key] = value
    control.update_tag()
    bpy.context.scene.frame_set(bpy.context.scene.frame_current + 1)
    bpy.context.view_layer.update()


def bvh(obj):
    evaluated = obj.evaluated_get(bpy.context.evaluated_depsgraph_get())
    mesh = evaluated.to_mesh()
    try:
        vertices = [evaluated.matrix_world @ v.co for v in mesh.vertices]
        faces = [tuple(p.vertices) for p in mesh.polygons]
        return BVHTree.FromPolygons(vertices, faces)
    finally:
        evaluated.to_mesh_clear()


def tagged(part):
    return [obj for obj in geometry if obj.get("rivet_part") == part]


root = bpy.data.objects.get("Rivet_Master")
control = bpy.data.objects.get("Rivet_Controls")
assert root and control, "The native file must expose the named rig controls."
collection = bpy.data.collections.get("Rivet")
assert collection, "The character needs its own collection."
geometry = [obj for obj in collection.all_objects if obj.type == "MESH"]
assert len(geometry) >= 15, "Expected separate editable mechanical parts."
for key in ("flight", "landing_gear", "rotor_phase", "blink", "claw_open"):
    assert key in control, f"Missing user control: {key}"
for obj in geometry:
    assert obj.get("rivet_part"), f"Unlabeled character part: {obj.name}"
    parent = obj.parent
    seen = set()
    while parent and parent != root:
        assert parent.name not in seen, "Parent hierarchy contains a cycle."
        seen.add(parent.name)
        parent = parent.parent
    assert parent == root, f"Part does not follow the master: {obj.name}"
    assert obj.data.vertices and obj.data.polygons, f"Empty mesh: {obj.name}"
    assert obj.data.materials, f"Missing material: {obj.name}"
    assert all(math.isfinite(c) for v in obj.data.vertices for c in v.co)

blades, hubs, feet, eyes = map(tagged, ("rotor_blade", "rotor_hub", "foot", "eye"))
assert len(blades) >= 2 and len(hubs) >= 2 and len(feet) >= 2 and len(eyes) >= 2
pose(flight=1.0, landing_gear=0.0, rotor_phase=0.0, blink=0.0, claw_open=0.0)
hover_hubs = {obj.name: obj.matrix_world.translation.copy() for obj in hubs}
hover_feet = {obj.name: bounds(obj) for obj in feet}
open_eyes = {obj.name: bounds(obj) for obj in eyes}
blade_matrices = {obj.name: obj.matrix_world.copy() for obj in blades}
claw_objects = tagged("caliper")
assert claw_objects, "Missing editable caliper hand."
closed_claw = {obj.name: obj.matrix_world.copy() for obj in claw_objects}

pose(rotor_phase=0.7, claw_open=1.0, blink=1.0)
assert any(sum(abs(obj.matrix_world[i][j] - blade_matrices[obj.name][i][j])
               for i in range(3) for j in range(3)) > 0.1 for obj in blades), "Rotor control does not rotate blades."
assert any(sum(abs(obj.matrix_world[i][j] - closed_claw[obj.name][i][j])
               for i in range(4) for j in range(4)) > 0.01 for obj in claw_objects), "Caliper control has no effect."
assert all((bounds(obj)[1][2] - bounds(obj)[0][2]) <
           (open_eyes[obj.name][1][2] - open_eyes[obj.name][0][2]) * 0.6
           for obj in eyes), "Blink should visibly close both eyes."

pose(flight=0.0, landing_gear=1.0, rotor_phase=0.0, blink=0.0)
assert all((obj.matrix_world.translation - hover_hubs[obj.name]).length > 0.1 for obj in hubs), "Rotor supports do not fold."
assert all(bounds(obj)[0][2] < hover_feet[obj.name][0][2] - 0.1 for obj in feet), "Landing feet do not extend."

# Check actual surface intersections along the folding path, not just silhouettes.
body = tagged("body") + tagged("face")
assert body
collision_checks = 0
for fraction in (0.0, 0.25, 0.5, 0.75, 1.0):
    for phase in (0.0, 0.7, 1.6):
        pose(flight=fraction, landing_gear=1.0 - fraction, rotor_phase=phase)
        body_trees = [(obj, bvh(obj)) for obj in body]
        blade_trees = {obj.name: bvh(obj) for obj in blades}
        for blade in blades:
            for obj, tree in body_trees:
                assert not blade_trees[blade.name].overlap(tree), f"Blade intersects {obj.name} at flight={fraction}, phase={phase}: {blade.name}"
                collision_checks += 1
        for first in blades:
            for second in blades:
                if first.name < second.name and first.get("rivet_side") != second.get("rivet_side"):
                    assert not blade_trees[first.name].overlap(blade_trees[second.name]), f"The two rotors intersect at flight={fraction}, phase={phase}."

drivers = [curve for obj in bpy.data.objects if obj.animation_data
           for curve in obj.animation_data.drivers]
assert drivers and all(curve.is_valid for curve in drivers), "A saved rig driver is invalid."
assert bpy.context.scene.camera and bpy.context.scene.camera.name == "Rivet_Camera"
assert bpy.context.scene.render.film_transparent, "Mascot output needs an alpha background."
print("RIVET VALIDATION OK " + json.dumps({
    "editable_meshes": len(geometry), "vertices": sum(len(obj.data.vertices) for obj in geometry),
    "drivers": len(drivers), "fold_path_surface_checks": collision_checks,
    "checks": ["saved rig reload", "master hierarchy", "fold rotors", "extend feet", "spin blades", "blink", "caliper", "blade clearance"],
}))
