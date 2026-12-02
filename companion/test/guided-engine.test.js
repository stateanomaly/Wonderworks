const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");

async function loadGuidedEngineModule() {
  const sourcePath = path.join(__dirname, "..", "renderer", "guided-engine.js");
  const source = fs.readFileSync(sourcePath, "utf8");
  const moduleUrl = `data:text/javascript;base64,${Buffer.from(source).toString("base64")}`;
  return import(moduleUrl);
}

test("guided engine starts after the mascot entrance releases its speech hold", async () => {
  const { startEngineAfterEntrance } = await loadGuidedEngineModule();
  const entranceRect = { left: 20, top: 30, width: 120, height: 120 };
  const calls = [];
  let entranceCallbacks = null;

  const engine = {
    start() {
      calls.push("engine.start");
    },
  };
  const mascot = {
    startEntrance(rect, callbacks) {
      assert.equal(rect, entranceRect);
      entranceCallbacks = callbacks;
      return true;
    },
    finishEntranceToGuide() {
      calls.push("mascot.finishEntranceToGuide");
      entranceCallbacks.onComplete();
    },
  };

  startEngineAfterEntrance({ engine, mascot, entranceRect });

  assert.deepEqual(calls, []);
  entranceCallbacks.onSpeechStart();
  assert.deepEqual(calls, ["mascot.finishEntranceToGuide", "engine.start"]);
});

test("guided engine starts immediately when no mascot entrance can run", async () => {
  const { startEngineAfterEntrance } = await loadGuidedEngineModule();
  let startCount = 0;

  startEngineAfterEntrance({
    engine: {
      start() {
        startCount += 1;
      },
    },
    mascot: {
      startEntrance() {
        return false;
      },
      finishEntranceToGuide() {
        assert.fail("there is no entrance hold to release");
      },
    },
    entranceRect: null,
  });

  assert.equal(startCount, 1);
});

test("guided entrance waits for the welcome audio before starting content", async () => {
  const { startEngineAfterEntrance } = await loadGuidedEngineModule();
  const calls = [];
  const listeners = new Map();
  let entranceCallbacks = null;

  const welcome = {
    ended: false,
    addEventListener(type, callback) {
      listeners.set(type, callback);
    },
    removeEventListener(type, callback) {
      if (listeners.get(type) === callback) {
        listeners.delete(type);
      }
    },
  };
  const mascot = {
    startEntrance(_rect, callbacks) {
      entranceCallbacks = callbacks;
      return true;
    },
    finishEntranceToGuide() {
      calls.push("mascot.finishEntranceToGuide");
      entranceCallbacks.onComplete();
      return true;
    },
  };

  startEngineAfterEntrance({
    engine: { start: () => calls.push("engine.start") },
    mascot,
    entranceRect: {},
    playWelcome: () => {
      calls.push("welcome.play");
      return welcome;
    },
    scheduleTimeout: () => 42,
    cancelTimeout: (timerId) => calls.push(`timer.clear:${timerId}`),
  });

  entranceCallbacks.onSpeechStart();
  assert.deepEqual(calls, ["welcome.play"]);
  listeners.get("ended")();
  assert.deepEqual(calls, [
    "welcome.play",
    "timer.clear:42",
    "mascot.finishEntranceToGuide",
    "engine.start",
  ]);
});

test("guided entrance times out failed welcome audio instead of blocking content", async () => {
  const { startEngineAfterEntrance } = await loadGuidedEngineModule();
  const calls = [];
  let entranceCallbacks = null;
  let timeoutCallback = null;
  const welcome = {
    ended: false,
    addEventListener() {},
    removeEventListener() {},
  };

  startEngineAfterEntrance({
    engine: { start: () => calls.push("engine.start") },
    mascot: {
      startEntrance(_rect, callbacks) {
        entranceCallbacks = callbacks;
        return true;
      },
      finishEntranceToGuide() {
        calls.push("mascot.finishEntranceToGuide");
        entranceCallbacks.onComplete();
        return true;
      },
    },
    entranceRect: {},
    playWelcome: () => welcome,
    stopWelcome: () => calls.push("welcome.stop"),
    scheduleTimeout: (callback) => {
      timeoutCallback = callback;
      return 7;
    },
    cancelTimeout: () => {},
  });

  entranceCallbacks.onSpeechStart();
  timeoutCallback();
  assert.deepEqual(calls, [
    "welcome.stop",
    "mascot.finishEntranceToGuide",
    "engine.start",
  ]);
});

test("guided engine starts at the first unfinished step after welcome", async () => {
  const { GuidedEngine } = await loadGuidedEngineModule();
  const calls = [];
  const engine = new GuidedEngine(
    {
      steps: ["s0", "s1", "s2", "s3"].map((id) => ({ id })),
    },
    {
      onStep: ({ step }) => calls.push(`step:${step.id}`),
      onCorrect: ({ step }) => calls.push(`correct:${step.id}`),
    }
  );

  assert.equal(engine.onStepVerified("s0"), true);
  assert.equal(engine.onStepVerified("s1"), true);
  assert.equal(engine.onStepVerified("s2"), true);
  engine.start();

  assert.equal(engine.currentStep().id, "s3");
  assert.deepEqual(calls, ["step:s3"]);
});

test("step confirmations are retained before the renderer creates its engine", async () => {
  const { StepVerificationBuffer } = await loadGuidedEngineModule();
  const calls = [];
  const buffer = new StepVerificationBuffer();

  assert.equal(buffer.verify("s0"), true);
  assert.equal(buffer.verify("s1"), true);
  assert.deepEqual(calls, []);

  buffer.attach({
    onStepVerified(stepId) {
      calls.push(stepId);
      return true;
    },
  });
  assert.deepEqual(calls, ["s0", "s1"]);

  assert.equal(buffer.verify("s2"), true);
  assert.deepEqual(calls, ["s0", "s1", "s2"]);
});
