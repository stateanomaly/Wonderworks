"use strict";

const { EventEmitter } = require("node:events");
const { randomUUID } = require("node:crypto");
const { parseCommand, validateAction } = require("./studio-commands");

const RESIZE_MESSAGES = ["A little smaller!", "Kept the same size.", "A little bigger!"];
const PRINT_MESSAGES = [
  "A shape needs a little fixing before printing. Ask a grown-up to help.",
  "The shapes passed the mesh check. A grown-up should check them for printing.",
];
const ACTION_MESSAGES = {
  start_creature: "Here’s your creature! Click a part to change it.",
  start_rover: "Here’s your rover design. Will the wheels clear the deck? Check the measurements.",
  configure_rover: "Updated the design. Look at the measurements and clearances. What changed?",
  select: "Picked! What would you like to change?",
  move: "Moved it!", rotate: "Turned it!", duplicate: "Made a copy!",
  remove: "Removed it. Undo will bring it back.", color: "There’s your new color!",
  add_shape: "Added a shape. You can move it in Blender.",
  undo: "Took that change back.", redo: "Put that change back.",
  save: "Saved your design! Open Creations to find it.",
  export_stl: "Your model is exported! A grown-up can help you print it.",
};
const WORKSHOP_NARRATION_LINES = Object.freeze([...Object.values(ACTION_MESSAGES), ...RESIZE_MESSAGES, ...PRINT_MESSAGES]);

function childFeedback(action, result) {
  if (!result.ok) {
    const message = String(result.message || "");
    const errors = [
      [/already exists/, "Your project is already here. Pick a part or change its measurements."],
      [/dimensions|location exceeds/, "That change is too big or too tiny. Try a smaller change."],
      [/Edit Mode/, "Switch Blender back to Object Mode, then try again."],
      [/Scene changed/, "Your design changed while I was thinking. Pick the part and try again."],
      [/Nothing to undo/, "There isn’t an app change to take back yet."],
      [/Nothing to redo/, "There isn’t a change to put back yet."],
      [/maximum object|mesh exceeds|size limit/, "That’s a lot of shapes! Try a smaller change."],
      [/No meshes|No creature|No project/, "Build a project first, then try again."],
      [/unsupported|parent|modifier|material/, "That part uses an advanced Blender tool. A grown-up can help with it."],
      [/STL|join parts/, "I could not prepare that model for printing. Ask a grown-up to check the shapes."],
    ];
    const friendly = errors.find(([pattern]) => pattern.test(message))?.[1];
    return friendly ? { ...result, message: friendly } : result;
  }
  let message = ACTION_MESSAGES[action.kind];
  if (action.kind === "resize") message = RESIZE_MESSAGES[action.factor > 1 ? 2 : action.factor < 1 ? 0 : 1];
  if (action.kind === "check_print") message = PRINT_MESSAGES[result.data?.ready ? 1 : 0];
  return { ...result, message: message || result.message };
}

class StudioController extends EventEmitter {
  constructor({ tcp, provider, exportDir, activity = null, requestTimeout = 30000 }) {
    super();
    this.tcp = tcp; this.provider = provider; this.exportDir = exportDir;
    this.requestTimeout = requestTimeout;
    this.activity = activity;
    this.pending = new Map(); this.snapshot = null; this.connected = false;
    this.busy = false; this.abort = null; this.phase = "";
    this.capabilities = { voice: { ready: false, provider: "liquid", detail: "Starting local speech…" }, model: { ready: false, detail: "Starting local commands…" } };
    this.onMessage = (message) => this.handleMessage(message);
    this.onDisconnect = () => {
      this.connected = false;
      this.abort?.abort();
      for (const { reject, timer } of this.pending.values()) { clearTimeout(timer); reject(new Error("Blender disconnected. That change was not retried.")); }
      this.pending.clear(); this.publish();
    };
    tcp.on("message", this.onMessage); tcp.on("disconnect", this.onDisconnect);
  }

  state() { return { snapshot: this.snapshot, connected: this.connected, busy: this.busy, activity: this.activity, ...this.capabilities }; }
  publish() { this.emit("state", this.state()); }

