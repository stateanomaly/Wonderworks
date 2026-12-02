"""Build Rivet as an editable, mechanically articulated Blender scene.

Usage: blender --background --factory-startup --python build_rivet.py --
       [--output /absolute/path/rivet.blend] [--force]

No handlers, scripts in the saved file, external assets, or shape keys are needed.
The controls are ordinary custom properties driving transforms through expressions.
"""

from __future__ import annotations

import argparse
import json
import math
import sys
from pathlib import Path

import bpy
from mathutils import Vector


HERE = Path(__file__).resolve().parent
DEFAULT_OUTPUT = HERE / "rivet-v1.blend"


def arguments():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--output", type=Path, default=DEFAULT_OUTPUT)
    p.add_argument("--force", action="store_true", help="replace an existing output file")
    return p.parse_args(sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else [])


def mat(name, color, roughness=.42, metallic=0):
    m = bpy.data.materials.new(name)
    m.diffuse_color = (*color, 1)
    m.use_nodes = True
    bsdf = m.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (*color, 1)
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = metallic
    return m


def move_collection(obj, collection):
    for old in tuple(obj.users_collection):
        old.objects.unlink(obj)
    collection.objects.link(obj)
    return obj


def tag(obj, part, side=None):
    obj["rivet_part"] = part
    if side:
        obj["rivet_side"] = side
    return obj


def mesh(name, verts, faces, material, parent, part, side=None, bevel=0):
    data = bpy.data.meshes.new(name + "_Mesh")
    data.from_pydata(verts, [], faces)
    data.update()
    obj = bpy.data.objects.new(name, data)
    RIVET.objects.link(obj)
    obj.parent = parent
    obj.data.materials.append(material)
    tag(obj, part, side)
    if bevel:
        modifier = obj.modifiers.new("Machined rounded edges", "BEVEL")
        modifier.width = bevel
        modifier.segments = 4
        modifier.affect = 'EDGES'
        obj.modifiers.new("Weighted normals", "WEIGHTED_NORMAL")
    for polygon in data.polygons:
        polygon.use_smooth = True
    return obj


def empty(name, parent=None, location=(0, 0, 0)):
    obj = bpy.data.objects.new(name, None)
    RIVET.objects.link(obj)
    obj.empty_display_type = 'SPHERE'
    obj.empty_display_size = .12
    obj.parent = parent
    obj.location = location
    return obj


def uv(name, location, scale, material, parent, part, side=None, segments=32, rings=20):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=segments, ring_count=rings, location=(0, 0, 0))
    obj = move_collection(bpy.context.object, RIVET)
    obj.name = name
    obj.parent = parent
    obj.location = location
    obj.scale = scale
    obj.data.materials.append(material)
    tag(obj, part, side)
    for polygon in obj.data.polygons:
        polygon.use_smooth = True
    return obj


def cylinder(name, a, b, radius, material, parent, part, side=None, vertices=24):
    a, b = Vector(a), Vector(b)
    d = b - a
    bpy.ops.mesh.primitive_cylinder_add(vertices=vertices, radius=radius, depth=d.length)
    obj = move_collection(bpy.context.object, RIVET)
    obj.name = name
    obj.parent = parent
    obj.location = (a + b) * .5
    obj.rotation_euler = d.to_track_quat('Z', 'Y').to_euler()
    obj.data.materials.append(material)
    tag(obj, part, side)
    edge = obj.modifiers.new("Soft machined rim", 'BEVEL')
    edge.width = min(radius * .28, .045)
    edge.segments = 3
    obj.modifiers.new("Weighted normals", 'WEIGHTED_NORMAL')
    for polygon in obj.data.polygons:
        polygon.use_smooth = True
    return obj


def tube(name, points, radius, material, parent, part, side=None):
    curve = bpy.data.curves.new(name + "_Curve", 'CURVE')
    curve.dimensions = '3D'
    curve.resolution_u = 24
    curve.bevel_depth = radius
    curve.bevel_resolution = 4
    spline = curve.splines.new('BEZIER')
    spline.bezier_points.add(len(points) - 1)
    for bp, point in zip(spline.bezier_points, points):
        bp.co = point
        bp.handle_left_type = 'AUTO'
        bp.handle_right_type = 'AUTO'
    obj = bpy.data.objects.new(name, curve)
    RIVET.objects.link(obj)
    obj.parent = parent
    obj.data.materials.append(material)
    return tag(obj, part, side)


