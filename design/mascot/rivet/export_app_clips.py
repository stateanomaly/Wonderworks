"""Render Rivet's native rig into the four app animation clips.

Run from the repository root:
  blender --background --factory-startup design/mascot/rivet/rivet-v1.blend \
    --python-exit-code 1 --python design/mascot/rivet/export_app_clips.py -- \
    --output-dir webapp/assets/rivet

The saved .blend is only read. Each transparent PNG is rendered from its actual
geometry, materials, camera, and arm/rotor controls in a fresh Blender process.
"""

from __future__ import annotations

import argparse
import json
import math
from pathlib import Path
import shutil
import sys

import bpy
from mathutils import Vector


FPS = 24
CLIPS = {"idle": 48, "wave": 40, "thumbsup": 32, "dance": 48}

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--output-dir", type=Path, required=True)
parser.add_argument("--size", type=int, default=320)
parser.add_argument("--clip", choices=(*CLIPS, "all"), action="append", default=[])
args = parser.parse_args(sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else [])
if not 256 <= args.size <= 1024:
    parser.error("--size must be between 256 and 1024")

scene = bpy.context.scene
assert scene.get("rivet_schema") == "rivet-native-rig-v1", "Open rivet-v1.blend before exporting"
control = bpy.data.objects["Rivet_Controls"]
root = bpy.data.objects["Rivet_Master"]
arms = {side: bpy.data.objects[f"Arm_{side}"] for side in ("L", "R")}
elbows = {side: bpy.data.objects[f"Elbow_{side}"] for side in ("L", "R")}
wrists = {side: bpy.data.objects[f"Wrist_{side}"] for side in ("L", "R")}
original_location = root.location.copy()
original_rotation = root.rotation_euler.copy()
original_pivots = {
    obj.name: obj.rotation_euler.copy()
    for obj in (*arms.values(), *elbows.values(), *wrists.values())
}

scene.render.engine = "BLENDER_EEVEE"
scene.render.resolution_x = args.size
scene.render.resolution_y = args.size
scene.render.resolution_percentage = 100
scene.render.film_transparent = True
scene.render.image_settings.file_format = "PNG"
scene.render.image_settings.color_mode = "RGBA"
scene.render.image_settings.color_depth = "8"
scene.render.image_settings.compression = 75
scene.camera.data.ortho_scale = 5.9  # enough room for the dance pose's rotor tips


def smooth(amount: float) -> float:
    amount = min(1.0, max(0.0, amount))
    return amount * amount * (3.0 - 2.0 * amount)


def pulse(t: float, start: float, end: float) -> float:
    """Rise and return smoothly between two normalized times."""
    if t < start or t > end:
        return 0.0
    half = (start + end) / 2
    return smooth((t - start) / (half - start)) if t < half else smooth((end - t) / (end - half))


def reset() -> None:
    root.location = original_location.copy()
    root.rotation_euler = original_rotation.copy()
    for name, rotation in original_pivots.items():
        bpy.data.objects[name].rotation_euler = rotation.copy()
    control["flight"] = 1.0
    control["landing_gear"] = 0.0
    control["blink"] = 0.0
    control["claw_open"] = 0.34
    control["smile"] = 0.75


def pose(clip: str, index: int, count: int) -> None:
    reset()
    t = index / count  # a looping clip never duplicates its first frame
    cycle = 2 * math.pi * t

    # Three blades make a 120-degree revolution visually identical. An integer
    # number of these revolutions closes the loop exactly at the clip boundary.
    control["rotor_phase"] = 2 * math.pi / 3 * 16 * t
    root.location = original_location + Vector((0, 0, 0.025 * math.sin(cycle)))

    if clip == "idle":
        # The app supplies travel motion; Rivet's resting pose stays readable.
        root.rotation_euler[1] += 0.012 * math.sin(cycle)
        control["blink"] = pulse(t, 0.43, 0.51)
        control["claw_open"] = 0.34 + 0.03 * math.sin(cycle)
    elif clip == "wave":
        greeting = pulse(t, 0.05, 0.96)
        arms["R"].rotation_euler[1] -= 0.75 * greeting
        elbows["R"].rotation_euler[1] -= 0.28 * greeting
        wrists["R"].rotation_euler[1] += 0.18 * math.sin(4 * cycle) * greeting
        root.rotation_euler[1] -= 0.035 * greeting
        control["blink"] = pulse(t, 0.18, 0.25)
        control["smile"] = 0.9
    elif clip == "thumbsup":
        # The rig has a three-finger hand and caliper, so a buoyant nod and
        # welcoming open grip express success without inventing new geometry.
        approval = pulse(t, 0.04, 0.94)
        arms["R"].rotation_euler[1] -= 0.36 * approval
        arms["L"].rotation_euler[1] += 0.22 * approval
        elbows["R"].rotation_euler[1] -= 0.12 * approval
        control["claw_open"] = 0.34 + 0.5 * approval
        control["smile"] = 0.75 + 0.25 * approval
        root.location.z += 0.07 * approval
        root.rotation_euler[0] += 0.09 * math.sin(2 * cycle) * approval
        control["blink"] = pulse(t, 0.38, 0.48)
    elif clip == "dance":
        root.location.z += 0.11 * (1 - math.cos(2 * cycle)) / 2
        root.rotation_euler[1] += 0.12 * math.sin(cycle)
        root.rotation_euler[0] += 0.055 * math.sin(2 * cycle)
        arms["R"].rotation_euler[1] -= 0.4 + 0.18 * math.sin(cycle)
        arms["L"].rotation_euler[1] += 0.3 + 0.18 * math.sin(cycle + math.pi)
        wrists["R"].rotation_euler[1] += 0.1 * math.sin(2 * cycle)
        control["claw_open"] = 0.48 + 0.2 * (1 + math.sin(cycle)) / 2
        control["smile"] = 1.0
        control["blink"] = pulse(t, 0.68, 0.76)

    control.update_tag()
    scene.frame_set(index + 1)
    bpy.context.view_layer.update()


output_dir = args.output_dir.expanduser().resolve()
output_dir.mkdir(parents=True, exist_ok=True)
chosen = list(CLIPS) if not args.clip or "all" in args.clip else list(dict.fromkeys(args.clip))
for clip in chosen:
    count = CLIPS[clip]
    clip_dir = output_dir / clip
    clip_dir.mkdir(parents=True, exist_ok=True)
    for index in range(count):
        pose(clip, index, count)
        scene.render.filepath = str(clip_dir / f"frame_{index:04d}.png")
        bpy.ops.render.render(write_still=True)
        print(f"RIVET APP FRAME {clip} {index + 1}/{count}", flush=True)
    if clip == "idle":
        shutil.copyfile(clip_dir / "frame_0000.png", output_dir / "idle.png")
    manifest = {
        "name": "Rivet",
        "source": "design/mascot/rivet/rivet-v1.blend",
        "fps": FPS,
        "size": [args.size, args.size],
        "clips": {name: {"frames": count, "path": f"{name}/frame_%04d.png"}
                  for name, count in CLIPS.items()
                  if (output_dir / name / f"frame_{count - 1:04d}.png").exists()},
        "fallback": "idle.png" if (output_dir / "idle.png").exists() else None,
    }
    (output_dir / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n")
    print(f"RIVET APP CLIP READY {clip} {clip_dir}", flush=True)
