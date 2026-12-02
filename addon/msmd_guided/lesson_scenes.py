"""Non-destructive Blender scene handoff for guided lessons.

Each lesson gets a separate scene. Existing scenes and
objects stay in the .blend file; ending a lesson only switches the active window
back to the scene that was active when the lesson began.
"""

from __future__ import annotations

from typing import Any

import bpy
import bmesh

from .car_demo import CarDemo

ALLOWED_LESSONS = {"car-demo", "low-poly-car", "snowman"}
DEFAULT_CAMERA_LOCATION = (7.0, -7.0, 5.0)
DEFAULT_CAMERA_ROTATION = (1.109319, 0.0, 0.785398)
DEFAULT_LIGHT_LOCATION = (4.076245, -1.005454, 5.903862)
DEFAULT_LIGHT_ROTATION = (0.373, 0.0, 0.785398)


class LessonScenes:
    def __init__(self) -> None:
        self.scene: Any = None
        self.car_demo: CarDemo | None = None
        self._saved_windows: list[tuple[Any, Any]] = []
        self._aliases: dict[int, tuple[str, str]] = {}
        self._used_aliases: set[str] = set()
        self._alias_counts: dict[str, int] = {}

    @property
    def active(self) -> bool:
        return self.scene is not None

    def begin(self, lesson_id: str | None = None) -> dict[str, Any]:
        """Create a fresh lesson scene and return canonical-to-real starter names."""
        if lesson_id not in ALLOWED_LESSONS:
            raise ValueError(f"lesson_id must be one of: {', '.join(sorted(ALLOWED_LESSONS))}")
        if self.active:
            raise RuntimeError("A guided lesson scene is already active")
        if getattr(bpy.context, "mode", "OBJECT") != "OBJECT":
            raise RuntimeError("Switch Blender to Object Mode before starting a lesson")

        lesson_slug = _safe_scene_suffix(lesson_id or "lesson")
        scene = bpy.data.scenes.new(_unique_scene_name(f"Rivet Lesson · {lesson_slug}"))
        self.scene = scene
        self._saved_windows = [
            (window, window.scene)
            for window in list(bpy.context.window_manager.windows)
        ]
        self._aliases.clear()
        self._used_aliases.clear()
        self._alias_counts.clear()

        result = {"scene_name": scene.name, "lesson_id": lesson_id}
        if lesson_id == "car-demo":
            self.car_demo = CarDemo(scene)
            result.update(object_names={}, actual_object_names={}, car_demo=self.car_demo.status())
        else:
            result.update(self._add_starter(scene))

        for window, _old_scene in self._saved_windows:
            try:
                window.scene = scene
            except (ReferenceError, RuntimeError):
                continue
        if self.car_demo:
            self.car_demo.frame_viewports()
        return result

    def _add_starter(self, scene: Any) -> dict[str, Any]:
        # Build the familiar default 2 m cube without bpy.ops, which needs a
        # live VIEW_3D context and is unavailable in Blender background mode.
        mesh = bpy.data.meshes.new(_unique_data_name("Cube", bpy.data.meshes))
        bm = bmesh.new()
        bmesh.ops.create_cube(bm, size=2.0)
        bm.to_mesh(mesh)
        bm.free()
        cube = bpy.data.objects.new(_unique_data_name("Cube", bpy.data.objects), mesh)
        scene.collection.objects.link(cube)
        self._remember(cube, "Cube")

        camera_data = bpy.data.cameras.new(_unique_data_name("Camera", bpy.data.cameras))
        camera = bpy.data.objects.new(_unique_data_name("Camera", bpy.data.objects), camera_data)
        scene.collection.objects.link(camera)
        camera.location = DEFAULT_CAMERA_LOCATION
        camera.rotation_euler = DEFAULT_CAMERA_ROTATION
        scene.camera = camera

        light_data = bpy.data.lights.new(_unique_data_name("Light", bpy.data.lights), type="POINT")
        light = bpy.data.objects.new(_unique_data_name("Light", bpy.data.objects), light_data)
        scene.collection.objects.link(light)
        light.location = DEFAULT_LIGHT_LOCATION
        light.rotation_euler = DEFAULT_LIGHT_ROTATION

        view_layer = scene.view_layers[0]
        cube.select_set(True, view_layer=view_layer)
        view_layer.objects.active = cube

        return {
            # Quest definitions use canonical names from a clean factory
            # scene. Keep the physical Blender ID visible separately.
            "object_names": {"Cube": "Cube"},
            "actual_object_names": {"Cube": cube.name},
        }

    def end(self) -> dict[str, Any]:
        if not self.active:
            return {"scene_name": None, "object_names": {}, "actual_object_names": {}}

        lesson_scene = self.scene
        self._leave_edit_mode(lesson_scene)
        if self.car_demo:
            self.car_demo.restore_viewports()
        for window, old_scene in self._saved_windows:
            try:
                if window.scene == lesson_scene and old_scene and old_scene.name in bpy.data.scenes:
                    window.scene = old_scene
            except (ReferenceError, RuntimeError):
                continue

        result = {"scene_name": lesson_scene.name, "object_names": {}, "actual_object_names": {}}
        # Keep the lesson scene and its work in the .blend file. The user may
        # return to it later, and removing it could discard edits or saves.
        self.scene = None
        self.car_demo = None
        self._saved_windows = []
        self._aliases.clear()
        self._used_aliases.clear()
        self._alias_counts.clear()
        return result

    @staticmethod
    def _leave_edit_mode(lesson_scene: Any) -> None:
        """Commit an active lesson edit before restoring the user's scene."""
        for window in list(bpy.context.window_manager.windows):
            try:
                if window.scene != lesson_scene:
                    continue
                with bpy.context.temp_override(window=window, scene=lesson_scene, view_layer=window.view_layer):
                    if str(getattr(bpy.context, "mode", "OBJECT")).startswith("EDIT"):
                        bpy.ops.object.mode_set(mode="OBJECT")
            except (ReferenceError, RuntimeError, TypeError):
                continue
        try:
            if bpy.context.scene == lesson_scene and str(getattr(bpy.context, "mode", "OBJECT")).startswith("EDIT"):
                bpy.ops.object.mode_set(mode="OBJECT")
        except (RuntimeError, TypeError):
            pass

    def alias(self, obj: Any) -> str:
        """Return the stable lesson-local name used by quest checks/snapshots."""
        pointer = obj.as_pointer()
        previous = self._aliases.get(pointer)
        if previous is not None:
            previous_name, alias = previous
            if obj.name == previous_name:
                return alias
            self._used_aliases.discard(alias)

        # Objects added by ordinary Blender tools acquire global suffixes when
        # another scene already owns e.g. Cylinder. Strip Blender's global
        # numeric suffix, then allocate the same lesson-local sequence a clean
        # factory scene would have produced.
        base = _strip_numeric_suffix(obj.name)
        alias = self._allocate_alias(base)
        self._aliases[pointer] = (obj.name, alias)
        return alias

    def snapshot_aliases(self) -> dict[str, str]:
        if not self.active:
            return {}
        return {
            obj.name: self.alias(obj)
            for obj in self.scene.objects
        }

    def _remember(self, obj: Any, requested_alias: str) -> str:
        alias = self._allocate_alias(requested_alias)
        self._aliases[obj.as_pointer()] = (obj.name, alias)
        return alias

    def _allocate_alias(self, base: str) -> str:
        if base not in self._used_aliases:
            self._used_aliases.add(base)
            return base
        index = self._alias_counts.get(base, 1)
        candidate = f"{base}.{index:03d}"
        while candidate in self._used_aliases:
            index += 1
            candidate = f"{base}.{index:03d}"
        self._alias_counts[base] = index + 1
        self._used_aliases.add(candidate)
        return candidate


def _safe_scene_suffix(value: str) -> str:
    safe = "".join(char if char.isalnum() or char in "-_" else "-" for char in value)
    return safe.strip("-")[:48] or "lesson"


def _strip_numeric_suffix(name: str) -> str:
    if len(name) > 4 and name[-4] == "." and name[-3:].isdigit():
        return name[:-4]
    return name


def _unique_scene_name(name: str) -> str:
    base = name
    index = 1
    while name in bpy.data.scenes:
        name = f"{base}.{index:03d}"
        index += 1
    return name


def _unique_data_name(name: str, collection: Any) -> str:
    if name not in collection:
        return name
    index = 1
    while f"{name}.{index:03d}" in collection:
        index += 1
    return f"{name}.{index:03d}"