def prop_driver(obj, data_path, index, prop, expression):
    fcurve = obj.driver_add(data_path, index)
    drv = fcurve.driver
    drv.type = 'SCRIPTED'
    drv.expression = expression
    variable = drv.variables.new()
    variable.name = prop
    variable.type = 'SINGLE_PROP'
    variable.targets[0].id = CONTROL
    variable.targets[0].data_path = f'["{prop}"]'


def look_at(obj, target):
    direction = Vector(target) - obj.location
    obj.rotation_euler = direction.to_track_quat('-Z', 'Y').to_euler()


def hex_ring(name, outer, inner, z_center, thickness, parent):
    # Twenty-four radial stations keep the six flats legible while the bevel
    # rounds only their edges. The center remains a real through-hole.
    n = 48
    verts = []
    def hex_radius(theta):
        # Hexagon vertices are at multiples of 60 degrees, with flat top.
        sector = (theta % (math.pi / 3)) - math.pi / 6
        return outer * math.cos(math.pi / 6) / math.cos(sector)
    for y in (-thickness / 2, thickness / 2):
        for radius_kind in ('outer', 'inner'):
            for i in range(n):
                angle = 2 * math.pi * i / n
                radius = hex_radius(angle) if radius_kind == 'outer' else inner
                verts.append((radius * math.cos(angle), y, z_center + radius * math.sin(angle)))
    faces = []
    for i in range(n):
        j = (i + 1) % n
        faces.extend(((i, j, n + j, n + i),
                      (2*n + j, 2*n + i, 3*n + i, 3*n + j),
                      (i, 2*n + i, 2*n + j, j),
                      (n + j, 3*n + j, 3*n + i, n + i)))
    return mesh(name, verts, faces, MINT, parent, 'body', bevel=.075)


args = arguments()
if not bpy.app.background:
    raise SystemExit('Rivet builder must run in Blender background mode; open the saved .blend for interactive edits.')
output = args.output.expanduser().resolve()
if output.exists() and not args.force:
    raise SystemExit(f"Output already exists: {output}. Pass --force to replace it.")
output.parent.mkdir(parents=True, exist_ok=True)

bpy.ops.object.select_all(action='SELECT')
bpy.ops.object.delete(use_global=False)
for collection in tuple(bpy.data.collections):
    if collection.name == 'Collection':
        bpy.data.collections.remove(collection)
RIVET = bpy.data.collections.new('Rivet')
STUDIO = bpy.data.collections.new('Presentation')
bpy.context.scene.collection.children.link(RIVET)
bpy.context.scene.collection.children.link(STUDIO)

MINT = mat('Rivet | enamel mint', (.26, .48, .34), .32, .10)
MINT_LIGHT = mat('Rivet | light mint edges', (.60, .81, .68), .34, .07)
MINT_DARK = mat('Rivet | recessed mint', (.20, .40, .34), .46, .10)
IVORY = mat('Rivet | warm ivory face', (.90, .75, .50), .6)
CORAL = mat('Rivet | coral enamel', (.85, .12, .06), .34, .09)
CORAL_LIGHT = mat('Rivet | coral highlight', (.96, .22, .12), .32, .05)
CHARCOAL = mat('Rivet | graphite joints', (.035, .045, .04), .38, .18)
BLACK = mat('Rivet | ink', (.008, .010, .009), .27)
WHITE = mat('Rivet | eye shine', (1, .99, .90), .2)
STEEL = mat('Rivet | satin steel', (.48, .55, .53), .27, .58)
TONGUE = mat('Rivet | mouth coral', (.95, .31, .23), .55)

ROOT = empty('Rivet_Master')
ROOT['schema'] = 'rivet-native-rig-v1'
ROOT['source_concept'] = 'flying-concept-v2.png'
ROOT['front_axis'] = '-Y'
ROOT['up_axis'] = '+Z'
CONTROL = empty('Rivet_Controls', ROOT, (0, .5, 2.15))
CONTROL.empty_display_type = 'CUBE'
CONTROL.empty_display_size = .16
for name, value, minimum, maximum, description in (
    ('flight', 1., 0., 1., '0 folded / landed; 1 rotors spread for flight'),
    ('landing_gear', 0., 0., 1., '0 tucked; 1 feet deployed'),
    ('rotor_phase', 0., -100000., 100000., 'Blade rotation angle in radians'),
    ('blink', 0., 0., 1., '0 eyes open; 1 eyes closed'),
    ('claw_open', .3, 0., 1., 'Caliper jaw opening'),
    ('smile', 1., 0., 1., 'Mouth opening and smile depth'),
):
    CONTROL[name] = value
    ui = CONTROL.id_properties_ui(name)
    ui.update(min=minimum, max=maximum, description=description)

