"use strict";

const SHAPES = ["cube", "sphere", "cylinder", "cone"];
const COLORS = ["coral", "cream", "sky", "mint", "lavender", "sunny", "charcoal"];
const ID_PATTERN = /^[a-zA-Z0-9_-]{1,32}$/;
const HEX_COLOR_PATTERN = /^#[0-9a-fA-F]{6}$/;
const MAX_V2_BYTES = 60000;

const vector = (minimum, maximum) => ({
  type: "array", minItems: 3, maxItems: 3,
  items: { type: "number", minimum, maximum },
});
const CONCEPT_SCHEMA = Object.freeze({
  type: "object", additionalProperties: false,
  required: ["version", "title", "description", "parts"],
  properties: {
    version: { type: "integer", const: 1 },
    title: { type: "string", minLength: 1, maxLength: 80 },
    description: { type: "string", minLength: 0, maxLength: 600 },
    parts: {
      type: "array", minItems: 1, maxItems: 32,
      items: {
        type: "object", additionalProperties: false,
        required: ["id", "name", "shape", "position", "dimensions", "rotation", "color"],
        properties: {
          id: { type: "string", pattern: "^[a-zA-Z0-9_-]{1,32}$" },
          name: { type: "string", minLength: 1, maxLength: 60 },
          shape: { type: "string", enum: SHAPES },
          position: vector(-250, 250),
          dimensions: vector(0.5, 200),
          rotation: vector(-180, 180),
          color: { type: "string", enum: COLORS },
        },
      },
    },
  },
});

function object(value, keys, label) {
  if (!value || typeof value !== "object" || Array.isArray(value) ||
      Object.keys(value).length !== keys.length ||
      keys.some((key) => !Object.hasOwn(value, key))) {
    throw new Error(`${label} has missing or unexpected fields.`);
  }
}
function string(value, min, max, label) {
  if (typeof value !== "string" || value.length > max || value.trim().length < min) {
    throw new Error(`${label} must be ${min}–${max} characters.`);
  }
  return value.trim();
}
function boundedVector(value, min, max, label) {
  if (!Array.isArray(value) || value.length !== 3 ||
      value.some((number) => typeof number !== "number" || !Number.isFinite(number) || number < min || number > max)) {
    throw new Error(`${label} must contain three finite numbers from ${min} to ${max}.`);
  }
  return value.slice();
}

function boundedNumbers(value, length, min, max, label) {
  if (!Array.isArray(value) || value.length !== length ||
      value.some((number) => typeof number !== "number" || !Number.isFinite(number) || number < min || number > max)) {
    throw new Error(`${label} must contain ${length} finite numbers from ${min} to ${max}.`);
  }
  return value.slice();
}

function validateLoft(geometry) {
  object(geometry, ["rings", "sides"], "Loft geometry");
  if (!Number.isInteger(geometry.sides) || geometry.sides < 8 || geometry.sides > 32) {
    throw new Error("Loft sides must be an integer from 8 to 32.");
  }
  if (!Array.isArray(geometry.rings) || geometry.rings.length < 2 || geometry.rings.length > 16) {
    throw new Error("A loft needs 2–16 rings.");
  }
  let priorZ = -Infinity;
  const rings = geometry.rings.map((value) => {
    const ring = boundedNumbers(value, 5, -0.5, 0.5, "Loft ring");
    const [cx, cy, z, rx, ry] = ring;
    if (rx < 0.005 || ry < 0.005 || Math.abs(cx) + rx > 0.5 || Math.abs(cy) + ry > 0.5 ||
        z - priorZ < 0.001) {
      throw new Error("Loft rings must fit their bounds and rise by at least 0.001.");
    }
    priorZ = z;
    return ring;
  });
  return { rings, sides: geometry.sides };
}

function validateMesh(geometry) {
  object(geometry, ["vertices", "faces", "smooth"], "Mesh geometry");
  if (typeof geometry.smooth !== "boolean") throw new Error("Mesh smooth must be a boolean.");
  if (!Array.isArray(geometry.vertices) || geometry.vertices.length < 3 || geometry.vertices.length > 192) {
    throw new Error("A mesh needs 3–192 vertices.");
  }
  if (!Array.isArray(geometry.faces) || geometry.faces.length < 1 || geometry.faces.length > 384) {
    throw new Error("A mesh needs 1–384 faces.");
  }
  const vertices = geometry.vertices.map((value) => boundedNumbers(value, 3, -0.5, 0.5, "Mesh vertex"));
  const faces = geometry.faces.map((value) => {
    if (!Array.isArray(value) || value.length !== 3 ||
        value.some((index) => !Number.isInteger(index) || index < 0 || index >= vertices.length) ||
        new Set(value).size !== 3) {
      throw new Error("Mesh faces must have three distinct valid vertex indices.");
    }
    const [a, b, c] = value.map((index) => vertices[index]);
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    const cx = uy * vz - uz * vy, cy = uz * vx - ux * vz, cz = ux * vy - uy * vx;
    if (cx * cx + cy * cy + cz * cz <= 1e-10) throw new Error("Mesh faces must have nonzero area.");
    return value.slice();
  });
  return { vertices, faces, smooth: geometry.smooth };
}

function validateConcept(value) {
  object(value, ["version", "title", "description", "parts"], "Concept");
  if (value.version !== 1 && value.version !== 2) throw new Error("Unsupported concept version.");
  const title = string(value.title, 1, 80, "Title");
  const description = string(value.description, 0, 600, "Description");
  const maxParts = value.version === 1 ? 32 : 64;
  if (!Array.isArray(value.parts) || value.parts.length < 1 || value.parts.length > maxParts) {
    throw new Error(`A concept needs 1–${maxParts} parts.`);
  }
  const ids = new Set();
  const parts = value.parts.map((part) => {
    const baseKeys = ["id", "name", "shape", "position", "dimensions", "rotation", "color"];
    const custom = value.version === 2 && (part?.shape === "loft" || part?.shape === "mesh");
    object(part, custom ? [...baseKeys, "geometry"] : baseKeys, "Part");
    if (typeof part.id !== "string" || !ID_PATTERN.test(part.id) || ids.has(part.id)) throw new Error("Part IDs must be unique plain slugs of 1–32 characters.");
    ids.add(part.id);
    const name = string(part.name, 1, 60, "Part name");
    if (!SHAPES.includes(part.shape) && !custom) throw new Error("Choose a supported shape.");
    const hexColor = typeof part.color === "string" && HEX_COLOR_PATTERN.test(part.color);
    if (!COLORS.includes(part.color) && !(value.version === 2 && hexColor)) {
      throw new Error("Choose a palette color or v2 hex color.");
    }
    const canonical = {
      id: part.id, name, shape: part.shape,
      position: boundedVector(part.position, -250, 250, "Position"),
      dimensions: boundedVector(part.dimensions, 0.5, 200, "Dimensions"),
      rotation: boundedVector(part.rotation, -180, 180, "Rotation"),
      color: hexColor ? part.color.toLowerCase() : part.color,
    };
    if (custom) canonical.geometry = part.shape === "loft" ? validateLoft(part.geometry) : validateMesh(part.geometry);
    return canonical;
  });
  const canonical = { version: value.version, title, description, parts };
  if (value.version === 2 && Buffer.byteLength(JSON.stringify(canonical), "utf8") > MAX_V2_BYTES) {
    throw new Error("The v2 concept exceeds the 60,000-byte limit.");
  }
  return canonical;
}

module.exports = { CONCEPT_SCHEMA, validateConcept };
