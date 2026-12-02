"""Render the actual native model in hover and landed poses; never save the master.

Blender --background --factory-startup rivet-v1.blend --python render_rivet.py -- --output-dir previews/v1
"""
import argparse
import json
import math
from pathlib import Path
import sys

import bpy
from mathutils import Vector

parser = argparse.ArgumentParser()
parser.add_argument("--output-dir", required=True)
parser.add_argument("--size", type=int, default=1000)
parser.add_argument("--quick", action="store_true")
parser.add_argument("--motion", action="store_true", help="also render a four-second rig demonstration")
parser.add_argument("--frames", type=int, default=48)
args = parser.parse_args(sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else [])
directory = Path(args.output_dir).resolve()
directory.mkdir(parents=True, exist_ok=True)
scene = bpy.context.scene
control = bpy.data.objects["Rivet_Controls"]
scene.render.resolution_x = args.size
scene.render.resolution_y = args.size
scene.render.resolution_percentage = 100
scene.render.image_settings.file_format = "PNG"
scene.render.image_settings.color_mode = "RGBA"
scene.render.film_transparent = True
if args.quick:
    scene.render.engine = "BLENDER_WORKBENCH"
    scene.display.shading.light = "STUDIO"
    scene.display.shading.color_type = "MATERIAL"
    scene.display.shading.show_cavity = True


def set_pose(values):
    for key, value in values.items():
        if key in control:
            control[key] = value
    control.update_tag()
    scene.frame_set(scene.frame_current + 1)
    bpy.context.view_layer.update()


def landing_plinth():
    feet = [obj for obj in bpy.data.objects if obj.type == "MESH" and obj.get("rivet_part") == "foot"]
    assert feet
    points = [obj.matrix_world @ Vector(corner) for obj in feet for corner in obj.bound_box]
    bottom = min(point.z for point in points)
    x_mid = (min(p.x for p in points) + max(p.x for p in points)) / 2
    y_mid = (min(p.y for p in points) + max(p.y for p in points)) / 2
    width = max(p.x for p in points) - min(p.x for p in points) + 1.2
    depth = max(p.y for p in points) - min(p.y for p in points) + 0.8
    bpy.ops.mesh.primitive_cube_add(size=1, location=(x_mid, y_mid, bottom - 0.17))
    obj = bpy.context.object
    obj.name = "Preview landing ledge"
    obj.dimensions = (width, depth, 0.34)
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    bevel = obj.modifiers.new("Soft ledge edges", "BEVEL")
    bevel.width, bevel.segments = 0.12, 4
    material = bpy.data.materials.new("Preview warm ivory")
    material.diffuse_color = (0.8, 0.72, 0.55, 1)
    material.use_nodes = True
    bsdf = material.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (0.8, 0.72, 0.55, 1)
    bsdf.inputs["Roughness"].default_value = 0.55
    obj.data.materials.append(material)
    return obj


outputs = []
for label, values in [
    ("hover", {"flight": 1.0, "landing_gear": 0.0, "rotor_phase": math.pi / 8, "blink": 0.0, "claw_open": 0.4, "smile": 0.75}),
    ("landed", {"flight": 0.0, "landing_gear": 1.0, "rotor_phase": 0.0, "blink": 0.0, "claw_open": 0.2, "smile": 0.55}),
]:
    set_pose(values)
    ledge = landing_plinth() if label == "landed" else None
    target = directory / f"rivet-{label}.png"
    scene.render.filepath = str(target)
    bpy.ops.render.render(write_still=True)
    outputs.append(str(target))
    if ledge:
        bpy.data.objects.remove(ledge, do_unlink=True)
print("RIVET PREVIEWS OK " + json.dumps(outputs))

if args.motion:
    assert 12 <= args.frames <= 120
    root = bpy.data.objects["Rivet_Master"]
    original_location = root.location.copy()
    original_rotation = root.rotation_euler.copy()
    set_pose({"flight": 0.0, "landing_gear": 1.0, "rotor_phase": 0.0, "blink": 0.0})
    landing_plinth()
    frame_dir = directory / "frames"
    frame_dir.mkdir(exist_ok=True)
    phase = 0.0
    hand = bpy.data.objects.get("Arm_R")
    hand_rotation = hand.rotation_euler.copy() if hand else None
    for index in range(args.frames):
        t = index / (args.frames - 1)
        amount = min(1.0, t / 0.28, (1.0 - t) / 0.28)
        flight = amount * amount * (3.0 - 2.0 * amount)
        phase += 1.1 * flight
        blink = max(0.0, 1.0 - abs(t - 0.58) / 0.045)
        set_pose({"flight": flight, "landing_gear": 1.0 - flight,
                  "rotor_phase": phase, "blink": blink,
                  "claw_open": 0.3 + 0.25 * math.sin(t * math.pi * 2) ** 2,
                  "smile": 0.75})
        root.location = original_location + Vector((0, 0, flight * (0.28 + 0.025 * math.sin(t * math.pi * 6))))
        root.rotation_euler = original_rotation
        root.rotation_euler[1] += 0.025 * math.sin(t * math.pi * 2) * flight
        if hand:
            hand.rotation_euler = hand_rotation
            hand.rotation_euler[1] -= 0.18 * math.sin(t * math.pi * 6) * flight
        bpy.context.view_layer.update()
        scene.render.filepath = str(frame_dir / f"frame_{index + 1:04d}.png")
        bpy.ops.render.render(write_still=True)
    print("RIVET MOTION FRAMES OK " + json.dumps({"directory": str(frame_dir), "frames": args.frames, "fps": args.frames / 4}))