# A through-hole nut shell, gasket, softly convex inset face, and thin lip.
hex_ring('Body | rounded hexagonal nut shell', 1.27, .865, 2.23, .50, ROOT)
uv('Body | dark cavity gasket', (0, -.247, 2.23), (.91, .046, .91), MINT_DARK, ROOT, 'detail')
uv('Face | warm ivory inset', (0, -.301, 2.23), (.865, .135, .865), IVORY, ROOT, 'face', segments=48, rings=32)
ring_points = [( .875*math.cos(t), -.355, 2.23+.875*math.sin(t)) for t in [2*math.pi*i/24 for i in range(25)]]
tube('Body | subtle inner rim', ring_points, .029, MINT_LIGHT, ROOT, 'detail')

# Simple face shapes follow the shallow convex front of the inset.
for side, s in [('L', -1), ('R', 1)]:
    eye = uv(f'Eye_{side} | ink oval', (s*.34, -.434, 2.34), (.135, .055, .19), BLACK, ROOT, 'eye', side)
    prop_driver(eye, 'scale', 2, 'blink', '0.19*(1-0.94*blink)')
    glint = uv(f'Eye_{side} | catchlight', (s*.34-.035, -.493, 2.43), (.035, .013, .047), WHITE, ROOT, 'eye', side, 20, 12)
    prop_driver(glint, 'scale', 2, 'blink', '0.047*(1-blink)')
    brow = tube(f'Brow_{side} | raised arc',
                [(s*.23, -.436, 2.67), (s*.34, -.451, 2.71), (s*.45, -.425, 2.65)],
                .022, BLACK, ROOT, 'brow', side)
# The upper and lower arcs meet at raised corners, so the mouth reads as a
# friendly bowl-shaped grin rather than a surprised oval.
mouth_verts = []
mouth_faces = []
for i in range(17):
    x = -.205 + .410*i/16
    t = abs(x)/.205
    upper = 1.985 + .065*t**1.5
    lower = 1.835 + .215*t**2
    mouth_verts.extend(((x, -.476, upper-1.95), (x, -.476, lower-1.95)))
    if i:
        j = 2*i
        mouth_faces.append((j-2, j, j+1, j-1))
mouth = mesh('Mouth | raised-corner smiling opening', mouth_verts, mouth_faces, BLACK, ROOT, 'mouth')
mouth.location = (0, 0, 1.95)
prop_driver(mouth, 'scale', 2, 'smile', '.20+.80*smile')
tongue = uv('Mouth | coral tongue', (0, -.49, 1.867), (.105, .008, .032), TONGUE, ROOT, 'mouth')
prop_driver(tongue, 'scale', 2, 'smile', '.005+.027*smile')

# Engraved dark edge marks at the shell's upper-right slope.
for i in range(3):
    mark = cylinder(f'Shell engraving | tick {i+1}',
                    (.65+i*.105, -.293, 3.01-i*.075),
                    (.58+i*.105, -.293, 2.88-i*.075),
                    .020, MINT_DARK, ROOT, 'detail', vertices=12)

# Top warning / lifting lever: small enough to leave the face dominant.
cylinder('Lever | housing', (0, .06, 3.315), (0, .06, 3.40), .13, CHARCOAL, ROOT, 'lever')
cylinder('Lever | coral stem', (0, .06, 3.39), (.09, .06, 3.69), .085, CORAL, ROOT, 'lever')
uv('Lever | round safety cap', (.09, .06, 3.69), (.112, .11, .10), CORAL_LIGHT, ROOT, 'lever')

