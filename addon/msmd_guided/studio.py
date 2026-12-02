"""Bounded, main-thread creative studio operations for Blender.

Coordinates are millimetres: one Blender unit is treated as one millimetre by
this workspace. STL writes those numeric coordinates, as STL has no unit tag.
Only meshes carrying our private object ID in the managed collection are edited.
"""
from __future__ import annotations

from collections import OrderedDict
import copy
import json
import math
from pathlib import Path
import uuid
from typing import Any

import bmesh
import bpy
from mathutils import Vector
from . import concepts

COLLECTION_NAME = "MSMD Creature Studio"
COLLECTION_KEY = "msmd_studio_managed"
ID_KEY = "msmd_studio_id"
ROLE_KEY = "msmd_studio_role"
PROJECT_KEY = "msmd_studio_project"
CONCEPT_TITLE_KEY = "msmd_concept_title"
ROVER_PROJECT = "rolling-rover"
ROVER_ROLES = (
    "rover_deck", "rover_wheel_fl", "rover_wheel_fr", "rover_wheel_rl",
    "rover_wheel_rr", "rover_axle_front", "rover_axle_rear",
    "rover_mount_front", "rover_mount_rear",
)
ROVER_DEFAULTS = {"wheel_diameter_mm": 32.0, "wheelbase_mm": 80.0, "track_width_mm": 64.0}
ROVER_LIMITS = {"wheel_diameter_mm": (24, 60), "wheelbase_mm": (60, 120), "track_width_mm": (54, 100)}
MAX_OBJECTS = 64
MAX_VERTICES = 12000
MAX_HISTORY = 20
MAX_REQUESTS = 128
COLORS = {
    "coral": (0.95, 0.37, 0.30, 1),
    "cream": (0.97, 0.85, 0.66, 1),
    "sky": (0.36, 0.68, 0.92, 1),
    "mint": (0.43, 0.79, 0.61, 1),
    "lavender": (0.65, 0.54, 0.84, 1),
    "sunny": (0.99, 0.72, 0.24, 1),
    "charcoal": (0.24, 0.27, 0.33, 1),
}
SHAPES = {"sphere", "cube", "cylinder", "cone"}


def _color_rgba(color):
    if isinstance(color, str) and concepts.HEX_COLOR.fullmatch(color):
        def linear(channel):
            return channel / 12.92 if channel <= 0.04045 else ((channel + 0.055) / 1.055) ** 2.4
        return tuple(linear(int(color[i:i+2], 16) / 255) for i in (1, 3, 5)) + (1,)
    return COLORS.get(color) if isinstance(color, str) else None


KINDS = {"inspect", "start_creature", "start_rover", "configure_rover", "import_concept", "select", "resize", "move", "rotate", "duplicate", "color", "add_shape", "remove", "undo", "redo", "save", "check_print", "export_stl"}
READ_ONLY = {"inspect", "check_print"}
ACTION_FIELDS = {
    "inspect": set(), "start_creature": set(), "start_rover": set(),
    "import_concept": {"concept"},
    "configure_rover": set(ROVER_LIMITS), "select": {"target_ids", "mode"},
    "resize": {"target_ids", "factor"}, "move": {"target_ids", "delta"},
    "rotate": {"target_ids", "axis", "degrees"}, "duplicate": {"target_ids"},
    "color": {"target_ids", "color"}, "add_shape": {"shape", "role"},
    "remove": {"target_ids"}, "undo": set(), "redo": set(),
    "save": set(), "check_print": set(), "export_stl": {"target_ids"},
}


class StudioError(ValueError):
    pass


