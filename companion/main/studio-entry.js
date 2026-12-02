"use strict";
const { app, BrowserWindow, ipcMain, session, dialog, shell, screen, safeStorage } = require("electron");
const { spawn } = require("node:child_process");
const path = require("node:path");
const fs = require("node:fs/promises");
const { mkdtempSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { randomBytes } = require("node:crypto");
const { pathToFileURL } = require("node:url");
const { loadConfig } = require("./config");
const { GuidedTcpClient } = require("./tcp-client");
const { resolveBootstrapPath } = require("./blender-launch");
const { LocalStudioProvider } = require("./studio-local");
const { StudioController } = require("./studio-controller");
const { StudioNarration } = require("./studio-narration");
const { StudioRuntime } = require("./studio-runtime");
const { RivetLessons, LESSONS } = require("./rivet-lessons");
const { RivetFlight } = require("./rivet-flight");
const { screenRect, blenderWaypoint } = require("./studio-flight-guide");
const { ID: CAR_DEMO, CAR_WELCOME } = require("./car-demo");
const { createStudioChatGPT } = require("./studio-chatgpt");
const { createStudioConcepts } = require("./studio-concepts");

app.setName("Wonderworks");
app.commandLine.appendSwitch("autoplay-policy", "no-user-gesture-required");
const narrationApiKey = process.env.ELEVENLABS_API_KEY;
delete process.env.ELEVENLABS_API_KEY;
const SMOKE = process.argv.includes("--smoke");
const NO_SERVICES = process.argv.includes("--no-services");
const NO_BLENDER = process.argv.includes("--no-blender");
const VERIFY = process.argv.includes("--verify-studio");
const VERIFY_LESSONS = process.argv.includes("--verify-lessons");
const VERIFY_CAR_DEMO = process.argv.includes("--verify-car-demo");
const SOAK_CAR_DEMO = process.argv.includes("--soak-car-demo");
const TEST_CAR_DEMO = VERIFY_CAR_DEMO || SOAK_CAR_DEMO;
const OPEN_CAR_DEMO = TEST_CAR_DEMO || process.argv.includes("--car-demo") || (process.platform === "win32" && app.isPackaged);
if (TEST_CAR_DEMO) app.setPath("userData", mkdtempSync(path.join(tmpdir(), "wonderworks-car-test-")));
const root = path.resolve(__dirname, "..", "..");
const port = Number(process.env.MSMD_STUDIO_PORT || 41800);
const token = process.env.MSMD_VOICE_TOKEN || randomBytes(32).toString("hex");
let window, tcp, controller, runtime, blender, healthTimer, lessons, chatgpt, concepts, narration, flight;
const realtimeRequests = new Set();
const studioPage = pathToFileURL(path.join(__dirname, "..", "renderer", "studio.html")).href;

function trusted(event) {
  return window && !window.isDestroyed() && event.sender === window.webContents && event.senderFrame?.url === studioPage;
}
function handle(name, callback) {
  ipcMain.handle(`studio:${name}`, (event, value) => {
    if (!trusted(event)) throw new Error("This window cannot control Wonderworks.");
    return callback(value);
  });
}
function shutdown() {
  clearInterval(healthTimer); healthTimer = null;
  narration?.cancel();
  flight?.dispose();
  for (const request of realtimeRequests) request.abort();
  realtimeRequests.clear();
  concepts?.dispose(); concepts = null;
  chatgpt?.dispose(); chatgpt = null;
  lessons?.dispose(); lessons = null;
  controller?.stop(); controller = null;
  tcp?.stop(); tcp = null;
  runtime?.stop(); runtime = null;
  // Verification owns a disposable Blender process; normal use keeps creations open.
  if ((VERIFY || VERIFY_LESSONS || TEST_CAR_DEMO) && blender && blender.exitCode === null) blender.kill("SIGTERM");
}
async function waitForAddon(ms = 1800) {
  if (controller.connected) return true;
  return new Promise((resolve) => {
    const finish = (ok) => { clearTimeout(timer); controller.off("state", listener); resolve(ok); };
    const listener = (state) => { if (state.connected) finish(true); };
    const timer = setTimeout(() => finish(false), ms);
    controller.on("state", listener);
  });
}

async function main() {
  const config = loadConfig({ appRoot: path.join(root, "companion"), isPackaged: app.isPackaged, resourcesPath: process.resourcesPath, userDataPath: app.getPath("userData") });
  const exportDir = app.isPackaged ? path.join(app.getPath("userData"), "creations") : path.join(root, "output", "engineering-lab");
  await fs.mkdir(exportDir, { recursive: true });
  const provider = new LocalStudioProvider({ token });
  tcp = new GuidedTcpClient({ port, reconnectMs: 700 });
  const contentRoot = app.isPackaged ? process.resourcesPath : root;
  const activity = JSON.parse(await fs.readFile(path.join(contentRoot, "quests", "originals", "rolling-rover", "lesson.json"), "utf8"));
  controller = new StudioController({ tcp, provider, exportDir, activity });
  narration = new StudioNarration({
    apiKey: TEST_CAR_DEMO || SMOKE ? "" : narrationApiKey || config.elevenLabsApiKey,
    voiceId: config.elevenLabsVoiceId,
    userDataPath: app.getPath("userData"),
    carNarrationDir: path.join(contentRoot, "quests", "car-demo", "narration"),
  });
  chatgpt = createStudioChatGPT({ userDataPath: app.getPath("userData"), safeStorage,
    openBrowser: async (url) => {
      const target = new URL(url);
      if (target.origin !== "https://auth.openai.com" || target.username || target.password) throw new Error("Unexpected sign-in destination.");
      await shell.openExternal(target.href);
    },
  });
  concepts = createStudioConcepts({ chatgpt, studio: controller });
  const state = () => ({ ...controller.state(), lesson: lessons?.state() || null, chatgpt: chatgpt?.state(), concepts: concepts?.state(), openCarDemo: OPEN_CAR_DEMO, carWelcome: CAR_WELCOME });
  let reportedConnection = false, reportedLocalReady = false;
  const publish = () => {
    if (!controller) return;
    if (window && !window.isDestroyed()) window.webContents.send("studio:state", state());
    if (controller.connected && !reportedConnection) { reportedConnection = true; console.log("[Wonderworks] Blender connected."); }
    if (controller.capabilities.voice.ready && controller.capabilities.model.ready && !reportedLocalReady) {
      reportedLocalReady = true; console.log("[Wonderworks] Local speech and commands ready.");
    }
  };
  controller.on("state", publish);
  let lastChatGPTAccount = null;
  chatgpt.subscribe((value) => {
    const account = value.session?.status === "connected" ? value.session.profileId || null : null;
    if (lastChatGPTAccount !== account) {
      lastChatGPTAccount = account;
      concepts.reset();
      for (const request of realtimeRequests) request.abort();
    }
    publish();
  });
  concepts.subscribe(publish);
  lessons = new RivetLessons({ tcp, contentRoot, BrowserWindow, ipcMain, screen, onChange: publish });
  tcp.connect();

  const webPreferences = { preload: path.join(__dirname, "studio-preload.js"), contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: !TEST_CAR_DEMO };
  const area = screen.getPrimaryDisplay().workArea;
  window = new BrowserWindow({ title: "Wonderworks", x: area.x + 12, y: area.y + 12, width: 460, height: Math.min(900, area.height - 24), minWidth: 380, minHeight: 600, backgroundColor: "#303030", show: false, webPreferences });
  flight = new RivetFlight({ BrowserWindow, screen, parent: window, onVisibilityChange: (visible) => {
    if (!window.isDestroyed()) window.webContents.send("studio:rivet-flight-visible", visible);
  } });
  tcp.on("disconnect", () => flight.hide());
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  window.webContents.on("will-navigate", (event, url) => { if (url !== studioPage) event.preventDefault(); });
  const allowedMedia = (webContents, permission, details) => webContents === window?.webContents && permission === "media" && (!details.mediaTypes || details.mediaTypes.every((type) => type === "audio"));
  session.defaultSession.setPermissionRequestHandler((webContents, permission, callback, details = {}) => callback(allowedMedia(webContents, permission, details)));
  session.defaultSession.setPermissionCheckHandler((webContents, permission, _origin, details = {}) => allowedMedia(webContents, permission, details));

  const workshop = (callback) => lessons.state()
    ? { ok: false, message: "Click Back to workshop before changing your rover." }
    : callback();
  handle("bootstrap", state);
  handle("action", (value) => workshop(() => controller.action(value)));
  handle("command", (value) => workshop(() => controller.command(value)));
  handle("voice", (value) => workshop(() => controller.voice(value)));
  handle("narrate", (value) => narration.speak(value || {}));
  handle("narrate-cancel", (value) => { if (Number.isSafeInteger(value)) narration.cancel(value); });
  handle("rivet-flight-stop", () => flight.hide());
  handle("rivet-flight", (cue) => {
    const active = lessons.state();
    if (!controller.connected || !cue || SOAK_CAR_DEMO) return false;
    if (cue.kind === "welcome" ? active
      : !active?.car.ready || active.car.needsRefresh || active.car.runId !== cue.runId ||
        active.index !== cue.index || cue.kind !== (active.complete ? "complete" : "build")) return false;
    const content = window.getContentBounds();
    const zoom = window.webContents.getZoomFactor();
    const parent = window.getBounds();
    const display = screen.getDisplayMatching(parent);
    return flight.play(cue.kind, {
      target: screenRect(cue.target, content, zoom),
      origin: screenRect(cue.origin, content, zoom),
      waypoint: cue.kind === "build" ? blenderWaypoint(lessons.bounds, parent, display.workArea) : null,
    });
  });
  handle("cancel", () => controller.cancel());
  handle("transcribe", async (value) => ({ text: await provider.transcribe(value?.audio, AbortSignal.timeout(90000)) }));
  handle("concept-generate", (value) => concepts.generateConcept(value));
  handle("concept-cancel", () => { concepts.cancelGeneration(); return { ok: true }; });
  handle("concept-undo", (value) => concepts.undoConcept(value));
  handle("concept-send", (value) => workshop(() => concepts.sendConcept(value)));
  handle("initialize-design", () => chatgpt.initialize());
  handle("chatgpt-sign-in", (value) => { concepts.reset(); return chatgpt.signIn({ reconsent: value?.reconsent === true }); });
  handle("chatgpt-cancel-sign-in", () => { chatgpt.cancelSignIn(); return { ok: true }; });
  handle("chatgpt-sign-out", () => { concepts.reset(); return chatgpt.signOut(); });
  handle("chatgpt-select-profile", (value) => { concepts.reset(); return chatgpt.selectProfile(value); });
  handle("chatgpt-select-model", (value) => { concepts.cancelGeneration(); return chatgpt.selectModel(value); });
  handle("chatgpt-manage-usage", () => shell.openExternal("https://chatgpt.com/settings/usage"));
  handle("realtime-connect", async (value) => {
    const request = new AbortController(); realtimeRequests.add(request);
    try { return await chatgpt.negotiateRealtime(value, request.signal); }
    finally { realtimeRequests.delete(request); }
  });
  handle("realtime-cancel", () => { for (const request of realtimeRequests) request.abort(); realtimeRequests.clear(); return { ok: true }; });
  handle("open-creations", () => shell.openPath(exportDir));
  handle("car-demo-start", async () => {
    if (controller.busy || lessons.state()) return { ok: false, message: "Finish the current activity before starting the car." };
    if (!controller.connected) return { ok: false, message: "Wait for Blender to connect, then start the car." };
    try { return await lessons.start(CAR_DEMO); }
    catch (error) { return { ok: false, message: error.message }; }
  });
  handle("car-demo-action", async (value) => {
    if (!controller.connected) return { ok: false, message: "Waiting for Blender to reconnect." };
    try { return await lessons.carAction(value); }
    catch (error) { return { ok: false, message: error.message }; }
  });
  handle("replay-lesson-step", (stepId) => controller.connected && lessons.replayStep(stepId));
  handle("open-lessons", async () => {
    if (controller.busy || lessons.transitioning) return { ok: false, message: "Let me finish this change first." };
    if (!controller.connected) return { ok: false, message: "Wait for Blender to connect, then choose a lesson." };
    try {
      if (lessons.state()) return await lessons.stop();
      const { response } = await dialog.showMessageBox(window, { type: "none", title: "Wonderworks lessons",
        message: "What would you like to build?",
        detail: "Each lesson opens its own Blender scene. Your workshop design stays here.\n\nThe original Rolling Rover engineering challenges are in the workshop.",
        buttons: [...LESSONS.map((item) => item.title), "Stay in workshop"], cancelId: LESSONS.length, defaultId: 0,
      });
      if (response >= LESSONS.length) return { ok: true, message: "Ready for your next engineering idea." };
      return await lessons.start(LESSONS[response].id);
    } catch (error) { return { ok: false, message: error.message }; }
  });

  window.webContents.on("render-process-gone", () => app.quit());
  if (!TEST_CAR_DEMO) window.once("ready-to-show", () => window.show());
  await window.loadURL(studioPage);
  if (!SMOKE && !TEST_CAR_DEMO) {
    if (process.argv.includes("--login-chatgpt")) void chatgpt.signIn().catch(() => publish());
    else if (!OPEN_CAR_DEMO) void chatgpt.initialize().catch(() => publish());
  }
  if (!SMOKE && !NO_SERVICES) {
    runtime = new StudioRuntime({ root: app.isPackaged ? process.resourcesPath : root, token });
    runtime.start();
  }
  if (!SMOKE) {
    void controller.health();
    healthTimer = setInterval(() => { void controller.health(); }, 4000);
    healthTimer.unref?.();
  }
  if (!SMOKE && !NO_BLENDER && config.autoLaunchBlender !== false && !(await waitForAddon())) {
    const display = screen.getPrimaryDisplay().bounds;
    const geometry = area.width >= 1200 ? ["--window-border", "--window-geometry", String(area.x + 484), String(display.height - area.y - Math.min(920, area.height)), String(area.width - 496), String(Math.min(920, area.height))] : ["--window-border"];
    const startup = [
      ...(TEST_CAR_DEMO ? ["--factory-startup"] : []),
      // Rivet speaks from Electron, so Blender need not open CoreAudio for this demo.
      ...(OPEN_CAR_DEMO && process.platform === "darwin" ? ["-noaudio"] : []),
      ...geometry,
    ];
    blender = spawn(config.blenderPath, [...startup, "--python-expr", "import bpy; bpy.context.preferences.view.show_splash = False", "--python", resolveBootstrapPath()], {
      env: { ...process.env, MSMD_GUIDED_PORT: String(port) }, stdio: "ignore",
    });
    blender.on("error", (error) => {
      const help = process.platform === "win32" ? "Install Blender in its default location, or set blenderPath to the full blender.exe path in:" : "You can set blenderPath in:";
      dialog.showErrorBox("Blender could not start", `${error.message}\n\n${help}\n${config.configPath}`);
    });
    blender.on("exit", () => { if (controller && window && !window.isDestroyed()) publish(); });
  }
  if (SMOKE) {
    const result = await window.webContents.executeJavaScript("({title:document.title,bridge:typeof window.studio?.bootstrap,controls:document.querySelectorAll('button').length})");
    if (result.bridge !== "function" || result.controls < 10) throw new Error("Engineering Lab renderer did not load.");
    console.log("ENGINEERING LAB SMOKE OK", JSON.stringify(result));
    app.quit();
  }
  if (VERIFY) {
    try {
      await require("../test/studio-live-smoke").verifyStudio({ window, controller, lessons, voiceFile: process.env.MSMD_VERIFY_VOICE_FILE });
      app.quit();
    } catch (error) { console.error("ENGINEERING LAB VERIFICATION FAILED", error); shutdown(); app.exit(1); }
  }
  if (VERIFY_LESSONS) {
    try {
      await require("../test/studio-live-smoke").verifyLessons({ window, controller, lessons });
      app.quit();
    } catch (error) { console.error("RIVET LESSON VERIFICATION FAILED", error); shutdown(); app.exit(1); }
  }
  if (TEST_CAR_DEMO) {
    try {
      const { verifyCarDemo, verifyCarSoak } = require("../test/studio-live-smoke");
      const parameters = { window, controller, lessons, voiceFile: process.env.MSMD_VERIFY_VOICE_FILE };
      if (SOAK_CAR_DEMO) {
        if (!blender) throw new Error("The soak test requires its own Blender process. Choose an unused MSMD_STUDIO_PORT.");
        const soakMs = Number(process.env.MSMD_CAR_SOAK_MS || 300000);
        await verifyCarSoak({ ...parameters, soakMs, blender });
      } else await verifyCarDemo({ ...parameters, flight });
      app.quit();
    } catch (error) { console.error("RIVET CAR DEMO VERIFICATION FAILED", error); shutdown(); app.exit(1); }
  }
}

if (SMOKE || VERIFY || VERIFY_LESSONS || TEST_CAR_DEMO || app.requestSingleInstanceLock()) {
  app.on("second-instance", () => { window?.show(); window?.focus(); });
  app.whenReady().then(main).catch((error) => { console.error(error); shutdown(); app.exit(1); });
  app.on("window-all-closed", () => app.quit());
  app.on("before-quit", shutdown);
} else app.quit();