# Side sockets and hinged coral arms. The left caliper and right hand follow
# character coordinates, matching the reference's image-left claw.
for side, s in [('L', -1), ('R', 1)]:
    shoulder = empty(f'Arm_{side}', ROOT, (s*1.165, -.02, 2.15))
    uv(f'Arm_{side} | shoulder bearing', (0, 0, 0), (.19, .23, .20), CHARCOAL, shoulder, 'arm', side)
    uv(f'Arm_{side} | coral shoulder cap', (0, -.19, 0), (.13, .075, .15), CORAL, shoulder, 'arm', side)
    cylinder(f'Arm_{side} | upper link', (s*.12, 0, -.03), (s*.46, -.05, -.17), .135, CORAL, shoulder, 'arm', side)
    elbow = empty(f'Elbow_{side}', shoulder, (s*.46, -.05, -.17))
    uv(f'Arm_{side} | elbow ball', (0, 0, 0), (.16, .17, .16), CHARCOAL, elbow, 'arm', side)
    cylinder(f'Arm_{side} | forearm', (s*.09, 0, 0), (s*.43, -.02, .14), .14, CORAL, elbow, 'arm', side)
    wrist = empty(f'Wrist_{side}', elbow, (s*.43, -.02, .14))
    uv(f'Arm_{side} | wrist collar', (0, 0, 0), (.15, .16, .15), CHARCOAL, wrist, 'arm', side)
    if side == 'L':
        # Both caliper jaws have their own hinge. Their arcs stop short of one
        # another and the dark end pads retain an obvious gripping gap.
        uv('Caliper | palm bracket', (-.10, -.015, 0), (.22, .16, .18), CORAL, wrist, 'caliper', side)
        for jaw, sign in [('Upper', 1), ('Lower', -1)]:
            hinge = empty(f'Caliper_{jaw}_Pivot', wrist, (-.19, -.015, 0))
            points = []
            angles = (160, 130, 100, 70, 38) if sign == 1 else (200, 230, 260, 290, 322)
            for deg in angles:
                theta = math.radians(deg)
                points.append((.34*math.cos(theta)+.19, -.022, .34*math.sin(theta)))
            tube(f'Caliper | {jaw} curved jaw', points, .105, CORAL, hinge, 'caliper', side)
            uv(f'Caliper | {jaw} graphite pad', points[-1], (.100, .115, .105), CHARCOAL, hinge, 'caliper', side)
            prop_driver(hinge, 'rotation_euler', 1, 'claw_open', f'{sign}*.25*claw_open')
    else:
        uv('Hand | rounded coral palm', (.13, -.025, 0), (.29, .18, .22), CORAL, wrist, 'hand', side)
        # Three fingers, each a separate named oval capsule.
        for i, z in enumerate((-.16, .005, .17), 1):
            finger = uv(f'Hand | finger {i}', (.32, -.10, z), (.235, .115, .092), CORAL_LIGHT, wrist, 'hand', side)
            finger.rotation_euler[1] = (-.23 if i == 1 else (.10 if i == 3 else 0))

# Flight rig: rear-offset shoulder pivots swing the spars backward in the
# landed pose; disk mounts pitch upward behind the shell to compact the stow.
for side, s in [('L', -1), ('R', 1)]:
    hinge = empty(f'Rotor_{side}_FoldingHinge', ROOT, (s*.72, .40, 3.24))
    uv(f'Rotor_{side} | socket', (0, 0, 0), (.18, .20, .15), CHARCOAL, hinge, 'detail', side)
    cylinder(f'Rotor_{side} | folding coral spar', (0, 0, 0), (s*1.03, .08, .19), .105, CORAL, hinge, 'detail', side)
    uv(f'Rotor_{side} | elbow pin', (s*.51, .04, .095), (.12, .13, .12), MINT_LIGHT, hinge, 'rotor_hub', side)
    prop_driver(hinge, 'rotation_euler', 2, 'flight', f'{s}*1.52*(1-flight)')
    mount = empty(f'Rotor_{side}_LevelMount', hinge, (s*1.03, .08, .19))
    prop_driver(mount, 'rotation_euler', 1, 'flight', f'{s}*1.35*(1-flight)')
    cylinder(f'Rotor_{side} | stem', (0, 0, 0), (0, 0, .27), .10, CHARCOAL, mount, 'rotor_hub', side)
    uv(f'Rotor_{side} | lower casing', (0, 0, .27), (.24, .24, .095), CHARCOAL, mount, 'rotor_hub', side)
    uv(f'Rotor_{side} | mint bearing', (0, 0, .32), (.16, .16, .105), MINT_LIGHT, mount, 'rotor_hub', side)
    spindle = empty(f'Rotor_{side}_BladeSpindle', mount, (0, 0, .355))
    prop_driver(spindle, 'rotation_euler', 2, 'rotor_phase', f'{s}*rotor_phase')
    # Three genuine, individually selectable rotor blades, radial reach .65.
    for i in range(3):
        angle = i * 2*math.pi/3
        blade = uv(f'Rotor_{side} | blade {i+1}', (.33*math.cos(angle), .33*math.sin(angle), 0),
                   (.36, .105, .028), STEEL, spindle, 'rotor_blade', side, 32, 12)
        blade.rotation_euler[2] = angle
    uv(f'Rotor_{side} | coral spinner', (0, 0, .035), (.13, .13, .075), CORAL, spindle, 'rotor_hub', side)

