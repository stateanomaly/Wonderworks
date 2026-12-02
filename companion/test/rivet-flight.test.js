"use strict";

const { EventEmitter } = require("node:events");
const test = require("node:test");
const assert = require("node:assert/strict");
const { RivetFlight } = require("../main/rivet-flight");

const view = { width: 1440, height: 900 };
const startButton = { x: 70, y: 490, width: 370, height: 44 };
const blender = { x: 710, y: 240, width: 510, height: 460 };
const dock = { x: 20, y: 770, width: 65, height: 65 };
const motion = () => import("../renderer/studio-flight-motion.js");

test("welcome arrives beside Start building from the far side of the display", async () => {
  const { makeFlightPlan, flightPose } = await motion();
  const plan = makeFlightPlan({ kind: "welcome", target: startButton, ...view });
  assert.ok(flightPose(plan, 180).x > 1250);
  const settle = flightPose(plan, 1200);
  assert.equal(settle.clip, "wave");
  assert.ok(settle.x - plan.size / 2 > startButton.x + startButton.width);
  assert.ok(Math.abs(settle.y - (startButton.y + startButton.height / 2)) < 10);
});

test("Rivet calls attention to Blender before stopping beside the next action", async () => {
  const { makeFlightPlan, flightPose } = await motion();
  const plan = makeFlightPlan({ kind: "build", target: startButton, waypoint: blender, origin: dock, ...view });
  const notice = flightPose(plan, 900);
  assert.equal(notice.x, blender.x + blender.width / 2);
  assert.equal(notice.clip, "thumbsup");
  const settle = flightPose(plan, plan.duration - 280);
  assert.ok(settle.x - plan.size / 2 > startButton.x + startButton.width);
  assert.ok(settle.x < blender.x);
  for (let time = 0; time < plan.duration; time += 20) {
    const pose = flightPose(plan, time);
    const radius = plan.size * pose.scale / 2;
    assert.ok(pose.x - radius > 0 && pose.x + radius < view.width);
    assert.ok(pose.y - radius > 0 && pose.y + radius < view.height);
  }
  const compact = makeFlightPlan({ kind: "build", target: startButton, origin: dock, ...view });
  assert.ok(compact.duration < plan.duration);
  assert.equal(makeFlightPlan({ kind: "build", ...view }), null);
});

test("completion celebrates briefly before shrinking and fading back to the dock", async () => {
  const { makeFlightPlan, flightPose } = await motion();
  const plan = makeFlightPlan({ kind: "complete", target: dock, origin: dock, ...view });
  const peak = flightPose(plan, 800);
  const ending = flightPose(plan, plan.duration - 1);
  assert.equal(peak.clip, "dance");
  assert.ok(peak.y < dock.y - 100);
  assert.ok(peak.x > dock.x + 280);
  assert.ok(Math.abs(ending.x - (dock.x + dock.width / 2)) < 1);
  assert.ok(ending.opacity < .01 && ending.scale < .4);
  assert.equal(flightPose(plan, plan.duration), null);
});

function rig() {
  const state = { overlays: [], visibility: [], shown: true, focused: true, minimized: false };
  class Overlay extends EventEmitter {
    constructor(options) {
      super();
      this.options = options;
      this.webContents = Object.assign(new EventEmitter(), {
        setWindowOpenHandler: (callback) => { this.onWindowOpen = callback; },
        executeJavaScript: async (source) => {
          this.script = source;
          return source.includes(".start(") ? state.start() : undefined;
        },
      });
      state.overlays.push(this);
    }
    loadFile(file) { this.file = file; return Promise.resolve(); }
    isDestroyed() { return Boolean(this.closed); }
    setBounds(bounds) { this.bounds = bounds; }
    setIgnoreMouseEvents(passThrough) { this.passThrough = passThrough; }
    setAlwaysOnTop(top, level) { this.top = { top, level }; }
    showInactive() { this.showCalls = (this.showCalls || 0) + 1; }
    hide() { this.hidden = true; }
    destroy() { this.closed = true; this.emit("closed"); }
  }
  const workArea = { x: -1440, y: 25, width: 1440, height: 875 };
  const parentBounds = { x: -1430, y: 30, width: 460, height: 860 };
  const parent = Object.assign(new EventEmitter(), {
    getBounds: () => parentBounds,
    isDestroyed: () => false,
    isFocused: () => state.focused,
    isVisible: () => state.shown,
    isMinimized: () => state.minimized,
  });
  const screen = Object.assign(new EventEmitter(), {
    getDisplayMatching(bounds) { assert.deepEqual(bounds, parentBounds); return { workArea }; },
  });
  state.start = () => 1200;
  const flight = new RivetFlight({ BrowserWindow: Overlay, screen, parent,
    onVisibilityChange: (visible) => state.visibility.push(visible) });
  const toScreen = (rect) => ({ ...rect, x: rect.x + workArea.x, y: rect.y + workArea.y });
  return { flight, state, parent, screen, workArea, toScreen };
}

