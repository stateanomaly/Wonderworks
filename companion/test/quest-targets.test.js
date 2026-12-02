const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");

const REFERENCE_VIEWPORT = Object.freeze({ width: 1506, height: 768 });
const EXPECTED_CENTERS = Object.freeze({
  s0: Object.freeze({ x: 619, y: 367.5 }),
  s3: Object.freeze({ x: 1319, y: 138.5 }),
  s7: Object.freeze({ x: 1319, y: 121.5 }),
});

function loadSnowmanQuest() {
  const questPath = path.join(__dirname, "..", "..", "quests", "snowman", "quest.json");
  return JSON.parse(fs.readFileSync(questPath, "utf8"));
}

test("snowman target rings are centered on their Blender controls", () => {
  const quest = loadSnowmanQuest();
  const steps = new Map(quest.steps.map((step) => [step.id, step]));

  for (const [stepId, expected] of Object.entries(EXPECTED_CENTERS)) {
    const target = steps.get(stepId)?.target;
    assert.equal(target?.kind, "window_norm", `${stepId} must use a window target`);

    const actual = {
      x: target.x * REFERENCE_VIEWPORT.width,
      y: target.y * REFERENCE_VIEWPORT.height,
    };
    assert.ok(Math.abs(actual.x - expected.x) <= 1, `${stepId} ring x=${actual.x}`);
    assert.ok(Math.abs(actual.y - expected.y) <= 1, `${stepId} ring y=${actual.y}`);
  }
});
