"""Original toy car assembled in a dedicated Blender lesson scene."""

from __future__ import annotations

import math

import bpy
from mathutils import Vector


STAGES = ("body", "wheels", "cabin", "paint", "details")
PAINT = {"coral": (0.85, 0.14, 0.075), "sky": (0.06, 0.40, 0.80), "mint": (0.08, 0.61, 0.39)}
PART_KEY = "wonderworks_car_part"
PAINT_KEY = "wonderworks_car_paint"
WHEEL_LOCATIONS = {
    "front_left": (1.52, -1.14), "front_right": (1.52, 1.14),
    "rear_left": (-1.52, -1.14), "rear_right": (-1.52, 1.14),
}
WHEEL_PARTS = tuple(f"{position}_{part}" for position in WHEEL_LOCATIONS for part in ("tire", "rim", "cap"))
STAGE_PARTS = {
    "body": ("body", "chassis"),
    "wheels": ("front_axle", "rear_axle", *WHEEL_PARTS),
    "cabin": ("windows", "roof", "left_pillar", "right_pillar"),
    "details": ("front_bumper", "rear_bumper", "left_headlight", "right_headlight",
                "left_tail_light", "right_tail_light", "grille", "hood_stripe", "badge"),
}


class CarDemo:
    def __init__(self, scene: bpy.types.Scene) -> None:
        self.scene = scene
        self.parts = bpy.data.collections.new("Car · editable parts")
        self.set = bpy.data.collections.new("Studio · camera and lights")
        scene.collection.children.link(self.parts)
        scene.collection.children.link(self.set)
        self.materials: dict[str, bpy.types.Material] = {}
        self._viewports: list = []
        self._build_studio()

    def status(self) -> dict:
        parts = self._scene_parts()
        paint = self._paint_color(parts)
        completed = []
        for stage in STAGES:
            present = paint if stage == "paint" else all(key in parts for key in STAGE_PARTS[stage])
            if not present:
                break
            completed.append(stage)
        return {"completed": completed, "color": paint if "paint" in completed else None}

    def perform(self, action: str, color: str | None = None) -> dict:
        if not isinstance(action, str) or action not in (*STAGES, "inspect"):
            raise ValueError("Choose a build step from the car lesson.")
        if action == "paint":
            if not isinstance(color, str) or color not in PAINT:
                raise ValueError("Pick coral, sky blue, or mint green.")
        elif color is not None:
            raise ValueError("Choose a color in the paint step.")

        status = self.status()
        if action == "inspect":
            return status
        stages_done = status["completed"]
        if action in stages_done:
            return status
        if action != STAGES[len(stages_done)]:
            raise ValueError("Finish the current car step first.")
        if bpy.context.scene != self.scene or bpy.context.mode != "OBJECT":
            raise RuntimeError("Switch to the car scene in Object Mode to keep building.")

        if action == "paint":
            parts = self._scene_parts()
            material = self._material(f"Paint · {color.title()}", PAINT[color], roughness=0.27)
            material[PAINT_KEY] = color
            for key in ("body", "roof"):
                obj = parts[key]
                if obj.data.materials:
                    obj.data.materials[0] = material
                else:
                    obj.data.materials.append(material)
                obj.color = material.diffuse_color
        else:
            builders = {"body": self._add_body, "wheels": self._add_wheels,
                        "cabin": self._add_cabin, "details": self._add_details}
            builders[action]()
        updated = self.status()
        if action not in updated["completed"]:
            raise RuntimeError("Blender could not verify the car part. Try this step again.")
        return updated

    def _scene_parts(self) -> dict:
        return {
            obj.get(PART_KEY): obj for obj in self.scene.objects
            if obj.type == "MESH" and obj.get(PART_KEY) and len(obj.data.polygons) > 0
        }

    @staticmethod
    def _paint_color(parts: dict) -> str | None:
        colors = []
        for key in ("body", "roof"):
            obj = parts.get(key)
            if obj is None or not obj.data.materials or obj.data.materials[0] is None:
                return None
            colors.append(obj.data.materials[0].get(PAINT_KEY))
        return colors[0] if isinstance(colors[0], str) and colors[0] in PAINT and colors[0] == colors[1] else None

    def _material(self, name, rgb, roughness=0.42, metallic=0.0):
        if name not in self.materials:
            material = bpy.data.materials.new(name)
            material.diffuse_color = (*rgb, 1.0)
            material.use_nodes = True
            shader = material.node_tree.nodes.get("Principled BSDF")
            shader.inputs["Base Color"].default_value = (*rgb, 1.0)
            shader.inputs["Roughness"].default_value = roughness
            shader.inputs["Metallic"].default_value = metallic
            self.materials[name] = material
        return self.materials[name]

    def _mesh(self, key, name, vertices, faces, material, bevel=0.0, location=(0, 0, 0)):
        mesh = bpy.data.meshes.new(name)
        mesh.from_pydata(vertices, [], faces)
        mesh.update()
        obj = bpy.data.objects.new(name, mesh)
        collection = self.parts if key else self.set
        collection.objects.link(obj)
        if key:
            obj[PART_KEY] = key
        mesh.materials.append(material)
        obj.color = material.diffuse_color
        obj.location = location
        if bevel:
            modifier = obj.modifiers.new("Soft toy edges", "BEVEL")
            modifier.width = bevel
            modifier.segments = 3
            modifier.harden_normals = True
            normal = obj.modifiers.new("Keep broad faces flat", "WEIGHTED_NORMAL")
            normal.keep_sharp = True
        return obj

    def _box(self, key, name, center, size, material, bevel=0.03):
        if key and (existing := self._scene_parts().get(key)):
            return existing
        half = [axis / 2 for axis in size]
        vertices = [(x * half[0], y * half[1], z * half[2])
                    for z in (-1, 1) for x, y in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
        return self._mesh(key, name, vertices, ring_faces(4), material, bevel, center)

    def _rings(self, key, name, bottom, top, material, bevel):
        if existing := self._scene_parts().get(key):
            return existing
        center = sum((Vector(point) for point in (*bottom, *top)), Vector()) / (len(bottom) + len(top))
        vertices = [Vector(point) - center for point in (*bottom, *top)]
        return self._mesh(key, name, vertices, ring_faces(len(bottom)), material, bevel, center)

    def _cylinder(self, key, name, center, axis, profile, material, sides=32):
        if key and (existing := self._scene_parts().get(key)):
            return existing
        rotation = Vector((0, 0, 1)).rotation_difference(Vector(axis))
        vertices = [rotation @ Vector((r * math.cos(math.tau * i / sides),
                                      r * math.sin(math.tau * i / sides), depth))
                    for depth, r in profile for i in range(sides)]
        faces = [tuple(range(sides - 1, -1, -1))]
        for ring in range(len(profile) - 1):
            for index in range(sides):
                offset = ring * sides
                successor = (index + 1) % sides
                faces.append((offset + index, offset + successor, offset + successor + sides, offset + index + sides))
        faces.append(tuple(range(len(vertices) - sides, len(vertices))))
        obj = self._mesh(key, name, vertices, faces, material, location=center)
        for face in obj.data.polygons[1:-1]:
            face.use_smooth = True
        return obj

    def _add_body(self):
        dark = self._material("Midnight trim", (0.039, 0.056, 0.080), roughness=0.36)
        clay = self._material("Modeling clay", (0.48, 0.39, 0.32))
        self._box("chassis", "Chassis · underneath", (0, 0, 0.51), (4.27, 1.82, 0.27), dark, 0.08)
        self._rings("body", "Body · main shape",
                    rounded_rectangle(-2.28, 2.32, 1.02, 0.23, 0.58),
                    rounded_rectangle(-2.51, 2.52, 1.13, 0.31, 1.13), clay, 0.11)

    def _add_wheels(self):
        rubber = self._material("Tire rubber", (0.021, 0.027, 0.037), roughness=0.55)
        metal = self._material("Cream enamel", (0.86, 0.79, 0.61), roughness=0.31, metallic=0.2)
        gold = self._material("Brass details", (0.78, 0.41, 0.11), roughness=0.28, metallic=0.45)
        for name, x in (("front", 1.52), ("rear", -1.52)):
            self._cylinder(f"{name}_axle", f"{name.title()} axle", (x, 0, 0.57), (0, 1, 0),
                           ((-1.16, 0.12), (1.16, 0.12)), metal)
        for position, (x, y) in WHEEL_LOCATIONS.items():
            label = position.replace("_", " ").capitalize()
            direction = math.copysign(1, y)
            axis = (0, direction, 0)
            self._cylinder(f"{position}_tire", f"{label} tire", (x, y, 0.57), axis,
                           ((-0.25, 0.47), (-0.21, 0.54), (-0.12, 0.57), (0.12, 0.57),
                            (0.21, 0.54), (0.25, 0.47)), rubber)
            self._cylinder(f"{position}_rim", f"{label} rim", (x, y, 0.57), axis,
                           ((0.247, 0.35), (0.265, 0.33), (0.286, 0.29)), metal)
            self._cylinder(f"{position}_cap", f"{label} hubcap", (x, y, 0.57), axis,
                           ((0.286, 0.114), (0.304, 0.10), (0.315, 0.083)), gold)

    def _add_cabin(self):
        glass = self._material("Blue-tinted windows", (0.056, 0.14, 0.21), roughness=0.23, metallic=0.26)
        trim = self._material("Midnight trim", (0.039, 0.056, 0.080), roughness=0.36)
        clay = self._material("Modeling clay", (0.48, 0.39, 0.32))
        self._rings("windows", "Cabin · windows",
                    rounded_rectangle(-1.77, 0.93, 0.89, 0.14, 1.10),
                    rounded_rectangle(-1.27, 0.39, 0.70, 0.12, 1.78), glass, 0.043)
        self._rings("roof", "Cabin · roof",
                    rounded_rectangle(-1.37, 0.49, 0.77, 0.16, 1.74),
                    rounded_rectangle(-1.28, 0.40, 0.72, 0.19, 1.91), clay, 0.06)
        for side, direction in (("left", -1), ("right", 1)):
            key = f"{side}_pillar"
            if key not in self._scene_parts():
                pillar = self._box(key, f"{side.title()} window pillar",
                                   (-0.54, direction * 0.805, 1.46), (0.11, 0.08, 0.67), trim)
                pillar.rotation_euler.x = direction * 0.28

    def _add_details(self):
        metal = self._material("Cream enamel", (0.86, 0.79, 0.61), roughness=0.31, metallic=0.2)
        trim = self._material("Midnight trim", (0.039, 0.056, 0.080), roughness=0.36)
        ruby = self._material("Red lenses", (0.75, 0.04, 0.055), roughness=0.23)
        gold = self._material("Brass details", (0.78, 0.41, 0.11), roughness=0.28, metallic=0.45)
        self._box("front_bumper", "Front bumper", (2.40, 0, 0.59), (0.26, 1.99, 0.22), metal, 0.095)
        self._box("rear_bumper", "Rear bumper", (-2.38, 0, 0.59), (0.26, 1.99, 0.22), metal, 0.095)
        for side, y in (("left", -0.72), ("right", 0.72)):
            self._cylinder(f"{side}_headlight", f"{side.title()} headlight", (2.46, y, 0.97), (1, 0, 0),
                           ((-0.02, 0.153), (0.075, 0.153), (0.106, 0.125)), metal, sides=24)
            self._box(f"{side}_tail_light", f"{side.title()} tail light", (-2.462, y, 0.95),
                      (0.14, 0.33, 0.20), ruby, 0.06)
        self._box("grille", "Front grille", (2.49, 0, 0.835), (0.09, 0.72, 0.24), trim, 0.08)
        self._box("hood_stripe", "Hood stripe", (1.81, 0, 1.133), (0.98, 0.32, 0.012), metal, 0.005)
        self._cylinder("badge", "Hood badge", (2.11, 0, 1.149), (0, 0, 1),
                       ((-0.01, 0.094), (0.025, 0.094), (0.039, 0.068)), gold, sides=6)

    def _build_studio(self):
        platform = self._material("Display stand · slate teal", (0.12, 0.26, 0.27), roughness=0.48)
        backdrop = self._material("Studio · warm paper", (0.40, 0.34, 0.26), roughness=0.63)
        floor = [(-200, -200, -0.32), (200, -200, -0.32), (200, 200, -0.32), (-200, 200, -0.32)]
        self._mesh(None, "Backdrop", floor, ((0, 1, 2, 3),), backdrop).hide_select = True
        self._cylinder(None, "Display stand", (0, 0, 0), (0, 0, 1),
                       ((-0.31, 3.48), (-0.24, 3.64), (-0.04, 3.64), (0, 3.55)),
                       platform, sides=96).hide_select = True

        camera_data = bpy.data.cameras.new("Car portrait")
        camera = bpy.data.objects.new("Car portrait", camera_data)
        self.set.objects.link(camera)
        camera.location = (8.3, -10.8, 6.6)
        camera.rotation_euler = (Vector((0, 0, 0.50)) - camera.location).to_track_quat("-Z", "Y").to_euler()
        camera_data.type = "ORTHO"
        camera_data.ortho_scale = 8.7
        self.scene.camera = camera

        for title, location, size, power, color in (
            ("Key light", (2.5, -4.2, 7.2), 5, 1150, (1.0, 0.91, 0.80)),
            ("Fill light", (3.5, 5.5, 4.5), 5, 850, (0.72, 0.88, 1.0)),
            ("Rim light", (-5, 1, 5.5), 4, 1400, (1.0, 0.96, 0.88)),
        ):
            light_data = bpy.data.lights.new(title, "AREA")
            light_data.size = size
            light_data.energy = power
            light_data.color = color
            light = bpy.data.objects.new(title, light_data)
            light.location = location
            light.rotation_euler = (-light.location).to_track_quat("-Z", "Y").to_euler()
            self.set.objects.link(light)

        world = bpy.data.worlds.new("Car studio · ambient")
        world.use_nodes = True
        background = world.node_tree.nodes.get("Background")
        background.inputs["Color"].default_value = (0.57, 0.68, 0.80, 1.0)
        background.inputs["Strength"].default_value = 0.28
        self.scene.world = world
        self.scene.render.engine = "CYCLES"
        self.scene.cycles.samples = 24
        self.scene.cycles.use_denoising = True
        self.scene.render.resolution_x = 1280
        self.scene.render.resolution_y = 960
        self.scene.render.resolution_percentage = 100

    def frame_viewports(self) -> None:
        for window in bpy.context.window_manager.windows:
            if window.scene != self.scene:
                continue
            for area in window.screen.areas:
                if area.type != "VIEW_3D":
                    continue
                space = area.spaces.active
                region = space.region_3d
                shading = space.shading
                overlay = space.overlay
                values = (
                    (region, "view_perspective", "ORTHO"),
                    (region, "view_location", Vector((0, 0, 0.56))),
                    (region, "view_distance", 11.2),
                    (region, "view_rotation", self.scene.camera.rotation_euler.to_quaternion()),
                    (shading, "type", "SOLID"),
                    (shading, "color_type", "MATERIAL"),
                    (shading, "show_cavity", True),
                    (shading, "cavity_type", "BOTH"),
                    (overlay, "show_extras", False),
                    (overlay, "show_floor", False),
                    (overlay, "show_axis_x", False),
                    (overlay, "show_axis_y", False),
                )
                for owner, field, value in values:
                    old_value = getattr(owner, field)
                    if isinstance(old_value, Vector) or hasattr(old_value, "copy"):
                        old_value = old_value.copy()
                    self._viewports.append((owner, field, old_value))
                    setattr(owner, field, value)

    def restore_viewports(self) -> None:
        for owner, field, value in self._viewports:
            try:
                setattr(owner, field, value)
            except (ReferenceError, RuntimeError, TypeError):
                continue
        self._viewports.clear()


def rounded_rectangle(low_x, high_x, half_y, corner, z):
    return ((low_x + corner, -half_y, z), (high_x - corner, -half_y, z), (high_x, -half_y + corner, z),
            (high_x, half_y - corner, z), (high_x - corner, half_y, z), (low_x + corner, half_y, z),
            (low_x, half_y - corner, z), (low_x, -half_y + corner, z))


def ring_faces(count):
    return (
        tuple(range(count - 1, -1, -1)),
        tuple(range(count, 2 * count)),
        *((i, (i + 1) % count, (i + 1) % count + count, i + count) for i in range(count)),
    )
