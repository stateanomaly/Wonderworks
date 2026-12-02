"""Validate bounded concept sketches before they touch a Blender scene."""
from __future__ import annotations

import math
import re

ID_PATTERN = re.compile(r"[a-zA-Z0-9_-]{1,32}\Z")
SHAPES = {"cube", "sphere", "cylinder", "cone"}
COLORS = {"coral", "cream", "sky", "mint", "lavender", "sunny", "charcoal"}
HEX_COLOR = re.compile(r"#[0-9a-fA-F]{6}\Z")
ROOT_FIELDS = {"version", "title", "description", "parts"}
PART_FIELDS = {"id", "name", "shape", "position", "dimensions", "rotation", "color"}


class ConceptError(ValueError):
    pass


def _fields(value, expected, label):
    if not isinstance(value, dict) or set(value) != expected:
        raise ConceptError(f"{label} has missing or unexpected fields")


def _text(value, minimum, maximum, label):
    if not isinstance(value, str) or len(value) > maximum or len(value.strip()) < minimum:
        raise ConceptError(f"{label} must be {minimum}–{maximum} characters")
    return value.strip()


def _vector(value, minimum, maximum, label):
    if not isinstance(value, list) or len(value) != 3 or any(
        isinstance(number, bool) or not isinstance(number, (int, float))
        or not math.isfinite(number) or not minimum <= number <= maximum
        for number in value
    ):
        raise ConceptError(f"{label} needs three finite values from {minimum} to {maximum}")
    return [float(number) for number in value]


def _loft(value):
    _fields(value, {"rings", "sides"}, "Loft")
    rings, sides = value["rings"], value["sides"]
    if type(sides) is not int or not 8 <= sides <= 32 or not isinstance(rings, list) or not 2 <= len(rings) <= 16:
        raise ConceptError("A loft needs 2–16 rings and 8–32 sides")
    clean = []
    for ring in rings:
        if not isinstance(ring, list) or len(ring) != 5:
            raise ConceptError("A ring needs center XYZ and two radii")
        x, y, z = _vector(ring[:3], -0.5, 0.5, "Ring center")
        rx, ry, _ = _vector([*ring[3:], 0.005], 0.005, 0.5, "Ring radius")
        if abs(x) + rx > 0.5 + 1e-12 or abs(y) + ry > 0.5 + 1e-12 or clean and z - clean[-1][2] < 0.001:
            raise ConceptError("Loft rings must stay in bounds and ascend in Z")
        clean.append([x, y, z, rx, ry])
    return {"rings": clean, "sides": sides}


def _mesh(value):
    _fields(value, {"vertices", "faces", "smooth"}, "Mesh")
    vertices, faces, smooth = value["vertices"], value["faces"], value["smooth"]
    if not isinstance(vertices, list) or not 3 <= len(vertices) <= 192:
        raise ConceptError("A custom mesh needs 3–192 vertices")
    if not isinstance(faces, list) or not 1 <= len(faces) <= 384 or type(smooth) is not bool:
        raise ConceptError("A custom mesh needs 1–384 triangles and a shading mode")
    vertices = [_vector(v, -0.5, 0.5, "Vertex") for v in vertices]
    clean = []
    for face in faces:
        if not isinstance(face, list) or len(face) != 3 or any(type(i) is not int or not 0 <= i < len(vertices) for i in face) or len(set(face)) != 3:
            raise ConceptError("Triangle indices must be distinct and in range")
        a, b, c = [vertices[i] for i in face]
        u, v = [b[i] - a[i] for i in range(3)], [c[i] - a[i] for i in range(3)]
        cross = [u[1]*v[2]-u[2]*v[1], u[2]*v[0]-u[0]*v[2], u[0]*v[1]-u[1]*v[0]]
        if sum(axis * axis for axis in cross) <= 1e-10:
            raise ConceptError("A custom mesh contains a degenerate triangle")
        clean.append(face[:])
    return {"vertices": vertices, "faces": clean, "smooth": smooth}


def validate_concept(value):
    """Return a detached canonical part plan, or raise before any scene write."""
    _fields(value, ROOT_FIELDS, "Concept")
    version = value["version"]
    if type(version) is not int or version not in {1, 2}:
        raise ConceptError("Unsupported concept version")
    title = _text(value["title"], 1, 80, "Title")
    description = _text(value["description"], 0, 600, "Description")
    source_parts = value["parts"]
    max_parts = 32 if version == 1 else 64
    if not isinstance(source_parts, list) or not 1 <= len(source_parts) <= max_parts:
        raise ConceptError(f"A concept needs 1–{max_parts} parts")
    ids = set()
    parts = []
    for part in source_parts:
        shape = part.get("shape") if isinstance(part, dict) else None
        custom = version == 2 and isinstance(shape, str) and shape in {"loft", "mesh"}
        _fields(part, PART_FIELDS | ({"geometry"} if custom else set()), "Part")
        part_id = part["id"]
        if not isinstance(part_id, str) or not ID_PATTERN.fullmatch(part_id) or part_id in ids:
            raise ConceptError("Part IDs must be unique plain slugs of 1–32 characters")
        ids.add(part_id)
        name = _text(part["name"], 1, 60, "Part name")
        if not custom and (not isinstance(shape, str) or shape not in SHAPES):
            raise ConceptError("Choose a supported shape")
        color = part["color"]
        if not isinstance(color, str) or not (color in COLORS or version == 2 and HEX_COLOR.fullmatch(color)):
            raise ConceptError("Choose a palette or supported hex color")
        result = {
            "id": part_id, "name": name, "shape": shape,
            "position": _vector(part["position"], -250, 250, "Position"),
            "dimensions": _vector(part["dimensions"], 0.5, 200, "Dimensions"),
            "rotation": _vector(part["rotation"], -180, 180, "Rotation"),
            "color": color.lower(),
        }
        if custom:
            result["geometry"] = _loft(part["geometry"]) if shape == "loft" else _mesh(part["geometry"])
        parts.append(result)
    return {"version": version, "title": title, "description": description, "parts": parts}
