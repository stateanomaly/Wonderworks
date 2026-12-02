"use strict";
const fs = require("node:fs/promises");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { pathToFileURL } = require("node:url");
const { addonWindowToElectronBounds, applyOverlayWindowBounds } = require("./blender-window");
const { ID: CAR_DEMO, TITLE: CAR_TITLE, COLORS: CAR_COLORS, STEPS: CAR_STEPS, carProgress, carCommand, carFinishingLine } = require("./car-demo");

const LESSONS = Object.freeze([
  { id: "low-poly-car", title: "Shape a car", detail: "Learn Blender by shaping a car body and adding wheels." },
  { id: "snowman", title: "Build a snowman", detail: "Practice adding, moving, and sizing simple shapes." },
]);

// Checks refer to the tutorial's starter cube; Blender names are globally unique.
function remapCheck(value, names) {
  if (Array.isArray(value)) return value.map((item) => remapCheck(item, names));
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key,
    key === "name" && typeof item === "string" ? names[item] || item : remapCheck(item, names),
  ]));
}

class RivetLessons {
  constructor({ tcp, contentRoot, BrowserWindow, ipcMain, screen, onChange = () => {} }) {
    Object.assign(this, { tcp, contentRoot, BrowserWindow, ipcMain, screen, onChange });
    this.overlay = null; this.quest = null; this.index = 0; this.complete = false;
    this.shownStepId = null;
    this.transitioning = false; this.sceneOpen = false; this.pending = new Map();
    this.car = null;
    this.bounds = null; this.appliedBounds = null;
    this.onMessage = (message) => this.receive(message);
    this.onDisconnect = () => {
      this.bounds = null;
      for (const entry of this.pending.values()) { clearTimeout(entry.timer); entry.reject(new Error("Blender disconnected. Your scenes are still in Blender.")); }
      this.pending.clear();
      this.overlay?.hide();
    };
    tcp.on("message", this.onMessage); tcp.on("disconnect", this.onDisconnect);
    ipcMain.handle("guided:quest-data", (event) => {
      if (!this.trusted(event)) throw new Error("Unknown lesson window.");
      return this.quest;
    });
    this.onReady = (event) => {
      if (!this.trusted(event)) return;
      this.applyBounds();
      this.beginCurrentStep();
    };
    ipcMain.on("guided:ready", this.onReady);
    this.onStepShown = (event, stepId) => {
      const step = this.currentStep();
      if (!step || step.id !== stepId || !this.trusted(event)) return;
      this.shownStepId = stepId;
      this.publish();
    };
    ipcMain.on("guided:step-shown", this.onStepShown);
  }