test("overlay uses a single active display, translates screen DIPs, and leaves input alone", async () => {
  const { flight, state, parent, screen, workArea, toScreen } = rig();
  assert.equal(await flight.play("build", { target: toScreen(startButton), waypoint: toScreen(blender) }), true);
  const [overlay] = state.overlays;
  assert.deepEqual(overlay.bounds, workArea);
  assert.equal(overlay.options.transparent, true);
  assert.equal(overlay.options.focusable, false);
  assert.equal(overlay.options.show, false);
  assert.equal(overlay.options.webPreferences.nodeIntegration, false);
  assert.equal(overlay.options.webPreferences.sandbox, true);
  assert.deepEqual(overlay.onWindowOpen(), { action: "deny" });
  assert.equal(overlay.passThrough, true);
  assert.deepEqual(overlay.top, { top: true, level: "floating" });
  assert.match(overlay.file, /studio-flight\.html$/);
  assert.deepEqual(JSON.parse(overlay.script.slice("window.rivetFlight.start(".length, -1)), {
    kind: "build", target: startButton, waypoint: blender, origin: null,
  });
  parent.emit("minimize");
  assert.deepEqual(state.visibility, [true, false]);
  assert.ok(overlay.hidden);
  flight.dispose();
  assert.equal(overlay.isDestroyed(), true);
  assert.equal(parent.listenerCount("minimize"), 0);
  assert.equal(screen.listenerCount("display-removed"), 0);
});

test("missing targets, reduced motion, and render failures leave Rivet docked", async () => {
  const { flight, state, toScreen } = rig();
  assert.equal(await flight.play("build", { target: startButton }), false);
  assert.equal(await flight.play("unknown", { target: toScreen(startButton) }), false);
  assert.equal(state.overlays.length, 0);
  state.start = () => 0;
  assert.equal(await flight.play("welcome", { target: toScreen(startButton) }), false);
  state.start = () => { throw new Error("renderer unavailable"); };
  assert.equal(await flight.play("build", { target: toScreen(startButton) }), false);
  assert.deepEqual(state.visibility, []);
  assert.equal(state.overlays[0].showCalls, undefined);
  state.minimized = true;
  state.start = () => 1600;
  assert.equal(await flight.play("welcome", { target: toScreen(startButton) }), false);
  state.minimized = false;
  state.focused = false;
  assert.equal(await flight.play("welcome", { target: toScreen(startButton) }), false);
  flight.dispose();
});

test("moving the parent cancels a pending launch and a later cue can recover", async () => {
  const { flight, state, parent, toScreen } = rig();
  let resolveStart;
  let begin;
  const entered = new Promise((resolve) => { begin = resolve; });
  state.start = () => new Promise((resolve) => { resolveStart = resolve; begin(); });
  const pending = flight.play("welcome", { target: toScreen(startButton) });
  await entered;
  parent.emit("move");
  resolveStart(1600);
  assert.equal(await pending, false);
  assert.deepEqual(state.visibility, []);
  state.start = () => 1250;
  assert.equal(await flight.play("build", { target: toScreen(startButton) }), true);
  flight.dispose();
  assert.deepEqual(state.visibility, [true, false]);
});
