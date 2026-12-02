"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createStudioConcepts } = require("../main/studio-concepts");

const concept = { version: 1, title: "Rocket", description: "A toy rocket.", parts: [
  { id: "body", name: "Body", shape: "cylinder", position: [0, 0, 10], dimensions: [20, 20, 40], rotation: [0, 0, 0], color: "coral" },
] };

test("generation only previews; explicit current-ID send uses Blender revision", async () => {
  const actions = [];
  const controller = createStudioConcepts({ chatgpt: { generate: async () => concept }, studio: { action: async (action) => { actions.push(action); return { ok: true }; } } });
  const result = await controller.generateConcept({ brief: "rocket" });
  assert.equal(actions.length, 0);
  assert.equal(result.concept.title, "Rocket");
  await assert.rejects(controller.sendConcept({ id: "stale", revision: 4 }), /no longer current/);
  assert.deepEqual(await controller.sendConcept({ id: result.id, revision: 4 }), { ok: true });
  assert.equal(actions[0].kind, "import_concept");
  assert.equal(actions[0].revision, 4);
  assert.deepEqual(actions[0].concept, concept);
  controller.dispose();
});

test("new generation supersedes old response and invalid output never becomes sendable", async () => {
  let resolveFirst;
  let count = 0;
  const controller = createStudioConcepts({ chatgpt: { generate: async () => ++count === 1 ? new Promise((resolve) => { resolveFirst = resolve; }) : concept }, studio: { action: async () => ({ ok: true }) } });
  const first = controller.generateConcept({ brief: "first" });
  const second = await controller.generateConcept({ brief: "second" });
  resolveFirst(concept);
  await assert.rejects(first);
  assert.equal(controller.state().concept.id, second.id);
  controller.dispose();
  const malformed = createStudioConcepts({ chatgpt: { generate: async () => ({ ...concept, parts: [{ ...concept.parts[0], shape: "script" }] }) }, studio: { action: async () => ({ ok: true }) } });
  await assert.rejects(malformed.generateConcept({ brief: "bad" }));
  assert.equal(malformed.state().concept, null);
  malformed.dispose();
});


test("account reset clears prior context and rejects late generation and stale handoff", async () => {
  const contexts = []; let resolvePending;
  const controller = createStudioConcepts({ chatgpt: { generate: async (_brief, previous) => {
    contexts.push(previous); return contexts.length === 2 ? new Promise(resolve => { resolvePending = resolve; }) : concept;
  } }, studio: { action: async () => ({ ok: true }) } });
  const first = await controller.generateConcept({ brief: "first account" });
  const pending = controller.generateConcept({ brief: "still first account" });
  controller.reset();
  assert.equal(controller.state().concept, null);
  resolvePending(concept); await assert.rejects(pending);
  await assert.rejects(controller.sendConcept({ id: first.id, revision: 1 }), /no longer current/);
  await controller.generateConcept({ brief: "second account" });
  assert.equal(contexts[2], undefined);
  controller.dispose();
});

test("point edit replaces only its selected part and undo restores earlier previews", async () => {
  const original = { ...concept, parts: [concept.parts[0], {
    id: "cape", name: "Cape", shape: "cube", position: [0, 4, 10], dimensions: [10, 2, 12], rotation: [0, 0, 0], color: "sky",
  }] };
  const refinedCape = { ...original.parts[1], dimensions: [10, 2, 30], position: [0, 4, 18] };
  const actions = []; const calls = [];
  const controller = createStudioConcepts({ chatgpt: {
    generate: async () => original,
    refinePart: async (...args) => { calls.push(args); return refinedCape; },
  }, studio: { action: async (action) => { actions.push(action); return { ok: true }; } } });
  const first = await controller.generateConcept({ brief: "hero" });
  assert.equal(controller.state().canUndo, false);
  const second = await controller.generateConcept({ brief: "extend the cape upward", target: { id: first.id, partId: "cape" } });
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], "extend the cape upward");
  assert.deepEqual(calls[0][1], original);
  assert.equal(calls[0][2], "cape");
  assert.deepEqual(second.concept.parts[1], refinedCape);
  assert.equal(JSON.stringify(second.concept.parts[0]), JSON.stringify(first.concept.parts[0]));
  assert.equal(second.concept.title, first.concept.title);
  assert.equal(second.concept.description, first.concept.description);
  assert.equal(second.concept.version, first.concept.version);
  assert.equal(controller.state().canUndo, true);
  assert.equal(actions.length, 0);
  const restored = controller.undoConcept({ id: second.id });
  assert.notEqual(restored.id, first.id);
  assert.deepEqual(restored.concept, first.concept);
  assert.equal(controller.state().canUndo, false);
  await assert.rejects(controller.sendConcept({ id: second.id, revision: 1 }), /no longer current/);
  await controller.sendConcept({ id: restored.id, revision: 1 });
  assert.deepEqual(actions[0].concept, original);
  controller.dispose();
});