  handleMessage(message) {
    if (message.type === "hello" && message.role === "addon") {
      this.connected = true; this.tcp.requestSnapshot(); this.publish();
    }
    if (message.type === "state_snapshot" && message.studio) { this.snapshot = message.studio; this.publish(); }
    if (message.type === "studio_result") {
      const request = this.pending.get(message.request_id);
      if (!request) return;
      clearTimeout(request.timer); this.pending.delete(message.request_id);
      if (message.snapshot) this.snapshot = message.snapshot;
      this.publish(); request.resolve(childFeedback(request.action, message));
    }
  }

  async health() {
    this.capabilities = await this.provider.health(); this.publish(); return this.state();
  }

  ensureFresh(revision) {
    if (!this.connected || !this.snapshot) throw new Error("Waiting for Blender. You can keep your design open.");
    if (!Number.isInteger(revision) || revision !== this.snapshot.revision) throw new Error("Your selection or design changed. Click the part you mean and try again.");
  }

  request(action, revision) {
    this.ensureFresh(revision);
    const request_id = randomUUID();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(request_id);
        // Never replay a timed-out mutation: Blender may already have completed it.
        this.tcp.requestSnapshot();
        reject(new Error("Blender took too long to answer. Check your creature before trying again."));
      }, this.requestTimeout);
      timer.unref?.();
      this.pending.set(request_id, { resolve, reject, timer, action });
      this.phase = "blender";
      if (!this.tcp.send("studio_request", { request_id, action, expected_revision: revision, ...(["save", "export_stl"].includes(action.kind) ? { export_dir: this.exportDir } : {}) })) {
        clearTimeout(timer); this.pending.delete(request_id); reject(new Error("Waiting for Blender to reconnect."));
      }
    });
  }

  async run(callback) {
    if (this.busy) return { ok: false, message: "Let me finish this change first." };
    this.busy = true; this.abort = new AbortController(); this.publish();
    try { return await callback(this.abort.signal); }
    catch (error) {
      return { ok: false, message: error.name === "AbortError" ? "Stopped. Your design is still here." : error.message || "That change did not work. Try again." };
    } finally { this.busy = false; this.abort = null; this.phase = ""; this.publish(); }
  }

  action(value) {
    return this.run(async () => {
      const { revision, ...proposal } = value || {};
      this.ensureFresh(revision);
      return this.request(validateAction(proposal, this.snapshot), revision);
    });
  }

  async interpret(text, snapshot, signal) {
    const known = parseCommand(text, snapshot);
    if (known) return known;
    if (!this.capabilities.model.ready) return { message: "Try one small change, like ‘make this bigger’ or ‘paint this blue’." };
    try { return await this.provider.understand(text, snapshot, signal); }
    catch (error) {
      if (signal.aborted) throw error;
      return { message: "I did not understand that change. Try pointing and using a few words." };
    }
  }

  async applyText(text, revision, signal) {
    if (typeof text !== "string" || !text.trim() || text.length > 1000) throw new Error("Try a short sentence about your design.");
    this.ensureFresh(revision);
    // Freeze the scene used to interpret a request; re-check it after model latency.
    const snapshot = structuredClone(this.snapshot);
    this.phase = "understanding";
    const parsed = await this.interpret(text.trim(), snapshot, signal);
    signal.throwIfAborted();
    this.ensureFresh(revision);
    if (parsed.message) return { ok: true, message: parsed.message, text, snapshot: this.snapshot };
    const action = validateAction(parsed.action, snapshot);
    return { ...await this.request(action, revision), text };
  }

  command(value) { return this.run((signal) => this.applyText(value?.text, value?.revision, signal)); }

  voice(value) {
    return this.run(async (signal) => {
      this.ensureFresh(value?.revision);
      if (!this.capabilities.voice.ready) throw new Error("Local speech is still starting. You can type or use the buttons.");
      this.phase = "listening";
      const text = await this.provider.transcribe(value.audio, signal);
      signal.throwIfAborted();
      if (!text) throw new Error("I did not hear any words. Try again a little closer to the microphone.");
      return this.applyText(text, value.revision, signal);
    });
  }

  cancel() {
    if (this.phase === "blender") return { ok: true, message: "Waiting for Blender to finish this one change." };
    this.abort?.abort();
    return { ok: true, message: "Stopped. Your design is still here." };
  }

  stop() {
    this.onDisconnect(); this.tcp.off("message", this.onMessage); this.tcp.off("disconnect", this.onDisconnect);
  }
}

module.exports = { StudioController, WORKSHOP_NARRATION_LINES };
