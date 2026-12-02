"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");

const source = readFileSync(join(__dirname, "../renderer/rivet-guide.js"), "utf8");
const modulePromise = import(`data:text/javascript;base64,${Buffer.from(source).toString("base64")}`);

function snapshot(revision, objects = []) {
  return { revision, objects, selected_ids: [] };
}

test("celebration requires a successful scene revision and a scene action", async () => {
  const { isMutationResult: changed } = await modulePromise;
  const before = snapshot(3, [{ id: "wheel", dimensions: [32, 32, 5] }]);
  const after = snapshot(4, [{ id: "wheel", dimensions: [40, 40, 5] }]);
  assert.equal(changed({ ok: true, snapshot: after }, before, "configure_rover"), true);
  assert.equal(changed({ ok: false, snapshot: after }, before, "configure_rover"), false);
  assert.equal(changed({ ok: true, snapshot: before }, before, "configure_rover"), false);
  assert.equal(changed({ ok: true, snapshot: after }, before, "select"), false);
  assert.equal(changed({ ok: true, snapshot: after }, before, "save"), false);
});

test("voice and typed results only celebrate changed scene contents", async () => {
  const { isMutationResult: changed } = await modulePromise;
  const before = snapshot(3, [{ id: "wheel", selected: false, color: "cream" }]);
  assert.equal(changed({ ok: true, snapshot: snapshot(4, [{ id: "wheel", selected: true, color: "cream" }]) }, before), false);
  assert.equal(changed({ ok: true, snapshot: snapshot(4, [{ id: "wheel", selected: false, color: "coral" }]) }, before), true);
  assert.equal(changed({ ok: true, message: "The wheel is 32 millimeters.", snapshot: before }, before), false);
});

test("Rivet keeps feedback visible and respects reduced motion", async () => {
  const { RivetGuide: Guide } = await modulePromise;
  const events = [];
  class FakeAnimator {
    preload() { events.push("preload"); return Promise.resolve(); }
    playOnce(name) { events.push(`once:${name}`); }
    loop(name) { events.push(`loop:${name}`); }
    playRandomSuccess() { events.push("success"); }
    stop() { events.push("stop"); }
  }
  const image = { src: "", hidden: false };
  const message = { textContent: "" };
  const dock = { dataset: {} };
  const mediaQuery = { matches: false, addEventListener() {}, removeEventListener() {} };
  const guide = new Guide({ image, message, dock, Animator: FakeAnimator, mediaQuery });
  await guide.start();
  assert.equal(message.textContent, "Welcome to Wonderworks. I’m Rivet. Let’s make something that works.");
  assert.ok(events.includes("once:wave"));
  guide.listening();
  assert.equal(dock.dataset.state, "listening");
  guide.thinking();
  assert.equal(dock.dataset.state, "thinking");
  guide.feedback("Updated the design.", { celebrate: true });
  assert.equal(message.textContent, "Updated the design.");
  assert.equal(events.filter((event) => event === "success").length, 1);
  mediaQuery.matches = true;
  guide.syncMotion();
  guide.feedback("Try again.", { error: true, celebrate: true });
  assert.equal(dock.dataset.state, "error");
  assert.equal(events.filter((event) => event === "success").length, 1);
  assert.equal(image.src, "./assets/rivet/idle/frame_0000.png");
  guide.dispose();
});