# Short retracting landing legs with soft graphite foot pads.
for side, s in [('L', -1), ('R', 1)]:
    gear = empty(f'Foot_{side}_RetractHinge', ROOT, (s*.39, .075, 1.16))
    prop_driver(gear, 'rotation_euler', 1, 'landing_gear', f'{s}*1.30*(1-landing_gear)')
    cylinder(f'Foot_{side} | coral strut', (0, 0, 0), (0, 0, -.32), .085, CORAL, gear, 'foot', side)
    uv(f'Foot_{side} | round graphite pad', (0, -.025, -.38), (.16, .15, .105), CHARCOAL, gear, 'foot', side)

# Camera and softbox studio lighting are outside the character collection.
scene = bpy.context.scene
scene.render.engine = 'BLENDER_EEVEE'
scene.render.resolution_x = 1200
scene.render.resolution_y = 1200
scene.render.resolution_percentage = 100
scene.render.film_transparent = True
scene.render.image_settings.file_format = 'PNG'
scene.render.image_settings.color_mode = 'RGBA'
scene.view_settings.view_transform = 'AgX'
scene.view_settings.look = 'AgX - Medium High Contrast'
scene.view_settings.exposure = -.5
world = bpy.data.worlds.new('Rivet | soft ambient')
scene.world = world
world.use_nodes = True
world.node_tree.nodes['Background'].inputs['Color'].default_value = (.55, .62, .59, 1)
world.node_tree.nodes['Background'].inputs['Strength'].default_value = .6

cam_data = bpy.data.cameras.new('Rivet_Camera_Data')
camera = bpy.data.objects.new('Rivet_Camera', cam_data)
STUDIO.objects.link(camera)
camera.location = (4.6, -8.9, 5.4)
look_at(camera, (0, 0, 2.25))
cam_data.type = 'ORTHO'
cam_data.ortho_scale = 5.65
scene.camera = camera

for name, location, energy, size, color in (
    ('Key softbox', (1.5, -4, 6.5), 1050, 4.0, (1, .94, .85)),
    ('Fill softbox', (-4, -2, 3.9), 680, 3.2, (.76, .87, 1)),
    ('Rim softbox', (1.0, 3, 5.5), 1050, 2.7, (.84, 1, .92)),
):
    data = bpy.data.lights.new(name, 'AREA')
    lamp = bpy.data.objects.new(name, data)
    STUDIO.objects.link(lamp)
    lamp.location = location
    data.energy = energy
    data.shape = 'DISK'
    data.size = size
    data.color = color
    look_at(lamp, (0, 0, 2.3))

# Select the one intended control surface when the artist opens the scene.
bpy.ops.object.select_all(action='DESELECT')
CONTROL.select_set(True)
bpy.context.view_layer.objects.active = CONTROL
for screen in bpy.data.screens:
    for area in screen.areas:
        if area.type == 'VIEW_3D':
            space = area.spaces.active
            space.shading.type = 'SOLID'
            space.shading.color_type = 'MATERIAL'
            space.shading.light = 'STUDIO'
            space.shading.show_cavity = True
            space.overlay.show_overlays = False
            space.region_3d.view_perspective = 'CAMERA'
            space.region_3d.view_camera_zoom = 2
        elif area.type == 'PROPERTIES':
            area.spaces.active.context = 'OBJECT'
scene.frame_set(1)
scene['rivet_schema'] = 'rivet-native-rig-v1'
scene['rivet_concept'] = 'flying-concept-v2.png'
bpy.ops.wm.save_as_mainfile(filepath=str(output))
print(json.dumps({
    'output': str(output),
    'objects': len(RIVET.objects),
    'mesh_objects': sum(obj.type == 'MESH' for obj in RIVET.objects),
    'controls': {k: CONTROL[k] for k in ('flight', 'landing_gear', 'rotor_phase', 'blink', 'claw_open', 'smile')},
    'rotor_blade_reach': .69,
    'rotor_hub_separation_open': 3.50,
}, sort_keys=True))
