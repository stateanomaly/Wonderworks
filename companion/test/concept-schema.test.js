const test = require("node:test");
const assert = require("node:assert/strict");
const { CONCEPT_SCHEMA, validateConcept } = require("../main/concept-schema");
const { validateAction, parseModelReply } = require("../main/studio-commands");

const plan = () => ({
  version: 1, title: "Friendly rover", description: "Two simple parts",
  parts: [
    { id: "body", name: "Body", shape: "cube", position: [0, 0, 18], dimensions: [40, 25, 12], rotation: [0, 0, 15], color: "coral" },
    { id: "wheel_1", name: "Wheel", shape: "cylinder", position: [20, -14, 8], dimensions: [16, 16, 7], rotation: [90, 0, 0], color: "charcoal" },
  ],
});

test("schema and canonical clone preserve the complete bounded plan", () => {
  assert.equal(CONCEPT_SCHEMA.additionalProperties, false);
  const original = plan();
  const value = validateConcept(original);
  assert.deepEqual(value, original);
  assert.notEqual(value, original);
  assert.notEqual(value.parts[0].position, original.parts[0].position);
  original.parts[0].position[0] = 100;
  assert.equal(value.parts[0].position[0], 0);
  assert.deepEqual(validateAction({ kind: "import_concept", concept: value }, {}), { kind: "import_concept", concept: value });
});

test("schema rejects malformed and over-bound plans", () => {
  const changes = [
    (p) => { p.extra = "execute"; },
    (p) => { p.version = true; },
    (p) => { p.title = " "; },
    (p) => { p.title = "x".repeat(81); },
    (p) => { p.description = "x".repeat(601); },
    (p) => { p.parts = []; },
    (p) => { p.parts = Array.from({ length: 33 }, (_, i) => ({ ...p.parts[0], id: `p${i}` })); },
    (p) => { p.parts[1].id = "body"; },
    (p) => { p.parts[0].id = "bad id"; },
    (p) => { p.parts[0].name = " "; },
    (p) => { p.parts[0].shape = "mesh"; },
    (p) => { p.parts[0].color = "ultraviolet"; },
    (p) => { p.parts[0].dimensions[0] = 0.49; },
    (p) => { p.parts[0].dimensions[1] = 201; },
    (p) => { p.parts[0].position[2] = 251; },
    (p) => { p.parts[0].rotation[0] = -181; },
    (p) => { p.parts[0].position[0] = Infinity; },
    (p) => { p.parts[0].rotation[0] = true; },
    (p) => { p.parts[0].dimensions = [1, 2]; },
    (p) => { p.parts[0].script = "anything"; },
  ];
  for (const change of changes) {
    const candidate = plan(); change(candidate);
    assert.throws(() => validateConcept(candidate));
  }
  assert.throws(() => validateAction({ kind: "import_concept", concept: plan(), code: "anything" }, {}));
});

test("spoken model action cannot skip explicit Send to Blender", () => {
  assert.throws(() => parseModelReply(JSON.stringify({ action: { kind: "import_concept", concept: plan() } }), {}));
});

const v2 = () => ({
  version: 2, title: "Curvy dragon", description: "A dragon with a bent neck and pointed crest.",
  parts: [
    { ...plan().parts[0], shape: "loft", color: "#Ff83A0", geometry: {
      rings: [[0, 0, -0.5, 0.1, 0.1], [0.1, 0, 0, 0.3, 0.2], [0, 0, 0.5, 0.05, 0.05]], sides: 16,
    } },
    { ...plan().parts[1], shape: "mesh", color: "mint", geometry: {
      vertices: [[-0.5, -0.5, 0], [0.5, -0.5, 0], [0, 0.5, 0]], faces: [[0, 1, 2]], smooth: false,
    } },
  ],
});

