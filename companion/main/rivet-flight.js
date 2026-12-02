"use strict";

const path = require("node:path");

const CUES = new Set(["welcome", "build", "complete"]);
const MAX_DURATION_MS = 3400;
const OVERLAY_FILE = path.join(__dirname, "..", "renderer", "studio-flight.html");

function validRect(rect) {
  return rect && [rect.x, rect.y, rect.width, rect.height].every(Number.isFinite) &&
    rect.width > 0 && rect.height > 0;
}

function withinDisplay(rect, workArea) {
  if (!validRect(rect) || !validRect(workArea) || rect.x < workArea.x || rect.y < workArea.y ||
      rect.x + rect.width > workArea.x + workArea.width || rect.y + rect.height > workArea.y + workArea.height) {
    return null;
  }
  const { x, y, width, height } = rect;
  return { x: x - workArea.x, y: y - workArea.y, width, height };
}

class RivetFlight {
  constructor({ BrowserWindow, screen, parent, onVisibilityChange = () => {} }) {
    Object.assign(this, { BrowserWindow, screen, parent, onVisibilityChange });
    this.overlay = null;
    this.ready = null;
    this.timer = null;
    this.sequence = 0;
    this.visible = false;
    this.disposed = false;
    this.stop = () => this.hide();
    this.close = () => this.dispose();
    this.parentEvents = ["hide", "minimize", "blur", "move", "resize"];
    this.displayEvents = ["display-added", "display-removed", "display-metrics-changed"];
    for (const event of this.parentEvents) parent.on(event, this.stop);
    for (const event of this.displayEvents) screen.on(event, this.stop);
    parent.once("closed", this.close);
  }

  eligible() {
    const { parent } = this;
    return !this.disposed && !parent.isDestroyed() && parent.isVisible() && !parent.isMinimized() && parent.isFocused();
  }

  open(workArea) {
    if (this.overlay && !this.overlay.isDestroyed()) return this.ready;
    const overlay = new this.BrowserWindow({
      ...workArea,
      title: "Rivet",
      show: false,
      transparent: true,
      frame: false,
      focusable: false,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      hasShadow: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        backgroundThrottling: false,
        devTools: false,
      },
    });
    this.overlay = overlay;
    overlay.setIgnoreMouseEvents(true);
    overlay.setAlwaysOnTop(true, "floating");
    overlay.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    overlay.webContents.on("will-navigate", (event) => event.preventDefault());
    overlay.webContents.once("render-process-gone", () => {
      if (!overlay.isDestroyed()) overlay.destroy();
    });
    overlay.once("closed", () => {
      if (this.overlay !== overlay) return;
      this.hide();
      this.overlay = null;
      this.ready = null;
    });
    this.ready = overlay.loadFile(OVERLAY_FILE).catch((error) => {
      if (!overlay.isDestroyed()) overlay.destroy();
      throw error;
    });
    return this.ready;
  }

  async play(kind, { target, waypoint, origin } = {}) {
    this.hide();
    if (!CUES.has(kind) || !this.eligible() || !validRect(target)) return false;
    const sequence = this.sequence;
    try {
      const { workArea } = this.screen.getDisplayMatching(this.parent.getBounds());
      const localTarget = withinDisplay(target, workArea);
      if (!localTarget) return false;
      const cue = {
        kind,
        target: localTarget,
        waypoint: withinDisplay(waypoint, workArea),
        origin: withinDisplay(origin, workArea),
      };
      await this.open(workArea);
      if (sequence !== this.sequence || !this.eligible()) return false;
      const overlay = this.overlay;
      overlay.setBounds(workArea);
      const duration = await overlay.webContents.executeJavaScript(
        `window.rivetFlight.start(${JSON.stringify(cue)})`
      );
      if (sequence !== this.sequence || !this.eligible() || !Number.isFinite(duration) ||
          duration <= 0 || duration > MAX_DURATION_MS) return false;
      overlay.showInactive();
      this.setVisible(true);
      this.timer = setTimeout(this.stop, duration + 100);
      this.timer.unref?.();
      return true;
    } catch {
      if (sequence === this.sequence) this.hide();
      return false;
    }
  }

  setVisible(visible) {
    if (this.visible === visible) return;
    this.visible = visible;
    this.onVisibilityChange(visible);
  }

  hide() {
    this.sequence += 1;
    clearTimeout(this.timer);
    this.timer = null;
    const overlay = this.overlay;
    if (overlay && !overlay.isDestroyed() && this.visible) {
      overlay.hide();
      void overlay.webContents.executeJavaScript("window.rivetFlight?.stop()").catch(() => {});
    }
    this.setVisible(false);
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.hide();
    for (const event of this.parentEvents) this.parent.off(event, this.stop);
    for (const event of this.displayEvents) this.screen.off(event, this.stop);
    this.parent.off("closed", this.close);
    if (this.overlay && !this.overlay.isDestroyed()) this.overlay.destroy();
  }
}

module.exports = { RivetFlight };