  trusted(event) {
    return this.overlay && !this.overlay.isDestroyed() && event.sender === this.overlay.webContents && event.senderFrame?.url === this.page;
  }
  state() {
    if (!this.sceneOpen && !this.transitioning) return null;
    if (this.car) {
      const index = this.car.progress?.completed.length || 0;
      const color = CAR_COLORS[this.car.progress?.color]?.label || "";
      const step = CAR_STEPS[index] || null;
      return {
        id: CAR_DEMO, title: CAR_TITLE, index, total: CAR_STEPS.length, complete: index === CAR_STEPS.length,
        busy: this.transitioning,
        car: {
          runId: this.car.runId,
          ready: Boolean(this.car.progress),
          needsRefresh: this.car.needsRefresh,
          color,
          step,
          prompt: step?.prompt || carFinishingLine(color),
        },
      };
    }
    const step = this.currentStep();
    return {
      title: this.quest?.title || "Opening lesson…", index: this.index,
      total: this.quest?.steps.length || 0, complete: this.complete, busy: this.transitioning,
      step: step ? {
        id: step.id,
        instruction: step.instruction,
        hasNarration: Boolean(step.narrationUrl),
        canReplay: this.canReplay(step),
      } : null,
    };
  }
  currentStep() { return this.quest?.steps[this.index]; }
  canReplay(step) {
    return Boolean(step.narrationUrl && step.id === this.shownStepId && !this.transitioning &&
      this.overlay && !this.overlay.isDestroyed());
  }
  replayStep(stepId) {
    const step = this.currentStep();
    if (!step || step.id !== stepId || !this.canReplay(step)) return false;
    this.overlay.webContents.send("guided:event", { type: "replay_narration", step_id: step.id });
    return true;
  }
  publish() { this.onChange(); }
  request(type, payload = {}) {
    const request_id = randomUUID();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(request_id);
        reject(new Error("Blender has not answered. Check the scene before trying again."));
      }, 12000);
      this.pending.set(request_id, { resolve, reject, timer });
      if (!this.tcp.send(type, { ...payload, request_id })) {
        clearTimeout(timer); this.pending.delete(request_id); reject(new Error("Wait for Blender to connect, then choose your lesson."));
      }
    });
  }
  receive(message) {
    if (message.type === "lesson_scene_result") {
      const entry = this.pending.get(message.request_id);
      if (entry) {
        clearTimeout(entry.timer); this.pending.delete(message.request_id);
        message.ok ? entry.resolve(message) : entry.reject(new Error(message.error || message.message || "Could not change scenes."));
      }
    }
    if (message.type === "state_snapshot" && message.window) {
      const bounds = addonWindowToElectronBounds(message.window, this.screen.getPrimaryDisplay().bounds.height);
      if (bounds) { this.bounds = bounds; this.applyBounds(); }
    }
    if (!this.quest || !this.overlay || this.overlay.isDestroyed()) return;
    this.overlay.webContents.send("guided:event", message);
    if (message.type === "step_verified" && message.step_id === this.currentStep()?.id) {
      this.index += 1;
      this.complete = this.index >= this.quest.steps.length;
      this.beginCurrentStep(); this.publish();
    }
  }
  applyBounds() {
    if (!this.overlay || !this.bounds) return;
    this.appliedBounds = applyOverlayWindowBounds({ overlay: this.overlay, bounds: this.bounds, previousBounds: this.appliedBounds });
  }
  beginCurrentStep() {
    const step = this.currentStep();
    if (step) this.tcp.beginStep(step.id);
    else this.tcp.setCurrentStepId("");
  }
  async start(id) {
    if (id !== CAR_DEMO && !LESSONS.some((lesson) => lesson.id === id)) throw new Error("Choose one of the available lessons.");
    if (this.sceneOpen || this.transitioning) throw new Error("Return to the workshop before choosing another lesson.");
    this.transitioning = true;
    if (id === CAR_DEMO) this.car = { runId: randomUUID(), progress: null, needsRefresh: false };
    this.publish();
    try {
      const directory = path.join(this.contentRoot, "quests", id);
      const source = this.car ? null : JSON.parse(await fs.readFile(path.join(directory, "quest.json"), "utf8"));
      // Mark before sending: an uncertain reply must keep workshop mutations blocked.
      this.sceneOpen = true;
      const scene = await this.request("lesson_scene_begin", { lesson_id: id });
      if (this.car) {
        this.car.progress = carProgress(scene.car_demo);
        this.tcp.requestSnapshot();
        return { ok: true };
      }
      const names = scene.object_names || {};
      this.quest = { ...source, replayInStudio: true, steps: source.steps.map((step) => ({ ...step,
        instruction: step.instruction || step.narration_text || step.goal || "",
        check: remapCheck(step.check, names),
        narrationUrl: step.narration ? pathToFileURL(path.join(directory, step.narration)).href : "",
      })) };
      this.index = 0; this.complete = false;
      const wire = { quest_id: source.id, harmless_ops: source.harmless_ops || [], steps: this.quest.steps.map(({ id, check }) => ({ id, check })) };
      this.tcp.setQuestLoad(wire); this.tcp.send("quest_load", wire);
      this.page = pathToFileURL(path.join(__dirname, "..", "renderer", "index.html")).href;
      this.overlay = new this.BrowserWindow({ title: "Wonderworks lesson", transparent: true, frame: false,
        focusable: false, resizable: false, movable: false, hasShadow: false, skipTaskbar: true,
        alwaysOnTop: true, show: false,
        webPreferences: { preload: path.join(__dirname, "..", "preload.js"), contextIsolation: true, nodeIntegration: false, sandbox: true },
      });
      this.overlay.setIgnoreMouseEvents(true, { forward: true });
      this.overlay.setAlwaysOnTop(true, "floating");
      this.overlay.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
      this.overlay.webContents.on("will-navigate", (event, url) => { if (url !== this.page) event.preventDefault(); });
      await this.overlay.loadURL(this.page);
      this.tcp.requestSnapshot();
      return { ok: true, message: "Your lesson has its own Blender scene. Click Back to workshop to return to your rover." };
    } catch (error) {
      if (this.sceneOpen) {
        try { await this.restoreWorkshop(); } catch { /* Keep recovery state when Blender cannot confirm. */ }
      }
      throw error;
    } finally {
      if (!this.sceneOpen) this.car = null;
      this.transitioning = false; this.publish();
    }
  }
  async carAction(value) {
    const car = this.car;
    if (!car || value?.runId !== car.runId || !this.sceneOpen) throw new Error("Open the car lesson first.");
    if (this.transitioning) throw new Error("Wait for Blender to finish this step.");
    const inspecting = value.action === "inspect";
    let payload = { action: "inspect" };
    if (!inspecting) {
      if (!car.progress || car.needsRefresh) throw new Error("Refresh from Blender first so we can see where you left off.");
      const step = CAR_STEPS[car.progress.completed.length];
      if (!step || value.step !== step.id) throw new Error("The lesson moved on. Try the step on the screen.");
      if (typeof value.text === "string") {
        payload = carCommand(value.text, step);
        if (!payload) return { ok: false, hint: true, message: `Try “${step.command}” or use the buttons.` };
      } else if (step.id === "paint" && Object.hasOwn(CAR_COLORS, value.color)) {
        payload = { action: step.id, color: value.color };
      } else if (step.id !== "paint" && value.action === step.id) {
        payload = { action: step.id };
      } else {
        throw new Error("Choose an action for this step.");
      }
    }
    this.transitioning = true; this.publish();
    try {
      const result = await this.request("lesson_car_action", payload);
      car.progress = carProgress(result.car_demo);
      car.needsRefresh = false;
      this.tcp.requestSnapshot();
      if (!inspecting && !car.progress.completed.includes(payload.action)) {
        return { ok: false, message: "Blender couldn’t confirm that step. Check the car and use the current step to continue." };
      }
      return { ok: true };
    } catch (error) {
      car.needsRefresh = true;
      throw error;
    } finally { this.transitioning = false; this.publish(); }
  }
  async stop() {
    if (this.transitioning) throw new Error("Wait for Blender to finish this step.");
    this.transitioning = true; this.publish();
    try { return await this.restoreWorkshop(); }
    finally { this.transitioning = false; this.publish(); }
  }
  async restoreWorkshop() {
    this.tcp.setQuestLoad(null); this.tcp.setCurrentStepId("");
    this.tcp.send("quest_stop");
    if (this.sceneOpen) await this.request("lesson_scene_end");
    this.closeOverlay(); this.sceneOpen = false; this.quest = null; this.complete = false; this.index = 0; this.car = null;
    this.tcp.requestSnapshot();
    return { ok: true, message: "Back in the workshop. Your lesson model remains in its own Blender scene." };
  }
  closeOverlay() {
    this.overlay?.destroy();
    this.overlay = null;
    this.appliedBounds = null;
    this.shownStepId = null;
  }
  dispose() {
    this.tcp.setQuestLoad(null); this.tcp.setCurrentStepId(""); this.tcp.send("quest_stop");
    if (this.sceneOpen) this.tcp.send("lesson_scene_end", { request_id: randomUUID() });
    this.closeOverlay();
    for (const entry of this.pending.values()) { clearTimeout(entry.timer); entry.reject(new Error("Wonderworks closed.")); }
    this.pending.clear();
    this.tcp.off("message", this.onMessage); this.tcp.off("disconnect", this.onDisconnect);
    this.ipcMain.removeHandler("guided:quest-data"); this.ipcMain.off("guided:ready", this.onReady);
    this.ipcMain.off("guided:step-shown", this.onStepShown);
  }
}
module.exports = { RivetLessons, LESSONS, remapCheck };
