const test = require("node:test");
const assert = require("node:assert/strict");
const { parseCommand, parseModelReply, validateAction } = require("../main/studio-commands");
const scene = {
  revision: 4, selected_ids: ["head"], active_id: "head",
  objects: [
    { id: "head", name: "Head", role: "head" },
    { id: "left", name: "Left ear", role: "ear" },
    { id: "right", name: "Right ear", role: "ear" },
  ],
};
test("pointing grounds a deictic command, while a named part takes precedence", () => {
  assert.deepEqual(parseCommand("make this bigger", scene).action, { kind: "resize", factor: 1.2, target_ids: ["head"] });
  assert.deepEqual(parseCommand("make the left ear bigger", scene).action.target_ids, ["left"]);
  assert.deepEqual(parseCommand("make his ears bigger", scene).action.target_ids, ["left", "right"]);
});
test("ambiguous singular or missing part does not edit a previous selection", () => {
  assert.equal(parseCommand("make the ear bigger", scene).action, undefined);
  assert.equal(parseCommand("make that wheel bigger", scene).action, undefined);
  assert.equal(parseCommand("make this smaller", { ...scene, selected_ids: [] }).action, undefined);
});
test("withdrawals and instructional questions cannot trigger an edit", () => {
  for (const text of ["don't make a creature", "do not delete this", "never paint it green", "not bigger"]) assert.equal(parseCommand(text, scene).action, undefined);
  assert.equal(parseCommand("how do I make a creature", scene), null);
  assert.equal(parseCommand("make this bigger and blue", scene), null);
});
test("color turns do not rotate the part; precise measurements are not approximated", () => {
  assert.equal(parseCommand("turn this blue", scene).action.kind, "color");
  assert.equal(parseCommand("make this twice as big", scene), null);
  assert.equal(parseCommand("move this up 30 mm", scene), null);
});
test("editing a creature is not interpreted as starting another one", () => {
  assert.equal(parseCommand("make a creature", scene).action.kind, "start_creature");
  assert.notEqual(parseCommand("make my creature bigger", scene)?.action?.kind, "start_creature");
  assert.notEqual(parseCommand("make my creature blue", scene)?.action?.kind, "start_creature");
});
test("model actions are restricted to real objects and bounded numeric arguments", () => {
  for (const action of [{ kind: "execute", code: "whatever" }, { kind: "resize", target_ids: ["invented"], factor: 1.2 }, { kind: "move", target_ids: ["head"], delta: [Infinity, 0, 0] }, { kind: "color", target_ids: ["head"], color: "ultraviolet" }]) assert.throws(() => validateAction(action, scene));
  assert.throws(() => parseModelReply('[{"action":{"kind":"remove","target_ids":["head"]}}]', scene));
  assert.throws(() => parseModelReply('{"action":{"kind":"remove","target_ids":["head"]},"message":"maybe"}', scene));
  assert.deepEqual(parseModelReply('{"action":{"kind":"color","target_ids":["head"],"color":"sky","code":"ignored"}}', scene), { action: { kind: "color", target_ids: ["head"], color: "sky" } });
});

const rover = {
  objects: [{ id: "deck", name: "Deck", role: "deck" }, { id: "front-left", name: "Front Left Wheel", role: "wheel" }, { id: "front-right", name: "Front Right Wheel", role: "wheel" }], selected_ids: ["deck"],
  engineering: { project: "rolling-rover", configurable: true, parameters: { wheel_diameter_mm: 32, wheelbase_mm: 80, track_width_mm: 64 }, metrics: { side_clearance_mm: 4, ground_clearance_mm: 23 } },
};
test("engineering requests use coherent design parameters and exact measured readouts", () => {
  assert.deepEqual(parseCommand("Build a rover.", rover).action, { kind: "start_rover" });
  assert.deepEqual(parseCommand("Set the track width to 54 mm.", rover).action, { kind: "configure_rover", track_width_mm: 54 });
  assert.deepEqual(parseCommand("set wheel diameter to 40 millimeters", rover).action, { kind: "configure_rover", wheel_diameter_mm: 40 });
  assert.equal(parseCommand("what is the side clearance", rover).message, "The side clearance is 4 millimeters.");
  assert.equal(parseCommand("what is the wheelbase", rover).message, "The wheelbase is 80 millimeters.");
  assert.equal(parseCommand("dont set the track width to 54", rover).action, undefined);
  assert.equal(parseCommand("how do I set wheelbase to 90", rover), null);
  assert.equal(parseCommand("make the wheels bigger", rover).action.target_ids.length, 2);
  assert.equal(parseCommand("make the bike bigger", rover).action, undefined);
});
test("engineering configuration rejects invalid or stale designs", () => {
  assert.deepEqual(validateAction({ kind: "configure_rover", track_width_mm: 54 }, rover), { kind: "configure_rover", track_width_mm: 54 });
  for (const action of [
    { kind: "configure_rover" }, { kind: "configure_rover", wheel_diameter_mm: "40" },
    { kind: "configure_rover", wheelbase_mm: Infinity }, { kind: "configure_rover", track_width_mm: 53 },
    { kind: "configure_rover", track_width_mm: 64, code: "anything" },
  ]) assert.throws(() => validateAction(action, rover));
  assert.throws(() => validateAction({ kind: "configure_rover", wheel_diameter_mm: 40 }, scene));
  assert.throws(() => validateAction({ kind: "configure_rover", wheel_diameter_mm: 40 }, { ...rover, engineering: { ...rover.engineering, configurable: false } }));
});

test("engineering part names distinguish an axle from its mount", () => {
  const assembly = { ...rover, objects: [
    { id: "axle", name: "Front Axle", role: "rover_axle_front" },
    { id: "mount", name: "Front Axle Mount", role: "rover_mount_front" },
    { id: "fl", name: "Front Left Wheel", role: "rover_wheel_fl" },
    { id: "fr", name: "Front Right Wheel", role: "rover_wheel_fr" },
  ] };
  assert.deepEqual(parseCommand("move the front axle mount up", assembly).action.target_ids, ["mount"]);
  assert.deepEqual(parseCommand("paint the wheels blue", assembly).action.target_ids, ["fl", "fr"]);
  assert.equal(parseCommand("make the wheel bigger", assembly).action, undefined);
});
