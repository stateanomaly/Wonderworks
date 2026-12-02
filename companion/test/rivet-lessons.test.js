"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const path = require("node:path");
const { RivetLessons } = require("../main/rivet-lessons");

function fixture() {
  const tcp = new EventEmitter();
  const sent = [];
  tcp.send = (type, payload) => { sent.push({ type, ...payload }); return true; };
  tcp.setQuestLoad = (value) => { tcp.questLoad = value; };
  tcp.setCurrentStepId = (value) => { tcp.stepId = value; };
  tcp.beginStep = (value) => { tcp.stepId = value; sent.push({ type: "step_begin", step_id: value }); };
  tcp.requestSnapshot = () => sent.push({ type: "snapshot_request" });
  const ipcMain = new EventEmitter();
  ipcMain.handle = () => {}; ipcMain.removeHandler = () => {};
  class Window {
    constructor() { this.dead = false; this.webContents = new EventEmitter(); this.webContents.send = () => {}; this.webContents.setWindowOpenHandler = () => {}; }
    isDestroyed() { return this.dead; }
    destroy() { this.dead = true; }
    hide() {} setIgnoreMouseEvents() {} setAlwaysOnTop() {}
    async loadURL() {}
  }
  const lessons = new RivetLessons({ tcp, contentRoot: path.resolve(__dirname, "../.."), BrowserWindow: Window, ipcMain,
    screen: { getPrimaryDisplay: () => ({ bounds: { height: 1000 } }) } });
  const answer = (message, ok = true) => tcp.emit("message", { type: "lesson_scene_result", request_id: message.request_id, ok });
  const nextRequest = async (type) => {
    for (let count = 0; count < 50; count++) {
      const message = sent.find((entry) => entry.type === type);
      if (message) return message;
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    throw new Error(`Missing ${type}`);
  };
  return { lessons, tcp, ipcMain, sent, answer, nextRequest };
}

test("lesson scene is confirmed before checks start; stale verifications cannot skip steps", async () => {
  const f = fixture();
  try {
    const opening = f.lessons.start("low-poly-car");
    const begin = await f.nextRequest("lesson_scene_begin");
    assert.ok(f.lessons.state(), "workshop stays blocked while scene transition is pending");
    assert.equal(f.tcp.questLoad, undefined);
    f.answer(begin); await opening;
    assert.equal(f.tcp.questLoad.quest_id, "low-poly-car");
    f.tcp.emit("message", { type: "step_verified", step_id: "s2" });
    assert.equal(f.lessons.index, 0);
    f.tcp.emit("message", { type: "step_verified", step_id: "s0" });
    assert.equal(f.lessons.index, 1);
    assert.equal(f.tcp.stepId, "s1");
    f.tcp.emit("message", { type: "step_verified", step_id: "s0" });
    assert.equal(f.lessons.index, 1);
    const stopping = f.lessons.stop();
    assert.equal(f.tcp.questLoad, null);
    assert.ok(f.lessons.state(), "cannot edit the lesson scene while restoration is pending");
    f.answer(await f.nextRequest("lesson_scene_end")); await stopping;
    assert.equal(f.lessons.state(), null);
    assert.equal(f.lessons.overlay, null);
  } finally { f.lessons.dispose(); }
});

test("disconnect while returning keeps workshop edits blocked until scene restoration succeeds", async () => {
  const f = fixture();
  try {
    const opening = f.lessons.start("snowman");
    f.answer(await f.nextRequest("lesson_scene_begin")); await opening;
    const stopping = f.lessons.stop();
    f.tcp.emit("disconnect");
    await assert.rejects(stopping, /disconnected/);
    assert.ok(f.lessons.state());
    const retry = f.lessons.stop();
    f.answer(f.sent.filter((entry) => entry.type === "lesson_scene_end").at(-1));
    await retry;
    assert.equal(f.lessons.state(), null);
  } finally { f.lessons.dispose(); }
});

test("Snowman displays the rename instruction and only replays the current step", async () => {
  const f = fixture();
  try {
    const opening = f.lessons.start("snowman");
    f.answer(await f.nextRequest("lesson_scene_begin")); await opening;
    const sender = f.lessons.overlay.webContents;
    const event = { sender, senderFrame: { url: f.lessons.page } };
    const sent = [];
    sender.send = (channel, message) => sent.push({ channel, message });

    for (const stepId of ["s0", "s1", "s2"]) {
      f.tcp.emit("message", { type: "step_verified", step_id: stepId });
    }
    assert.equal(f.lessons.state().index, 3);
    assert.match(f.lessons.state().step.instruction, /Outliner at the top right.*Type Belly and press Enter/);
    assert.equal(f.lessons.replayStep("s3"), false);
    f.ipcMain.emit("guided:step-shown", event, "s3");
    assert.equal(f.lessons.replayStep("s3"), true);
    assert.deepEqual(sent.at(-1), { channel: "guided:event", message: { type: "replay_narration", step_id: "s3" } });

    f.tcp.emit("message", { type: "step_verified", step_id: "s3" });
    assert.match(f.lessons.state().step.instruction, /Shift\+D, then Esc/);
    assert.equal(f.lessons.replayStep("s3"), false);
  } finally { f.lessons.dispose(); }
});

test("lesson selection is allowlisted before file reads and scene requests", async () => {
  const f = fixture();
  try {
    await assert.rejects(f.lessons.start("../../config"), /available lessons/);
    assert.equal(f.sent.length, 0);
    assert.equal(f.lessons.trusted({ sender: {} }), null);
  } finally { f.lessons.dispose(); }
});