class Studio:
    def __init__(self) -> None:
        self.revision = 0
        self._signature: str | None = None
        self._content_signature: str | None = None
        self._undo: list[dict] = []
        self._redo: list[dict] = []
        self._selection_at_last_edit: tuple | None = None
        self._cache: OrderedDict[tuple[int, str], tuple[str, dict]] = OrderedDict()
        self._canonical_meshes: dict[str, tuple] = {}

    def _collection(self, create: bool = False):
        scene = bpy.context.scene
        for col in scene.collection.children:
            if col.get(COLLECTION_KEY) or col.name == COLLECTION_NAME:
                return col
        if not create:
            return None
        col = bpy.data.collections.new(COLLECTION_NAME)
        col[COLLECTION_KEY] = True
        scene.collection.children.link(col)
        return col

    def _objects(self) -> list:
        col = self._collection()
        return sorted((o for o in col.objects if o.type == "MESH" and isinstance(o.get(ID_KEY), str)), key=lambda o: o.name) if col else []

    def _project(self) -> str | None:
        collection = self._collection()
        return collection.get(PROJECT_KEY) if collection else None

    def _ids(self) -> dict[str, Any]:
        return {o[ID_KEY]: o for o in self._objects()}

    @staticmethod
    def _selection_signature() -> tuple:
        active = bpy.context.view_layer.objects.active
        return (tuple(sorted((o.get(ID_KEY) or o.name) for o in bpy.context.selected_objects)),
                active.get(ID_KEY) or active.name if active else None)

    def snapshot(self) -> dict:
        self.sync_external()
        objects = self._objects()
        active = bpy.context.view_layer.objects.active
        snapshot = {
            "revision": self.revision,
            "objects": [{
                "id": o[ID_KEY], "name": o.name, "role": o.get(ROLE_KEY),
                "selected": bool(o.select_get()),
                "location": [round(float(v), 4) for v in o.location],
                "scale": [round(float(v), 4) for v in o.scale],
                "dimensions": [round(float(v), 4) for v in o.dimensions],
                "color": o.get("msmd_studio_color"),
            } for o in objects],
            "selected_ids": [o[ID_KEY] for o in objects if o.select_get()],
            "active_id": active.get(ID_KEY) if active and active in objects else None,
            "can_undo": bool(self._undo), "can_redo": bool(self._redo),
        }
        if self._project() == ROVER_PROJECT:
            snapshot["engineering"] = self._engineering_snapshot()
        if CONCEPT_TITLE_KEY in bpy.context.scene:
            snapshot["concept_title"] = bpy.context.scene[CONCEPT_TITLE_KEY]
        return snapshot

    def _fingerprints(self) -> tuple[str, str]:
        active = bpy.context.view_layer.objects.active
        scene = bpy.context.scene
        context = (scene.as_pointer(), scene.name, bpy.context.mode, self._project())
        rows = []
        content = []
        for o in self._objects():
            body = (o[ID_KEY], o.name, o.get(ROLE_KEY), o.get("msmd_studio_color"),
                         tuple(round(float(x), 6) for x in o.location),
                         tuple(round(float(x), 6) for x in o.rotation_euler),
                         tuple(round(float(x), 6) for x in o.scale),
                         tuple(tuple(round(float(c), 6) for c in row) for row in o.matrix_world),
                         (o.parent.as_pointer(), o.parent.name) if o.parent else None,
                         tuple(self._modifier_signature(m) for m in o.modifiers),
                         tuple((c.as_pointer(), c.type, c.name) for c in o.constraints),
                         tuple(k.name for k in o.data.shape_keys.key_blocks) if o.data.shape_keys else None,
                         tuple(group.name for group in o.vertex_groups),
                         tuple(a.name for a in o.data.attributes),
                         tuple(self._material_signature(slot.material) for slot in o.material_slots),
                         tuple(round(float(c), 6) for c in o.color),
                         tuple(tuple(round(float(c), 5) for c in v.co) for v in o.data.vertices),
                         tuple((tuple(p.vertices), bool(p.use_smooth), p.material_index)
                               for p in o.data.polygons))
            content.append(body)
            rows.append((body, o.select_get()))
        return (repr((context, rows, active.get(ID_KEY) if active else None)),
                repr((context, content)))

    @staticmethod
    def _modifier_signature(modifier) -> tuple:
        values = []
        for prop in modifier.bl_rna.properties:
            name = prop.identifier
            if name == "rna_type":
                continue
            try:
                values.append((name, repr(getattr(modifier, name))))
            except Exception:
                pass
        return (modifier.as_pointer(), modifier.type, modifier.name, tuple(values))

    @staticmethod
    def _material_signature(material) -> tuple | None:
        if material is None:
            return None
        nodes = ()
        links = ()
        if material.use_nodes and material.node_tree:
            nodes = tuple((node.name, node.type,
                           tuple((socket.name, repr(socket.default_value))
                                 for socket in node.inputs if hasattr(socket, "default_value")))
                          for node in material.node_tree.nodes)
            links = tuple((link.from_node.name, link.from_socket.name,
                           link.to_node.name, link.to_socket.name)
                          for link in material.node_tree.links)
        return (material.as_pointer(), material.name,
                tuple(round(float(c), 6) for c in material.diffuse_color),
                material.use_nodes, nodes, links)

    def _ensure_checkpointable(self) -> None:
        for obj in self._objects():
            if (obj.parent or obj.modifiers or obj.constraints or obj.animation_data
                    or obj.data.shape_keys or obj.data.uv_layers
                    or obj.vertex_groups
                    or any(not a.is_internal and a.name not in {"position", "sharp_face"}
                           for a in obj.data.attributes)
                    or obj.rotation_mode != "XYZ" or obj.instance_type != "NONE"):
                raise StudioError("Remove manual parent, modifier, or advanced mesh edits before studio actions")
            color = obj.get("msmd_studio_color")
            rgba = _color_rgba(color)
            expected_name = "MSMD Studio " + color.title() if rgba is not None else None
            if (expected_name is None or len(obj.material_slots) != 1
                    or obj.material_slots[0].material is None):
                raise StudioError("Unsupported manual material edit on a studio part")
            material = obj.material_slots[0].material
            if (material.name != expected_name
                    or any(abs(a - b) > 0.001 for a, b in zip(material.diffuse_color, rgba))
                    or any(abs(a - b) > 0.001 for a, b in zip(obj.color, rgba))):
                raise StudioError("Unsupported manual material edit on a studio part")

    def sync_external(self, invalidate_history: bool = True) -> None:
        sig, content = self._fingerprints()
        if self._signature is None:
            self._signature = sig
            self._content_signature = content
        elif sig != self._signature:
            if invalidate_history and content != self._content_signature:
                self._undo.clear()
                self._redo.clear()
                self._selection_at_last_edit = None
            self.revision += 1
            self._signature = sig
            self._content_signature = content

    def _state(self) -> dict:
        objects = []
        for o in self._objects():
            objects.append({
                "id": o[ID_KEY], "name": o.name, "role": o.get(ROLE_KEY),
                "color": o.get("msmd_studio_color"), "selected": bool(o.select_get()),
                "location": list(o.location), "rotation": list(o.rotation_euler),
                "scale": list(o.scale),
                "vertices": [list(v.co) for v in o.data.vertices],
                "faces": [list(p.vertices) for p in o.data.polygons],
                "smooth": [bool(p.use_smooth) for p in o.data.polygons],
                "material_indices": [p.material_index for p in o.data.polygons],
            })
        active = bpy.context.view_layer.objects.active
        return {
            "objects": objects,
            "project": self._project(),
            "active_id": active.get(ID_KEY) if active else None,
            "selected_other": [o.name for o in bpy.context.selected_objects if not o.get(ID_KEY)],
            "active_other": active.name if active and not active.get(ID_KEY) else None,
        }

    def _restore(self, state: dict, preserve_selection: bool = False) -> None:
        current_selected_ids = [o.get(ID_KEY) for o in bpy.context.selected_objects if o.get(ID_KEY)]
        current_selected_other = [o.name for o in bpy.context.selected_objects if not o.get(ID_KEY)]
        current_active = bpy.context.view_layer.objects.active
        current_active_id = current_active.get(ID_KEY) if current_active else None
        current_active_other = current_active.name if current_active and not current_active_id else None
        col = self._collection(create=True)
        if state["project"]:
            col[PROJECT_KEY] = state["project"]
        elif PROJECT_KEY in col:
            del col[PROJECT_KEY]
        for obj in bpy.context.selected_objects:
            obj.select_set(False)
        for obj in list(self._objects()):
            mesh = obj.data
            bpy.data.objects.remove(obj, do_unlink=True)
            if mesh.users == 0:
                bpy.data.meshes.remove(mesh)
        for record in state["objects"]:
            mesh = bpy.data.meshes.new(record["name"] + " Mesh")
            mesh.from_pydata(record["vertices"], [], record["faces"])
            mesh.update()
            for polygon, smooth, material_index in zip(
                mesh.polygons, record["smooth"], record["material_indices"]
            ):
                polygon.use_smooth = smooth
                polygon.material_index = material_index
            obj = bpy.data.objects.new(record["name"], mesh)
            col.objects.link(obj)
            obj[ID_KEY] = record["id"]
            if record["role"]:
                obj[ROLE_KEY] = record["role"]
            if record["color"]:
                self._apply_color(obj, record["color"])
            obj.location = record["location"]
            obj.rotation_euler = record["rotation"]
            obj.scale = record["scale"]
            obj.select_set(record["selected"])
        for name in state["selected_other"]:
            obj = bpy.context.scene.objects.get(name)
            if obj:
                obj.select_set(True)
        active = self._ids().get(state["active_id"])
        if active is None and state["active_other"]:
            active = bpy.context.scene.objects.get(state["active_other"])
        bpy.context.view_layer.objects.active = active
        if preserve_selection:
            by_id = self._ids()
            other_objects = [bpy.context.scene.objects.get(name) for name in current_selected_other]
            if all(object_id in by_id for object_id in current_selected_ids) and all(other_objects):
                for obj in bpy.context.selected_objects:
                    obj.select_set(False)
                for object_id in current_selected_ids:
                    by_id[object_id].select_set(True)
                for obj in other_objects:
                    obj.select_set(True)
                preserved_active = by_id.get(current_active_id)
                if preserved_active is None and current_active_other:
                    preserved_active = bpy.context.scene.objects.get(current_active_other)
                bpy.context.view_layer.objects.active = preserved_active
        bpy.context.view_layer.update()

    @staticmethod
    def _number(v: Any, lo: float, hi: float, label: str) -> float:
        if isinstance(v, bool) or not isinstance(v, (int, float)) or not math.isfinite(v) or not lo <= v <= hi:
            raise StudioError(f"{label} must be a finite number from {lo} to {hi}")
        return float(v)

    def _targets(self, action: dict, required: bool = True) -> list:
        values = action.get("target_ids")
        if values is None and not required:
            return [o for o in self._objects() if o.select_get()]
        if not isinstance(values, list) or not values or len(values) > MAX_OBJECTS or any(not isinstance(x, str) for x in values) or len(set(values)) != len(values):
            raise StudioError("target_ids must be a nonempty list of unique object IDs")
        ids = self._ids()
        if any(x not in ids for x in values):
            raise StudioError("one or more target_ids do not belong to this studio")
        if any(len(ids[x].data.vertices) > MAX_VERTICES for x in values):
            raise StudioError("a target mesh exceeds the studio size limit")
        return [ids[x] for x in values]

    def _new_mesh(self, name: str, shape: str):
        bm = bmesh.new()
        if shape == "sphere":
            bmesh.ops.create_uvsphere(bm, u_segments=24, v_segments=16, radius=1)
        elif shape == "cube":
            bmesh.ops.create_cube(bm, size=2)
        else:
            bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=24,
                                  radius1=1, radius2=1 if shape == "cylinder" else 0, depth=2)
        mesh = bpy.data.meshes.new(name + " Mesh")
        bm.to_mesh(mesh)
        bm.free()
        mesh.update()
        return mesh

    @staticmethod
    def _custom_mesh(name, shape, geometry):
        if shape == "mesh":
            vertices = geometry["vertices"]
            faces = geometry["faces"]
            smooth_count = len(faces) if geometry["smooth"] else 0
        else:
            sides, rings = geometry["sides"], geometry["rings"]
            angles = [math.tau * i / sides for i in range(sides)]
            vertices = [(x + rx * math.cos(a), y + ry * math.sin(a), z)
                        for x, y, z, rx, ry in rings for a in angles]
            faces = []
            for ring in range(len(rings) - 1):
                for j in range(sides):
                    a, b = ring * sides + j, ring * sides + (j + 1) % sides
                    faces.extend([(a, b, b + sides), (a, b + sides, a + sides)])
            smooth_count = len(faces)
            bottom, top = len(vertices), len(vertices) + 1
            vertices.extend([rings[0][:3], rings[-1][:3]])
            offset = (len(rings) - 1) * sides
            for j in range(sides):
                k = (j + 1) % sides
                faces.extend([(bottom, k, j), (top, offset + j, offset + k)])
        mesh = bpy.data.meshes.new(name + " Mesh")
        mesh.from_pydata(vertices, [], faces)
        mesh.update()
        for i, face in enumerate(mesh.polygons):
            face.use_smooth = i < smooth_count
        return mesh

    def _add(self, name: str, role: str, shape: str, location, dimensions, color: str, geometry=None):
        col = self._collection(create=True)
        mesh = self._custom_mesh(name, shape, geometry) if geometry is not None else self._new_mesh(name, shape)
        obj = bpy.data.objects.new(name, mesh)
        col.objects.link(obj)
        obj[ID_KEY] = uuid.uuid4().hex
        obj[ROLE_KEY] = role
        obj.location = location
        obj.scale = dimensions if geometry is not None else [d / 2 for d in dimensions]
        self._apply_color(obj, color)
        if geometry is None:
            for face in mesh.polygons:
                face.use_smooth = shape == "sphere"
        return obj

    def _import_concept(self, concept: dict) -> None:
        """Create a new editable scene; clean it entirely if construction fails."""
        original_scene = bpy.context.scene
        existing_meshes = set(bpy.data.meshes)
        existing_materials = set(bpy.data.materials)
        scene = None
        try:
            scene = bpy.data.scenes.new("Concept Sketch - " + concept["title"][:60])
            scene[CONCEPT_TITLE_KEY] = concept["title"]
            bpy.context.window.scene = scene
            self._collection(create=True)[PROJECT_KEY] = "concept"
            created = []
            for part in concept["parts"]:
                obj = self._add(part["name"], part["id"], part["shape"],
                                part["position"], part["dimensions"], part["color"], part.get("geometry"))
                created.append(obj)
                obj[ID_KEY] = part["id"]
                obj.rotation_mode = "XYZ"
                obj.rotation_euler = [math.radians(v) for v in part["rotation"]]
            created[0].select_set(True)
            bpy.context.view_layer.objects.active = created[0]
            bpy.context.view_layer.update()
            self._frame_concept(created)
        except Exception:
            bpy.context.window.scene = original_scene
            if scene is not None:
                collections = list(scene.collection.children)
                for obj in list(scene.objects):
                    mesh = obj.data if obj.type == "MESH" else None
                    bpy.data.objects.remove(obj, do_unlink=True)
                    if mesh is not None and mesh.users == 0:
                        bpy.data.meshes.remove(mesh)
                bpy.data.scenes.remove(scene, do_unlink=True)
                for collection in collections:
                    if collection.users == 0:
                        bpy.data.collections.remove(collection)
            for mesh in list(bpy.data.meshes):
                if mesh not in existing_meshes and mesh.users == 0:
                    bpy.data.meshes.remove(mesh)
            for material in list(bpy.data.materials):
                if material not in existing_materials and material.users == 0:
                    bpy.data.materials.remove(material)
            raise

    @staticmethod
    def _frame_concept(objects: list) -> None:
        # Use transformed mesh corners so rotations and distant coordinates are
        # included. View settings are applied only after every part exists.
        corners = [obj.matrix_world @ Vector(corner)
                   for obj in objects for corner in obj.bound_box]
        if not corners:
            return
        low = Vector(tuple(min(point[axis] for point in corners) for axis in range(3)))
        high = Vector(tuple(max(point[axis] for point in corners) for axis in range(3)))
        center = (low + high) / 2
        radius = (high - low).length / 2
        distance = max(2.5, radius * 3.2)
        for screen in bpy.data.screens:
            for area in screen.areas:
                if area.type != "VIEW_3D":
                    continue
                for space in area.spaces:
                    if space.type != "VIEW_3D" or space.region_3d is None:
                        continue
                    space.shading.type = "SOLID"
                    space.shading.color_type = "MATERIAL"
                    space.region_3d.view_location = center
                    space.region_3d.view_distance = distance
                    space.region_3d.view_rotation = (0.91, 0.12, 0.08, 0.38)
                    space.clip_end = 10000

    @staticmethod
    def _apply_color(obj, color: str) -> None:
        rgba = _color_rgba(color)
        material_name = "MSMD Studio " + color.title()
        mat = bpy.data.materials.get(material_name)
        if mat is None:
            mat = bpy.data.materials.new(material_name)
            mat.diffuse_color = rgba
        obj.data.materials.clear()
        obj.data.materials.append(mat)
        obj.color = rgba
        obj["msmd_studio_color"] = color

    def _start(self) -> None:
        if self._objects():
            raise StudioError("A creature already exists in this scene")
        self._collection(create=True)[PROJECT_KEY] = "creature"
        parts = [
            ("Body", "body", "sphere", (0, 0, 30), (38, 29, 43), "coral"),
            ("Head", "head", "sphere", (0, -2, 59), (32, 29, 29), "coral"),
            ("Left Ear", "ear", "cone", (-10, 0, 78), (10, 10, 21), "coral"),
            ("Right Ear", "ear", "cone", (10, 0, 78), (10, 10, 21), "coral"),
            ("Left Foot", "foot", "sphere", (-11, -8, 8), (17, 24, 11), "cream"),
            ("Right Foot", "foot", "sphere", (11, -8, 8), (17, 24, 11), "cream"),
            ("Left Eye", "eye", "sphere", (-7, -15, 62), (4, 3, 5), "charcoal"),
            ("Right Eye", "eye", "sphere", (7, -15, 62), (4, 3, 5), "charcoal"),
            ("Nose", "nose", "sphere", (0, -17, 55), (7, 5, 5), "sunny"),
        ]
        for obj in bpy.context.selected_objects:
            obj.select_set(False)
        created = [self._add(*row) for row in parts]
        created[1].select_set(True)
        bpy.context.view_layer.objects.active = created[1]
        bpy.context.view_layer.update()
        # Frame the creature in existing 3D views; no global preference changes.
        for screen in bpy.data.screens:
            for area in screen.areas:
                if area.type == "VIEW_3D":
                    for space in area.spaces:
                        if space.type == "VIEW_3D":
                            space.shading.type = "SOLID"
                            space.shading.color_type = "MATERIAL"
                            space.region_3d.view_location = (0, 0, 42)
                            space.region_3d.view_distance = 135
                            space.region_3d.view_rotation = (0.91, 0.12, 0.08, 0.38)
                            space.clip_end = 10000

    @staticmethod
    def _rover_layout(wheel_diameter_mm: float, wheelbase_mm: float,
                      track_width_mm: float) -> dict[str, dict]:
        radius = wheel_diameter_mm / 2
        layout = {
            "rover_deck": {"name": "Chassis Deck", "shape": "cube", "color": "sky",
                           "location": (0, 0, radius + 9.5),
                           "dimensions": (48, 110, 5), "rotation": (0, 0, 0)},
        }
        for suffix, x_sign, y_sign in (("fl", -1, -1), ("fr", 1, -1),
                                       ("rl", -1, 1), ("rr", 1, 1)):
            layout["rover_wheel_" + suffix] = {
                "name": f"{'Front' if y_sign < 0 else 'Rear'} {'Left' if x_sign < 0 else 'Right'} Wheel",
                "shape": "cylinder", "color": "charcoal",
                "location": (x_sign * track_width_mm / 2, y_sign * wheelbase_mm / 2, radius),
                "dimensions": (wheel_diameter_mm, wheel_diameter_mm, 8),
                "rotation": (0, math.pi / 2, 0),
            }
        for suffix, y_sign in (("front", -1), ("rear", 1)):
            layout["rover_axle_" + suffix] = {
                "name": suffix.title() + " Axle", "shape": "cylinder", "color": "sunny",
                "location": (0, y_sign * wheelbase_mm / 2, radius),
                "dimensions": (5, 5, track_width_mm + 11),
                "rotation": (0, math.pi / 2, 0),
            }
            layout["rover_mount_" + suffix] = {
                "name": suffix.title() + " Axle Mount", "shape": "cube", "color": "coral",
                "location": (0, y_sign * wheelbase_mm / 2, radius + 4.75),
                "dimensions": (16, 12, 5.5), "rotation": (0, 0, 0),
            }
        return layout

    def _start_rover(self) -> None:
        if self._objects():
            raise StudioError("A studio project already exists in this scene")
        collection = self._collection(create=True)
        collection[PROJECT_KEY] = ROVER_PROJECT
        for obj in bpy.context.selected_objects:
            obj.select_set(False)
        layout = self._rover_layout(**ROVER_DEFAULTS)
        created = {}
        for role in ROVER_ROLES:
            spec = layout[role]
            obj = self._add(spec["name"], role, spec["shape"], spec["location"],
                            spec["dimensions"], spec["color"])
            obj.rotation_euler = spec["rotation"]
            created[role] = obj
        created["rover_deck"].select_set(True)
        bpy.context.view_layer.objects.active = created["rover_deck"]
        bpy.context.view_layer.update()
        for screen in bpy.data.screens:
            for area in screen.areas:
                if area.type == "VIEW_3D":
                    for space in area.spaces:
                        if space.type == "VIEW_3D":
                            space.shading.type = "SOLID"
                            space.shading.color_type = "MATERIAL"
                            space.region_3d.view_location = (0, 0, 27)
                            space.region_3d.view_distance = 185
                            space.region_3d.view_rotation = (0.91, 0.12, 0.08, 0.38)
                            space.clip_end = 10000

    @staticmethod
    def _mesh_signature(mesh) -> tuple:
        def point(vertex):
            return tuple(round(float(c), 5) for c in vertex.co)
        vertices = tuple(sorted(point(v) for v in mesh.vertices))
        faces = tuple(sorted(tuple(sorted(point(mesh.vertices[i]) for i in polygon.vertices))
                             for polygon in mesh.polygons))
        return (vertices, faces)

    def _canonical_mesh_signature(self, shape: str) -> tuple:
        if shape not in self._canonical_meshes:
            mesh = self._new_mesh("MSMD Canonical", shape)
            try:
                self._canonical_meshes[shape] = self._mesh_signature(mesh)
            finally:
                bpy.data.meshes.remove(mesh)
        return self._canonical_meshes[shape]

    @staticmethod
    def _world_bounds(obj) -> tuple[Vector, Vector]:
        corners = [obj.matrix_world @ Vector(corner) for corner in obj.bound_box]
        return (Vector(tuple(min(c[axis] for c in corners) for axis in range(3))),
                Vector(tuple(max(c[axis] for c in corners) for axis in range(3))))

    def _engineering_snapshot(self) -> dict:
        bpy.context.view_layer.update()
        objects = self._objects()
        roles: dict[str, Any] = {}
        duplicate_roles = False
        for obj in objects:
            role = obj.get(ROLE_KEY)
            if role in roles:
                duplicate_roles = True
            roles[role] = obj
        wheels = [roles.get("rover_wheel_" + suffix) for suffix in ("fl", "fr", "rl", "rr")]
        deck = roles.get("rover_deck")
        axles = [roles.get("rover_axle_front"), roles.get("rover_axle_rear")]
        parameters = {key: None for key in ROVER_DEFAULTS}
        if all(wheels):
            parameters["wheel_diameter_mm"] = round(sum(float(self._world_bounds(w)[1].z
                                                          - self._world_bounds(w)[0].z)
                                                       for w in wheels) / 4, 3)
            parameters["wheelbase_mm"] = round(abs((wheels[0].location.y + wheels[1].location.y
                                                      - wheels[2].location.y - wheels[3].location.y) / 2), 3)
            parameters["track_width_mm"] = round(abs((wheels[1].location.x + wheels[3].location.x
                                                        - wheels[0].location.x - wheels[2].location.x) / 2), 3)
        side_clearance = None
        ground_clearance = None
        axle_overhang = None
        if deck:
            deck_min, deck_max = self._world_bounds(deck)
            ground_clearance = round(float(deck_min.z), 3)
            if all(wheels):
                side_clearance = round(min(float(deck_min.x - self._world_bounds(w)[1].x
                                                 if w.location.x < deck.location.x
                                                 else self._world_bounds(w)[0].x - deck_max.x)
                                           for w in wheels), 3)
            if all(axles):
                axle_overhang = round(max(0.0, *(float(max(deck_min.y - a.location.y,
                                                          a.location.y - deck_max.y))
                                                   for a in axles)), 3)
        metrics = {"side_clearance_mm": side_clearance,
                   "ground_clearance_mm": ground_clearance,
                   "axle_overhang_mm": axle_overhang}
        complete = (len(objects) == len(ROVER_ROLES) and not duplicate_roles
                    and set(roles) == set(ROVER_ROLES))
        configurable = complete and all(value is not None for value in parameters.values())
        detail = "Nine expected rover parts are present and match the configurable layout."
        if not complete:
            detail = "Rover parts are missing, duplicated, or extra; configuration is unavailable."
            configurable = False
        elif configurable:
            layout = self._rover_layout(**parameters)
            for role in ROVER_ROLES:
                obj = roles[role]
                spec = layout[role]
                if (obj.parent or obj.modifiers or obj.constraints or obj.data.shape_keys
                        or self._mesh_signature(obj.data) != self._canonical_mesh_signature(spec["shape"])
                        or any(abs(float(a) - float(b)) > 0.05 for a, b in zip(obj.location, spec["location"]))
                        or any(abs(float(a) - float(b)) > 0.01 for a, b in zip(obj.scale,
                                        (d / 2 for d in spec["dimensions"])))
                        or any(abs(float(a) - float(b)) > 0.01 for a, b in zip(obj.rotation_euler, spec["rotation"]))):
                    configurable = False
                    detail = "A rover part was edited outside the parameter layout; configuration is unavailable."
                    break
        wheel_bottoms = [float(self._world_bounds(w)[0].z) for w in wheels] if all(wheels) else []
        checks = [
            {"id": "template", "label": "Configurable assembly", "ok": bool(configurable), "detail": detail},
            {"id": "side_clearance", "label": "Wheel-to-deck side gap", "ok": side_clearance is not None and side_clearance >= 2,
             "detail": "Measured %.1f mm; aim for at least 2 mm." % side_clearance if side_clearance is not None else "Cannot measure without deck and four wheels."},
            {"id": "ground_clearance", "label": "Deck ground clearance", "ok": ground_clearance is not None and ground_clearance >= 5,
             "detail": "Measured %.1f mm from deck underside to ground." % ground_clearance if ground_clearance is not None else "Cannot measure without deck."},
            {"id": "axle_on_deck", "label": "Axle centers under deck", "ok": axle_overhang is not None and axle_overhang <= 0.05,
             "detail": "Axle center overhang %.1f mm beyond deck ends." % axle_overhang if axle_overhang is not None else "Cannot measure without deck and two axles."},
            {"id": "wheel_ground_contact", "label": "Wheel bottoms at ground", "ok": len(wheel_bottoms) == 4 and all(abs(v) <= 0.2 for v in wheel_bottoms),
             "detail": "Wheel bottom offsets: " + ", ".join("%.1f" % v for v in wheel_bottoms) + " mm." if wheel_bottoms else "Cannot measure without four wheels."},
        ]
        return {"project": ROVER_PROJECT, "configurable": bool(configurable),
                "parameters": parameters, "metrics": metrics, "checks": checks,
                "notice": "Geometry checks only. No rolling, strength, or printer-fit simulation."}

    def _configure_rover(self, action: dict) -> None:
        engineering = self._engineering_snapshot()
        parameters = dict(engineering["parameters"])
        for key in ROVER_LIMITS:
            if key in action:
                parameters[key] = float(action[key])
        layout = self._rover_layout(**parameters)
        by_role = {obj[ROLE_KEY]: obj for obj in self._objects()}
        for role in ROVER_ROLES:
            spec = layout[role]
            obj = by_role[role]
            obj.location = spec["location"]
            obj.scale = [dimension / 2 for dimension in spec["dimensions"]]
            obj.rotation_euler = spec["rotation"]
        bpy.context.view_layer.update()

    def _check_print(self) -> dict:
        objects = self._objects()
        if not objects:
            return {"ready": False, "issues": ["No studio meshes to inspect"], "parts": []}
        parts = []
        for obj in objects:
            bm = bmesh.new()
            bm.from_mesh(obj.data)
            non_manifold = sum(1 for e in bm.edges if not e.is_manifold)
            loose = sum(1 for v in bm.verts if not v.link_edges)
            bm.free()
            dims = [round(float(d), 3) for d in obj.dimensions]
            parts.append({"id": obj[ID_KEY], "name": obj.name, "dimensions_mm": dims,
                          "non_manifold_edges": non_manifold, "loose_vertices": loose})
        issues = [f"{p['name']}: non-manifold mesh" for p in parts if p["non_manifold_edges"]]
        issues += [f"{p['name']}: zero or tiny dimension" for p in parts if min(p["dimensions_mm"]) < 0.2]
        issues += ["Separate parts may need union/supports before printing"]
        return {"ready": not any(p["non_manifold_edges"] or min(p["dimensions_mm"]) < 0.2 for p in parts),
                "issues": issues, "parts": parts, "units": "mm", "note": "Mesh checks are not a printability guarantee"}

    def _export_label(self) -> tuple[str, str, str]:
        if self._project() == ROVER_PROJECT:
            return ("MSMD-Rover", "Rover", "MSMD_Rover")
        return ("MSMD-Creature", "Creature", "MSMD_Creature")

    @staticmethod
    def _export_path(message: dict, suffix: str, prefix: str = "MSMD-Creature") -> Path:
        value = message.get("export_dir")
        if not isinstance(value, str) or not value or len(value) > 1024:
            raise StudioError("export_dir must be an absolute directory path")
        path = Path(value)
        if not path.is_absolute() or any(p in {"..", "."} for p in path.parts):
            raise StudioError("export_dir must be an absolute directory path")
        path = path.resolve()
        if not path.is_dir():
            raise StudioError("export_dir does not exist")
        for _ in range(10):
            candidate = path / (prefix + "-" + uuid.uuid4().hex[:12] + suffix)
            if not candidate.exists():
                return candidate
        raise StudioError("could not create a unique output name")

    def _export_stl(self, message: dict, action: dict) -> dict:
        targets = self._targets(action) if "target_ids" in action else self._objects()
        if not targets:
            raise StudioError("No meshes to export")
        prefix, _filename, solid_name = self._export_label()
        path = self._export_path(message, ".stl", prefix)
        depsgraph = bpy.context.evaluated_depsgraph_get()
        coordinates = []
        faces = []
        for obj in targets:
            evaluated = obj.evaluated_get(depsgraph)
            mesh = evaluated.to_mesh()
            try:
                matrix = obj.matrix_world
                offset = len(coordinates)
                coordinates.extend(tuple(matrix @ v.co) for v in mesh.vertices)
                faces.extend(tuple(offset + i for i in p.vertices) for p in mesh.polygons)
            finally:
                evaluated.to_mesh_clear()
        if not faces or len(coordinates) > MAX_OBJECTS * MAX_VERTICES:
            raise StudioError("STL mesh size out of bounds")
        # Voxel-union overlapping editable parts on a temporary object. The
        # editable collection and current selection are restored in finally.
        export_mesh = bpy.data.meshes.new("MSMD Temporary Export Mesh")
        export_mesh.from_pydata(coordinates, [], faces)
        export_mesh.update()
        temporary = bpy.data.objects.new("MSMD Temporary Export", export_mesh)
        bpy.context.scene.collection.objects.link(temporary)
        selected_before = list(bpy.context.selected_objects)
        active_before = bpy.context.view_layer.objects.active
        try:
            for obj in selected_before:
                obj.select_set(False)
            temporary.select_set(True)
            bpy.context.view_layer.objects.active = temporary
            export_mesh.remesh_voxel_size = 0.8 if self._project() == ROVER_PROJECT else 0.6
            if bpy.ops.object.voxel_remesh() != {"FINISHED"}:
                raise StudioError("Could not join parts for printing")
            export_mesh = temporary.data
            export_mesh.calc_loop_triangles()
            facets = []
            for tri in export_mesh.loop_triangles:
                verts = [export_mesh.vertices[i].co.copy() for i in tri.vertices]
                normal = (verts[1] - verts[0]).cross(verts[2] - verts[0]).normalized()
                facets.append((normal, verts))
            bm = bmesh.new()
            bm.from_mesh(export_mesh)
            non_manifold = sum(1 for edge in bm.edges if not edge.is_manifold)
            bm.free()
        finally:
            temp_mesh = temporary.data
            bpy.data.objects.remove(temporary, do_unlink=True)
            if temp_mesh.users == 0:
                bpy.data.meshes.remove(temp_mesh)
            if export_mesh != temp_mesh and export_mesh.users == 0:
                bpy.data.meshes.remove(export_mesh)
            for obj in selected_before:
                if obj.name in bpy.data.objects:
                    obj.select_set(True)
            bpy.context.view_layer.objects.active = active_before if active_before and active_before.name in bpy.data.objects else None
        if not facets or len(facets) > 100000:
            raise StudioError(f"STL triangle count {len(facets)} is out of bounds")
        if non_manifold:
            raise StudioError(f"STL contains {non_manifold} non-manifold edges")
        # ASCII STL, coordinates in mm. Exclusive create prevents overwrites.
        with path.open("x", encoding="ascii") as out:
            out.write("solid " + solid_name + "\n")
            for normal, verts in facets:
                out.write("facet normal %g %g %g\n outer loop\n" % tuple(normal))
                for v in verts:
                    out.write("vertex %g %g %g\n" % tuple(v))
                out.write("endloop\nendfacet\n")
            out.write("endsolid " + solid_name + "\n")
        return {"path": str(path), "parts": len(targets), "triangles": len(facets),
                "non_manifold_edges": non_manifold, "unioned": True, "units": "mm"}

    def _save(self, message: dict) -> dict:
        if not self._objects():
            raise StudioError("No creature to save")
        prefix, filename, _solid_name = self._export_label()
        candidate = self._export_path(message, ".blend", prefix)
        directory = candidate.with_suffix("")
        directory.mkdir()  # Exclusive new directory makes the save non-overwriting.
        path = directory / (filename + ".blend")
        # Blender's save operator changes the live file path. Copying the mainfile
        # leaves the current file/session untouched.
        try:
            bpy.ops.wm.save_as_mainfile(filepath=str(path), copy=True, compress=True)
        except Exception:
            if path.exists():
                path.unlink()
            directory.rmdir()
            raise
        if not path.is_file():
            raise StudioError("Blender did not create the project file")
        return {"path": str(path)}

    def _validate(self, message: dict) -> tuple[str, dict]:
        action = message.get("action")
        if not isinstance(action, dict):
            raise StudioError("action must be an object")
        kind = action.get("kind")
        if kind not in KINDS:
            raise StudioError("unsupported studio action")
        if set(action) - ACTION_FIELDS[kind] - {"kind"}:
            raise StudioError("unsupported field for studio action")
        if kind not in READ_ONLY and bpy.context.mode != "OBJECT":
            raise StudioError("Leave Edit Mode before using studio actions")
        if kind == "import_concept":
            if set(action) != {"kind", "concept"}:
                raise StudioError("A concept plan is required")
            try:
                action = {"kind": kind, "concept": concepts.validate_concept(action["concept"])}
            except concepts.ConceptError as exc:
                raise StudioError(str(exc)) from exc
        if kind in {"start_creature", "start_rover"} and self._objects():
            raise StudioError("A creature already exists in this scene")
        if kind == "configure_rover":
            if self._project() != ROVER_PROJECT:
                raise StudioError("Start a Rolling Rover project first")
            if not any(key in action for key in ROVER_LIMITS):
                raise StudioError("Provide at least one rover parameter")
            for key, (minimum, maximum) in ROVER_LIMITS.items():
                if key in action:
                    self._number(action[key], minimum, maximum, key)
            if not self._engineering_snapshot()["configurable"]:
                raise StudioError("Rover parts changed; restore the layout before configuring")
        if kind not in READ_ONLY | {"save", "export_stl", "select", "undo", "redo", "import_concept"}:
            self._ensure_checkpointable()
        if kind in {"select", "resize", "move", "rotate", "duplicate", "color", "remove"}:
            self._targets(action)
        if kind == "select" and action.get("mode", "replace") not in {"replace", "add", "toggle"}:
            raise StudioError("select mode must be replace, add, or toggle")
        if kind == "resize":
            self._number(action.get("factor"), 0.1, 10, "factor")
        if kind == "move":
            delta = action.get("delta")
            if not isinstance(delta, list) or len(delta) != 3:
                raise StudioError("delta must be three millimetre values")
            for v in delta:
                self._number(v, -100, 100, "delta")
        if kind == "rotate":
            if action.get("axis") not in {"x", "y", "z"}:
                raise StudioError("axis must be x, y, or z")
            self._number(action.get("degrees"), -180, 180, "degrees")
        if kind == "color" and action.get("color") not in COLORS:
            raise StudioError("unknown color")
        if kind == "add_shape" and action.get("shape") not in SHAPES:
            raise StudioError("unknown shape")
        if kind == "add_shape" and "role" in action and (
            not isinstance(action["role"], str) or not 1 <= len(action["role"]) <= 32
            or not all(c.isalnum() or c in " _-" for c in action["role"])
        ):
            raise StudioError("role must be a short plain-text label")
        if kind == "add_shape" and len(self._objects()) >= MAX_OBJECTS:
            raise StudioError("maximum object count reached")
        if kind == "duplicate" and len(self._objects()) + len(action["target_ids"]) > MAX_OBJECTS:
            raise StudioError("maximum object count reached")
        if kind == "duplicate" and any(abs(float(o.location.x) + 8) > 500 for o in self._targets(action)):
            raise StudioError("resulting location exceeds 500 mm")
        if kind in {"save", "export_stl"}:
            self._export_path(message, ".blend" if kind == "save" else ".stl",
                              self._export_label()[0])
        return kind, action

    def _apply(self, kind: str, action: dict, message: dict) -> tuple[str, dict | None]:
        data = None
        if kind == "inspect":
            return "Studio scene inspected", None
        if kind == "check_print":
            return "Mesh diagnostics complete", self._check_print()
        if kind == "save":
            return "Project saved", self._save(message)
        if kind == "export_stl":
            return "STL exported", self._export_stl(message, action)
        if kind == "import_concept":
            self._import_concept(action["concept"])
            return "Concept sketch sent to a new Blender scene", None
        if kind == "start_creature":
            self._start()
            return "Creature starter created", None
        if kind == "start_rover":
            self._start_rover()
            return "Rolling Rover chassis created", None
        if kind == "configure_rover":
            self._configure_rover(action)
            return "Rolling Rover dimensions updated", None
        if kind == "undo":
            if not self._undo:
                raise StudioError("Nothing to undo")
            preserve_selection = self._selection_at_last_edit is not None and self._selection_signature() != self._selection_at_last_edit
            current = self._state()
            previous = self._undo.pop()
            self._redo.append(current)
            self._restore(previous, preserve_selection=preserve_selection)
            self._selection_at_last_edit = self._selection_signature()
            return "Studio edit undone", None
        if kind == "redo":
            if not self._redo:
                raise StudioError("Nothing to redo")
            preserve_selection = self._selection_at_last_edit is not None and self._selection_signature() != self._selection_at_last_edit
            current = self._state()
            next_state = self._redo.pop()
            self._undo.append(current)
            self._restore(next_state, preserve_selection=preserve_selection)
            self._selection_at_last_edit = self._selection_signature()
            return "Studio edit redone", None
        targets = self._targets(action) if kind not in {"add_shape"} else []
        if kind == "select":
            mode = action.get("mode", "replace")
            if mode not in {"replace", "add", "toggle"}:
                raise StudioError("select mode must be replace, add, or toggle")
            if mode == "replace":
                for obj in bpy.context.selected_objects:
                    obj.select_set(False)
            for obj in targets:
                obj.select_set(not obj.select_get() if mode == "toggle" else True)
            bpy.context.view_layer.objects.active = targets[-1] if targets[-1].select_get() else None
        elif kind == "resize":
            factor = float(action["factor"])
            for obj in targets:
                if any(not 0.2 <= float(d) * factor <= 200 for d in obj.dimensions):
                    raise StudioError("resulting dimensions must be 0.2–200 mm")
            for obj in targets:
                obj.scale *= factor
        elif kind == "move":
            delta = Vector(action["delta"])
            for obj in targets:
                if any(abs(float(v)) > 500 for v in obj.location + delta):
                    raise StudioError("resulting location exceeds 500 mm")
            for obj in targets:
                obj.location += delta
        elif kind == "rotate":
            index = "xyz".index(action["axis"])
            amount = math.radians(float(action["degrees"]))
            for obj in targets:
                obj.rotation_euler[index] += amount
        elif kind == "color":
            for obj in targets:
                self._apply_color(obj, action["color"])
        elif kind == "add_shape":
            shape = action["shape"]
            role = action.get("role", shape)
            obj = self._add(role.title(), role, shape, (0, -35, 25), (15, 15, 15), "sky")
            for selected in bpy.context.selected_objects:
                selected.select_set(False)
            obj.select_set(True)
            bpy.context.view_layer.objects.active = obj
        elif kind == "duplicate":
            for selected in bpy.context.selected_objects:
                selected.select_set(False)
            for obj in targets:
                new = obj.copy()
                new.data = obj.data.copy()
                self._collection().objects.link(new)
                new.name = obj.name + " Copy"
                new[ID_KEY] = uuid.uuid4().hex
                new.location += Vector((8, 0, 0))
                new.select_set(True)
                bpy.context.view_layer.objects.active = new
        elif kind == "remove":
            for obj in targets:
                mesh = obj.data
                bpy.data.objects.remove(obj, do_unlink=True)
                if mesh.users == 0:
                    bpy.data.meshes.remove(mesh)
        bpy.context.view_layer.update()
        return "Studio action applied", data

    def handle(self, message: dict, session_id: int = 0) -> dict:
        request_id = message.get("request_id")
        if not isinstance(request_id, str) or not 1 <= len(request_id) <= 128:
            return {"type": "studio_result", "request_id": request_id, "ok": False,
                    "message": "request_id must be a string of 1–128 characters", "snapshot": self.snapshot()}
        key = (session_id, request_id)
        digest = json.dumps({k: v for k, v in message.items() if k not in {"_session_id", "type"}}, sort_keys=True, default=str)
        if key in self._cache:
            old_digest, result = self._cache[key]
            if digest == old_digest:
                return copy.deepcopy(result)
            return {"type": "studio_result", "request_id": request_id, "ok": False,
                    "message": "request_id reused with different content", "snapshot": self.snapshot()}
        self.sync_external()
        prior = None
        try:
            kind, action = self._validate(message)
            expected = message.get("expected_revision")
            if kind == "import_concept" or (kind not in READ_ONLY and expected is not None):
                if isinstance(expected, bool) or not isinstance(expected, int) or expected != self.revision:
                    raise StudioError("Scene changed; refresh and try again")
            if kind not in READ_ONLY and kind not in {"save", "export_stl", "undo", "redo", "select", "import_concept"}:
                prior = self._state()
            text, data = self._apply(kind, action, message)
            if kind == "import_concept":
                self._undo.clear()
                self._redo.clear()
                self._selection_at_last_edit = None
            if prior is not None:
                self._undo.append(prior)
                del self._undo[:-MAX_HISTORY]
                self._redo.clear()
                self._selection_at_last_edit = self._selection_signature()
            self.sync_external(invalidate_history=False)
            result = {"type": "studio_result", "request_id": request_id, "ok": True,
                      "message": text, "snapshot": self.snapshot()}
            if data is not None:
                result["data"] = data
        except Exception as exc:
            if prior is not None:
                self._restore(prior)
                self._signature, self._content_signature = self._fingerprints()
            result = {"type": "studio_result", "request_id": request_id, "ok": False,
                      "message": str(exc) if isinstance(exc, StudioError) else "Studio action failed",
                      "snapshot": self.snapshot()}
        self._cache[key] = (digest, copy.deepcopy(result))
        while len(self._cache) > MAX_REQUESTS:
            self._cache.popitem(last=False)
        return result