test("v2 validates loft and mesh geometry and returns a canonical deep clone", () => {
  const original = v2();
  const canonical = validateConcept(original);
  assert.equal(canonical.version, 2);
  assert.equal(canonical.parts[0].color, "#ff83a0");
  assert.deepEqual(canonical.parts[0].position, original.parts[0].position);
  assert.deepEqual(canonical.parts[0].geometry.rings, original.parts[0].geometry.rings);
  assert.deepEqual(canonical.parts[1].geometry.faces, [[0, 1, 2]]);
  original.parts[0].geometry.rings[0][0] = 0.25;
  original.parts[1].geometry.vertices[0][0] = 0;
  assert.equal(canonical.parts[0].geometry.rings[0][0], 0);
  assert.equal(canonical.parts[1].geometry.vertices[0][0], -0.5);
  assert.deepEqual(validateAction({ kind: "import_concept", concept: canonical }, {}).concept, canonical);
});

test("v2 rejects malformed loft rings, mesh faces, and injected fields", () => {
  const changes = [
    (p) => { p.parts[0].geometry.rings = p.parts[0].geometry.rings.slice(0, 1); },
    (p) => { p.parts[0].geometry.rings[1][2] = -0.4995; },
    (p) => { p.parts[0].geometry.rings[1][0] = 0.31; },
    (p) => { p.parts[0].geometry.rings[1][3] = 0.001; },
    (p) => { p.parts[0].geometry.rings[1][4] = -0.1; },
    (p) => { p.parts[0].geometry.sides = 7; },
    (p) => { p.parts[0].geometry.sides = 8.5; },
    (p) => { p.parts[0].geometry.script = "execute"; },
    (p) => { p.parts[0].color = "#xyzxyz"; },
    (p) => { p.parts[1].geometry.vertices[0][0] = -0.501; },
    (p) => { p.parts[1].geometry.faces[0] = [0, 1, 1]; },
    (p) => { p.parts[1].geometry.faces[0] = [0, 1, 3]; },
    (p) => { p.parts[1].geometry.faces[0] = [0, 1, 0.5]; },
    (p) => { p.parts[1].geometry.vertices[2] = [0, -0.5, 0]; },
    (p) => { p.parts[1].geometry.smooth = "true"; },
    (p) => { p.parts[1].geometry.code = "execute"; },
    (p) => { p.parts[0].geometry = null; },
    (p) => { p.parts[1].geometry = undefined; },
    (p) => { p.parts[0].script = "execute"; },
  ];
  for (const change of changes) {
    const candidate = v2(); change(candidate);
    assert.throws(() => validateConcept(candidate));
  }
  const primitive = v2(); primitive.parts[0].shape = "cube";
  assert.throws(() => validateConcept(primitive));
  const legacy = plan(); legacy.parts[0].color = "#ff83a0";
  assert.throws(() => validateConcept(legacy));
});

test("v2 enforces part, vertex, face, ring, and serialized byte limits", () => {
  const tooManyParts = v2();
  tooManyParts.parts = Array.from({ length: 65 }, (_, i) => ({ ...plan().parts[0], id: `part_${i}` }));
  assert.throws(() => validateConcept(tooManyParts));
  const tooManyRings = v2();
  tooManyRings.parts[0].geometry.rings = Array.from({ length: 17 }, (_, i) => [0, 0, -0.5 + i / 16, 0.1, 0.1]);
  assert.throws(() => validateConcept(tooManyRings));
  const tooManyVertices = v2();
  tooManyVertices.parts[1].geometry.vertices = Array.from({ length: 193 }, (_, i) => [i / 193 - 0.5, 0, 0]);
  assert.throws(() => validateConcept(tooManyVertices));
  const tooManyFaces = v2();
  tooManyFaces.parts[1].geometry.faces = Array.from({ length: 385 }, () => [0, 1, 2]);
  assert.throws(() => validateConcept(tooManyFaces));
  const tooLarge = v2();
  tooLarge.parts = Array.from({ length: 64 }, (_, i) => ({
    ...plan().parts[0], id: `p${i}`, shape: "mesh", geometry: {
      vertices: Array.from({ length: 192 }, (_, j) => j === 2 ? [0, 0.5, 0] : [j / 384 - 0.5, -0.5, 0]),
      faces: [[0, 1, 2]], smooth: true,
    },
  }));
  assert.throws(() => validateConcept(tooLarge), /60,000-byte/);
});