test("point edit rejects stale and missing targets before provider invocation", async () => {
  let refinements = 0;
  const controller = createStudioConcepts({ chatgpt: {
    generate: async () => concept,
    refinePart: async () => { refinements++; return concept.parts[0]; },
  }, studio: { action: async () => ({ ok: true }) } });
  await assert.rejects(controller.generateConcept({ brief: "change", target: { id: "old", partId: "body" } }), /no longer current/);
  const first = await controller.generateConcept({ brief: "rocket" });
  for (const target of [null, {}, { id: "old", partId: "body" }, { id: first.id, partId: "missing" },
    { id: first.id, partId: "body", script: "run" }]) {
    await assert.rejects(controller.generateConcept({ brief: "change", target }));
  }
  assert.equal(refinements, 0);
  assert.equal(controller.state().concept.id, first.id);
  assert.equal(controller.state().busy, false);
  controller.dispose();
});

test("malicious or wrong-ID refinement cannot alter any preview", async () => {
  let reply;
  const controller = createStudioConcepts({ chatgpt: {
    generate: async () => concept,
    refinePart: async () => reply,
  }, studio: { action: async () => ({ ok: true }) } });
  const first = await controller.generateConcept({ brief: "rocket" });
  for (const candidate of [
    { ...concept.parts[0], id: "different" },
    { ...concept.parts[0], title: "Hacked title" },
    { ...concept, parts: [{ ...concept.parts[0], dimensions: [20, 20, 80] }] },
  ]) {
    reply = candidate;
    await assert.rejects(controller.generateConcept({ brief: "change", target: { id: first.id, partId: "body" } }));
    assert.deepEqual(controller.state().concept, first);
    assert.equal(controller.state().canUndo, false);
  }
  controller.dispose();
});

test("undo rejects stale and busy calls, supports multiple previews, and reset clears history", async () => {
  let resolvePending; let calls = 0;
  const controller = createStudioConcepts({ chatgpt: {
    generate: async () => ++calls === 3 ? new Promise((resolve) => { resolvePending = resolve; }) :
      ({ ...concept, title: `Rocket ${calls}` }),
  }, studio: { action: async () => ({ ok: true }) } });
  const first = await controller.generateConcept({ brief: "first" });
  const second = await controller.generateConcept({ brief: "second" });
  assert.equal(controller.state().canUndo, true);
  assert.throws(() => controller.undoConcept({ id: first.id }), /no longer current/);
  const pending = controller.generateConcept({ brief: "third" });
  assert.throws(() => controller.undoConcept({ id: second.id }), /Wait/);
  resolvePending({ ...concept, title: "Rocket 3" });
  const third = await pending;
  const backToSecond = controller.undoConcept({ id: third.id });
  assert.equal(backToSecond.concept.title, "Rocket 2");
  assert.equal(controller.state().canUndo, true);
  const backToFirst = controller.undoConcept({ id: backToSecond.id });
  assert.equal(backToFirst.concept.title, "Rocket 1");
  assert.equal(controller.state().canUndo, false);
  assert.throws(() => controller.undoConcept({ id: backToFirst.id }), /no earlier/);
  controller.reset();
  assert.equal(controller.state().concept, null);
  assert.equal(controller.state().canUndo, false);
  controller.dispose();
});
