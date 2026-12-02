"use strict";
// Explicit developer verification against real Blender, never a normal startup.
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const { once } = require("node:events");
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(read, predicate, label, timeout = 30000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const value = await read();
    if (predicate(value)) return value;
    await delay(150);
  }
  throw new Error(`Timed out: ${label}`);
}
async function verifyStudio({ window, controller, lessons, voiceFile }) {
  const state = () => controller.state();
  const engineering = () => controller.snapshot.engineering;
  await until(state, (s) => s.connected && s.snapshot, "Blender connection");
  assert.equal(controller.snapshot.objects.length, 0, "Use a fresh studio scene for verification");
  const click = (selector) => window.webContents.executeJavaScript(`document.querySelector(${JSON.stringify(selector)}).click()`);
  await click("#tab-workshop");
  const readyUI = () => until(() => window.webContents.executeJavaScript("!document.querySelector('#apply-design').disabled"), Boolean, "engineering controls ready");
  await click("#make-creature");
  await until(state, (s) => !s.busy && s.snapshot.engineering?.configurable, "original rover starter");
  assert.equal(controller.snapshot.objects.length, 9);
  assert.equal(engineering().metrics.side_clearance_mm, 4);
  await readyUI();
  await window.webContents.executeJavaScript("document.querySelector('#track-width').value='54';document.querySelector('#track-width').dispatchEvent(new Event('input',{bubbles:true}))");
  await click("#apply-design");
  try {
    await until(state, (s) => !s.busy && s.snapshot.engineering.metrics.side_clearance_mm === -1, "real parameter form and interference check");
  } catch (error) {
    console.error("PARAMETER FORM DIAGNOSTIC", JSON.stringify({ engineering: engineering(), renderer: await window.webContents.executeJavaScript("({feedback:document.querySelector('#feedback').textContent,fields:[...document.querySelectorAll('#rover-form input')].map(i=>({name:i.name,value:i.value,disabled:i.disabled,valid:i.validity.valid})),applyDisabled:document.querySelector('#apply-design').disabled})") }));
    throw error;
  }
  assert.equal(engineering().checks.find((c) => c.id === "side_clearance").ok, false);
  await until(() => window.webContents.executeJavaScript("!document.querySelector('#undo').disabled"), Boolean, "undo ready");
  await click("#undo");
  await until(state, (s) => !s.busy && s.snapshot.engineering.metrics.side_clearance_mm === 4, "undo restores design and measurements");
  const typed = await controller.command({ text: "set wheel diameter to 40 mm", revision: controller.snapshot.revision });
  assert.equal(typed.ok, true, typed.message);
  assert.equal(engineering().parameters.wheel_diameter_mm, 40);
  assert.equal(engineering().metrics.ground_clearance_mm, 27);
  const readout = await controller.command({ text: "what is the side clearance", revision: controller.snapshot.revision });
  assert.equal(readout.message, "The side clearance is 4 millimeters.");
  const summary = { originalRover: true, parameterForm: true, interferenceDetected: true, undo: true, exactMeasurements: true };
  await until(() => window.webContents.executeJavaScript("(()=>{const i=document.querySelector('#rivet-mascot');return i&&i.complete&&i.naturalWidth>0&&i.src.includes('/assets/rivet/')})()"), Boolean, "native Rivet mascot loaded");
  summary.rivetMascot = true;
  if (voiceFile) {
    await until(() => controller.health(), (s) => s.voice.ready && s.model.ready, "local Liquid readiness", 60000);
    const audio = (await fs.readFile(voiceFile)).toString("base64");
    const started = Date.now();
    const voice = await controller.voice({ audio, revision: controller.snapshot.revision });
    assert.equal(voice.ok, true, voice.message);
    assert.ok(voice.text, "Real speech produced a transcript");
    assert.equal(engineering().parameters.track_width_mm, 70, "Spoken engineering measurement updated the whole assembly");
    assert.equal(engineering().parameters.wheel_diameter_mm, 40, "Voice preserves the other chosen measurements");
    assert.equal(engineering().parameters.wheelbase_mm, 80);
    summary.voice = { transcript: voice.text, message: voice.message, elapsedMs: Date.now() - started };
    // This phrasing deliberately has no deterministic grammar match.
    const language = await controller.command({ text: "Give all four rover wheels a diameter of thirty six millimeters", revision: controller.snapshot.revision });
    assert.equal(language.ok, true, language.message);
    assert.equal(engineering().parameters.wheel_diameter_mm, 36, "Liquid interpreted the engineering request");
    assert.equal(engineering().parameters.track_width_mm, 70);
    assert.equal(engineering().parameters.wheelbase_mm, 80);
    summary.localModel = { message: language.message, wheelDiameterMm: engineering().parameters.wheel_diameter_mm };
  }
  const check = await controller.action({ kind: "check_print", revision: controller.snapshot.revision });
  assert.equal(check.ok, true, check.message);
  const saved = await controller.action({ kind: "save", revision: controller.snapshot.revision });
  assert.equal(saved.ok, true, saved.message);
  assert.ok((await fs.stat(saved.data.path)).size > 1000);
  const exported = await controller.action({ kind: "export_stl", revision: controller.snapshot.revision });
  assert.equal(exported.ok, true, exported.message);
  assert.equal(exported.data.non_manifold_edges, 0);
  assert.equal(exported.data.units, "mm");
  assert.ok((await fs.stat(exported.data.path)).size > 1000);
  summary.saved = saved.data.path;
  summary.exported = exported.data;
  summary.engineering = engineering();
  if (lessons) {
    const roverIds = controller.snapshot.objects.map((object) => object.id).sort();
    await lessons.start("low-poly-car");
    await until(() => lessons.overlay.webContents.executeJavaScript("Boolean(document.querySelector('#mascot')?.naturalWidth) && !document.querySelector('#error-overlay')?.textContent"), Boolean, "Rivet guided lesson renderer");
    assert.equal(lessons.state().total > 5, true);
    const guarded = await window.webContents.executeJavaScript("window.studio.command({text:'make this bigger',revision:0})");
    assert.equal(guarded.ok, false, "workshop edits are blocked while the tutorial scene is active");
    assert.match(guarded.message, /Back to workshop/);
    await lessons.stop();
    await until(state, (s) => s.snapshot.engineering?.configurable && s.snapshot.objects.length === 9, "rover restored after tutorial");
    assert.deepEqual(controller.snapshot.objects.map((object) => object.id).sort(), roverIds, "tutorial preserved every original rover part");
    assert.deepEqual(engineering(), summary.engineering, "tutorial preserved original engineering measurements");
    summary.guidedLessons = { opened: "low-poly-car", restoredRover: true };
  }
  assert.equal(await window.webContents.executeJavaScript("document.querySelectorAll('#activity-prompts li').length"), 6, "Original source prompts loaded into the actual app");
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "msmd-engineering-verify-"));
  const screenshot = path.join(directory, "engineering-lab.png");
  await readyUI();
  await window.webContents.executeJavaScript("document.querySelector('.rover-panel').scrollIntoView({block:'start'});new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))");
  await fs.writeFile(screenshot, (await window.webContents.capturePage()).toPNG());
  // Real concept service -> controller -> Blender, with deterministic model output.
  // The cloud response and renderer preview are verified independently.
  const { createStudioConcepts } = require("../main/studio-concepts");
  const concept = { version: 2, title: "Rocket", description: "A curved hull with an editable custom fin.", parts: [
    { id: "body", name: "Body", shape: "loft", position: [0,0,30], dimensions: [24,24,60], rotation: [0,0,0], color: "#ffbc40", geometry: { rings: [[0,0,-0.5,0.3,0.3],[0,0,0,0.5,0.5],[0,0,0.5,0.2,0.2]], sides: 16 } },
    { id: "fin", name: "Fin", shape: "mesh", position: [10,0,12], dimensions: [20,2,26], rotation: [0,0,0], color: "#446acc", geometry: { vertices: [[-0.5,0,-0.5],[0.5,0,-0.5],[-0.4,0,0.5]], faces: [[0,1,2]], smooth: false } },
  ] };
  const concepts = createStudioConcepts({ chatgpt: {
    generate: async () => concept,
    refinePart: async (_brief, current, id) => {
      const part = current.parts.find((item) => item.id === id);
      return { ...part, dimensions: [part.dimensions[0], part.dimensions[1], 72] };
    },
  }, studio: controller });
  try {
    const beforeIds = controller.snapshot.objects.map((item) => item.id);
    const proposal = await concepts.generateConcept({ brief: "A moon rocket" });
    const edit = async (id) => concepts.generateConcept({ brief: "Make this longer", target: { id, partId: "body" } });
    const preview = await edit(proposal.id);
    assert.deepEqual(preview.concept.parts[1], concept.parts[1], "Target edit preserves the neighboring fin");
    const restored = concepts.undoConcept({ id: preview.id });
    assert.deepEqual(restored.concept, proposal.concept, "Preview undo restores original geometry");
    const reviewed = await edit(restored.id);
    assert.deepEqual(controller.snapshot.objects.map((item) => item.id), beforeIds, "Generating, refining, and undoing previews leave Blender untouched");
    const sent = await concepts.sendConcept({ id: reviewed.id, revision: controller.snapshot.revision });
    assert.equal(sent.ok, true, sent.message);
    assert.equal(controller.snapshot.concept_title, "Rocket");
    assert.equal(controller.snapshot.objects.length, 2);
    assert.equal(controller.snapshot.can_undo, false, "New scene begins its own history");
    const part = controller.snapshot.objects.find((item) => item.id === "body");
    assert.equal(part.dimensions[2], 72, "Blender receives the reviewed part edit");
    assert.equal(controller.snapshot.objects.find((item) => item.id === "fin").dimensions[2], 26, "Blender keeps the untouched fin");
    const resized = await controller.action({ kind: "resize", target_ids: [part.id], factor: 1.2, revision: controller.snapshot.revision });
    assert.equal(resized.ok, true, resized.message);
    assert.equal((await controller.action({ kind: "undo", revision: controller.snapshot.revision })).ok, true);
    summary.conceptHandoff = { previewDoesNotMutate: true, scopedPartEdit: true, previewUndo: true, editableParts: 2, ownSceneHistory: true, resizeAndUndo: true };
  } finally { concepts.dispose(); }
  await fs.writeFile(path.join(directory, "verification.json"), JSON.stringify(summary, null, 2));
  console.log("ENGINEERING LAB LIVE VERIFICATION OK", JSON.stringify({ ...summary, screenshot }));
  return { ...summary, screenshot };
}
async function verifyLessons({ window, controller, lessons }) {
  await until(() => controller.state(), (s) => s.connected && s.snapshot, "Blender connection");
  const started = await controller.action({ kind: "start_rover", revision: controller.snapshot.revision });
  assert.equal(started.ok, true, started.message);
  const original = structuredClone(controller.snapshot);
  for (const id of ["low-poly-car", "snowman"]) {
    await lessons.start(id);
    await until(() => lessons.overlay.webContents.executeJavaScript("Boolean(document.querySelector('#mascot')?.naturalWidth) && !document.querySelector('#error-overlay')?.textContent"), Boolean, "native guide in lesson");
    assert.ok(lessons.state().total > 0);
    const caption = () => lessons.overlay.webContents.executeJavaScript(
      "document.querySelector('#step-caption').hidden ? '' : document.querySelector('#step-instruction').textContent"
    );
    const instruction = await until(caption, Boolean, "visible written instruction");
    assert.equal(await window.webContents.executeJavaScript("document.querySelector('#guided-lesson-instruction').textContent"), instruction);
    if (id === "snowman") {
      await delay(4500);
      assert.equal(await caption(), instruction, "the instruction remains after the old caption timeout");
    }
    await lessons.overlay.webContents.executeJavaScript(`(() => {
      const play = HTMLMediaElement.prototype.play;
      HTMLMediaElement.prototype.play = function () {
        this.addEventListener('playing', () => { window.replayedLessonClip = this.src; }, { once: true });
        return play.call(this);
      };
    })()`);
    await until(() => window.webContents.executeJavaScript("!document.querySelector('#guided-lesson-repeat').disabled"), Boolean, "Hear step enabled");
    await window.webContents.executeJavaScript("document.querySelector('#guided-lesson-repeat').click()");
    await until(() => lessons.overlay.webContents.executeJavaScript("window.replayedLessonClip || ''"),
      (url) => url === lessons.currentStep().narrationUrl, "the current lesson recording plays again");
    assert.match(await window.webContents.executeJavaScript("document.querySelector('#open-lessons').textContent"), /Back to workshop/);
    await window.webContents.executeJavaScript("document.querySelector('#open-lessons').click()");
    await until(() => lessons.state(), (value) => value === null, "Back to workshop button");
    await until(() => controller.snapshot, (s) => s.engineering?.configurable && s.objects.length === original.objects.length, "original rover scene restored");
    assert.deepEqual(controller.snapshot.objects.map((o) => o.id).sort(), original.objects.map((o) => o.id).sort());
    assert.deepEqual(controller.snapshot.engineering, original.engineering);
  }
  console.log("RIVET LIVE LESSONS OK", JSON.stringify({ lessons: ["low-poly-car", "snowman"], persistentInstructions: true, replay: true, returnButton: true, roverPreserved: true }));
}
async function verifyCarDemo({ window, controller, lessons, voiceFile, flight }) {
  const ui = (script) => window.webContents.executeJavaScript(script);
  const click = async (id) => {
    const selector = JSON.stringify(id);
    await until(() => ui(`(() => { const button = document.getElementById(${selector}); return !button.disabled && button.getClientRects().length > 0; })()`), Boolean, `button ${id} ready`);
    await ui(`document.getElementById(${selector}).click()`);
  };
  const waitForStep = (index) => until(() => lessons.state(), (state) => state?.index === index && state.car?.ready && !state.busy, `car step ${index}`);
  const snapshot = () => controller.snapshot;
  await until(() => controller.state(), (state) => state.connected && state.snapshot, "Blender connection");
  const workshop = await controller.action({ kind: "start_rover", revision: snapshot().revision });
  assert.equal(workshop.ok, true, workshop.message);
  const original = structuredClone(snapshot());
  await until(() => ui("document.querySelector('#tab-learn').getAttribute('aria-selected')"), (value) => value === "true", "demo startup opens Lessons");
  await until(() => ui("!document.querySelector('#car-demo-start').disabled && document.querySelector('.car-demo-hero').naturalWidth > 0"), Boolean, "car demo launch and preview");
  if (flight) {
    // Render the production overlay in the isolated session without raising it
    // or drawing over anyone's active windows.
    const NativeWindow = flight.BrowserWindow;
    flight.BrowserWindow = class {
      constructor(options) {
        const overlay = new NativeWindow(options);
        overlay.showInactive = () => {};
        return overlay;
      }
    };
    window.isFocused = window.isVisible = () => true;
    await ui("void (document.hasFocus = () => true)");
  }
  window.webContents.setAudioMuted(true);
  const clip = (await fs.readFile(path.resolve(__dirname, "../../quests/car-demo/narration/body.mp3"))).toString("base64");
  await ui(`(() => {
    const play = HTMLMediaElement.prototype.play;
    const bodyClip = "data:audio/mpeg;base64," + ${JSON.stringify(clip)};
    HTMLMediaElement.prototype.play = function () {
      const result = play.call(this);
      if (this.src === bodyClip) void result.then(() => { window.rivetBodyClipPlayed = true; }, () => {});
      return result;
    };
  })()`);
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "wonderworks-car-demo-"));
  const capture = async (name) => {
    await ui("new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))");
    const file = path.join(directory, `${name}.png`);
    await fs.writeFile(file, (await window.webContents.capturePage()).toPNG());
    return file;
  };
  await capture("lesson-intro");
  await click("car-demo-start");
  const started = await waitForStep(0);
  assert.equal(started.id, "car-demo");
  await until(() => ui("window.rivetBodyClipPlayed === true"), Boolean, "first recorded Rivet guide plays without credentials");
  assert.equal(await ui("document.querySelector('#car-demo-next').hasAttribute('data-rivet-target')"), true, "visible next action cue");
  if (flight) {
    await until(() => ui("document.querySelector('.app-shell').classList.contains('rivet-in-flight')"), Boolean, "the live step starts a display flight");
    assert.equal(flight.overlay.isAlwaysOnTop(), true);
    assert.equal(flight.overlay.isVisible(), false, "the verification overlay stays off the user's desktop");
  }
  assert.equal(lessons.overlay, null, "the car demo runs from the lesson card beside Blender");
  assert.equal((await ui("window.studio.carDemoAction({runId:'stale',step:'body',action:'body'})")).ok, false);
  assert.equal((await ui("window.studio.command({text:'add a cube',revision:0})")).ok, false);
  await click("car-demo-next");
  await waitForStep(1);
  const type = (text) => ui(`(() => {
    const prompt = document.querySelector('#prompt');
    prompt.value = ${JSON.stringify(text)};
    prompt.dispatchEvent(new Event('input'));
    document.querySelector('#send-prompt').click();
  })()`);
  await type("How do you add the wheels?");
  await until(() => ui("document.querySelector('#car-demo-status').textContent"), (value) => value.includes("Add the wheels"), "an unsupported command gets a hint");
  assert.equal(lessons.state().index, 1);
  await type("Add four wheels");
  await waitForStep(2);
  await click("car-demo-next");
  await waitForStep(3);
  await until(() => ui("!document.querySelector('#car-demo-colors').hidden"), Boolean, "paint choices in renderer");
  assert.equal(await ui("document.querySelector('#car-demo-colors').hasAttribute('data-rivet-target')"), true, "visible paint choice cue");
  await capture("lesson-paint");
  if (voiceFile) {
    await until(() => controller.capabilities.voice.ready, Boolean, "local speech", 60000);
    const audio = (await fs.readFile(voiceFile)).toString("base64");
    await ui(`(() => {
      const recorder = window.StudioAudio.CaptureRecorder.prototype;
      recorder.start = async () => true;
      recorder.stop = async () => ({ base64: ${JSON.stringify(audio)}, mime: 'audio/wav' });
    })()`);
    await click("talk-button");
    await until(() => ui("document.querySelector('#talk-label').textContent"), (value) => value === "Done", "recording command");
    await click("talk-button");
  } else {
    await ui("document.querySelector('[data-car-color=sky]').click()");
  }
  assert.equal((await waitForStep(4)).car.color, "Sky blue");
  await click("car-demo-next");
  assert.equal((await waitForStep(5)).complete, true);
  await until(() => ui("document.querySelector('#car-demo-step').textContent"), (value) => value === "Your car is ready!", "completed car in renderer");
  assert.match(await ui("document.querySelector('#car-demo-instruction').textContent"), /sky blue car/);
  const screenshot = await capture("lesson-complete");
  await click("open-lessons");
  await until(() => lessons.state(), (value) => value === null, "workshop restored");
  if (flight) await until(() => flight.visible, (value) => !value, "Rivet returns to dock when leaving the demo");
  await until(snapshot, (value) => value?.engineering?.configurable, "original rover restored");
  assert.deepEqual(snapshot().objects.map((object) => object.id).sort(), original.objects.map((object) => object.id).sort());
  assert.deepEqual(snapshot().engineering, original.engineering);
  console.log("RIVET CAR DEMO LIVE OK", JSON.stringify({ steps: 5, bundledNarrationPlayed: true, displayCue: Boolean(flight), unsupportedCommandHint: true, originalRoverPreserved: true, microphoneFixture: Boolean(voiceFile), screenshot }));
}
async function verifyCarSoak({ window, controller, lessons, voiceFile, soakMs = 300000, blender }) {
  assert.ok(blender?.pid && blender.exitCode === null, "The soak test must own a fresh Blender process.");
  assert.ok(Number.isFinite(soakMs) && soakMs > 0, "Set a positive soak duration.");
  const tcp = controller.tcp;
  const ui = (script) => window.webContents.executeJavaScript(script);
  const state = () => controller.state();
  const step = (index) => until(() => lessons.state(), (value) => value?.index === index && value.car?.ready && !value.busy, `car step ${index}`);
  const click = async (selector) => {
    const query = `document.querySelector(${JSON.stringify(selector)})`;
    await until(() => ui(`(() => { const button = ${query}; return button && !button.disabled && button.getClientRects().length > 0; })()`), Boolean, `${selector} ready`);
    await ui(`${query}.click()`);
  };
  const metrics = {
    cycles: 0, verifiedSteps: 0, roverRestorations: 0, heartbeats: 0, unexpectedDisconnects: 0,
    reconnectMs: [], maxStepMs: 0, voiceRuns: 0,
  };
  let expectedDisconnect = false;
  const onDisconnect = () => {
    if (expectedDisconnect) expectedDisconnect = false;
    else metrics.unexpectedDisconnects += 1;
  };
  const onPong = () => { metrics.heartbeats += 1; };
  tcp.on("disconnect", onDisconnect);
  tcp.on("pong", onPong);
  try {
    await until(state, (value) => value.connected && value.snapshot, "fresh Blender connection");
    assert.equal(state().snapshot.objects.length, 0, "The test Blender scene must start empty.");
    const rover = await controller.action({ kind: "start_rover", revision: state().snapshot.revision });
    assert.equal(rover.ok, true, rover.message);
    const original = structuredClone(state().snapshot);
    const began = performance.now();
    const midpoint = began + soakMs / 2;
    const deadline = began + soakMs;
    const alive = () => {
      assert.equal(blender.exitCode, null, "Blender exited during the soak.");
      assert.equal(blender.signalCode, null, "Blender was terminated during the soak.");
      assert.equal(metrics.unexpectedDisconnects, 0, "Unexpected Blender disconnect during the soak.");
      assert.equal(state().connected, true, "Blender must stay connected between induced disconnects.");
    };
    const pause = async (untilTime) => {
      while (performance.now() < untilTime) {
        await delay(Math.min(1000, untilTime - performance.now()));
        alive();
      }
    };
    const confirm = async (index, send) => {
      const before = performance.now();
      await send();
      const lesson = await step(index);
      metrics.maxStepMs = Math.max(metrics.maxStepMs, Math.round(performance.now() - before));
      metrics.verifiedSteps += 1;
      alive();
      return lesson;
    };
    const reconnect = async (runId) => {
      const previousSocket = tcp.socket;
      assert.ok(previousSocket, "There must be a live socket to interrupt.");
      const before = performance.now();
      const dropped = once(tcp, "disconnect", { signal: AbortSignal.timeout(10000) });
      expectedDisconnect = true;
      previousSocket.destroy();
      await dropped;
      assert.equal(state().connected, false, "The controller must observe the intentional disconnect.");
      await until(state, (value) => value.connected && tcp.socket !== previousSocket, "reconnect to the same Blender process", 10000);
      assert.equal((await step(2)).car.runId, runId, "Reconnect must preserve the active lesson.");
      const refreshed = await ui(`window.studio.carDemoAction({ runId: ${JSON.stringify(runId)}, action: 'inspect' })`);
      assert.equal(refreshed.ok, true, refreshed.message);
      assert.equal((await step(2)).car.runId, runId, "Blender must confirm the preserved stage.");
      metrics.reconnectMs.push(Math.round(performance.now() - before));
      alive();
    };
    console.log("RIVET CAR SOAK START", JSON.stringify({ soakMs, blenderPid: blender.pid, prerecordedVoice: Boolean(voiceFile) }));
    const palette = [["sky", "Sky blue"], ["coral", "Coral"], ["mint", "Mint green"]];
    for (let nextCycle = began; nextCycle < deadline; nextCycle += 25000) {
      await pause(nextCycle);
      await click("#tab-learn");
      await click("#car-demo-start");
      const started = await step(0);
      const runId = started.car.runId;
      await confirm(1, () => click("#car-demo-next"));
      await confirm(2, () => click("#car-demo-next"));
      if (metrics.cycles === 0) {
        const pongs = metrics.heartbeats;
        await pause(performance.now() + Math.min(tcp.deadMs + 1000, Math.max(tcp.heartbeatMs + 250, soakMs / 5)));
        assert.ok(metrics.heartbeats > pongs, "The idle car session must receive a Blender heartbeat.");
        assert.equal((await step(2)).car.runId, runId);
        await reconnect(runId);
      } else if (metrics.reconnectMs.length === 1 && performance.now() >= midpoint) {
        await reconnect(runId);
      }
      await confirm(3, () => click("#car-demo-next"));
      const [paint, label] = palette[metrics.cycles % palette.length];
      const painted = await confirm(4, async () => {
        if (metrics.cycles !== 0 || !voiceFile) return click(`[data-car-color=${paint}]`);
        await until(() => controller.capabilities.voice.ready, Boolean, "local speech", 60000);
        const audio = (await fs.readFile(voiceFile)).toString("base64");
        await ui(`(() => {
          const recorder = window.StudioAudio.CaptureRecorder.prototype;
          recorder.start = async () => true;
          recorder.stop = async () => ({ base64: ${JSON.stringify(audio)}, mime: 'audio/wav' });
        })()`);
        await click("#talk-button");
        await until(() => ui("document.querySelector('#talk-label').textContent"), (value) => value === "Done", "recording command");
        await click("#talk-button");
        metrics.voiceRuns += 1;
      });
      assert.equal(painted.car.color, label, "Blender must confirm the paint color selected for this build.");
      assert.equal((await confirm(5, () => click("#car-demo-next"))).complete, true);
      await click("#open-lessons");
      await until(() => lessons.state(), (value) => value === null, "exit car demo");
      await until(() => state().snapshot, (value) => value?.engineering?.configurable, "restore original rover");
      assert.deepEqual(state().snapshot.objects, original.objects, "The rover's editable parts must be preserved.");
      assert.deepEqual(state().snapshot.engineering, original.engineering, "The rover's measurements must be preserved.");
      metrics.roverRestorations += 1;
      metrics.cycles += 1;
      console.log("RIVET CAR SOAK PROGRESS", JSON.stringify({ cycles: metrics.cycles, elapsedSeconds: Math.round((performance.now() - began) / 1000), heartbeats: metrics.heartbeats, reconnects: metrics.reconnectMs.length }));
    }
    await pause(deadline);
    console.log("RIVET CAR SOAK OK", JSON.stringify({ ...metrics, elapsedSeconds: Math.round((performance.now() - began) / 1000), blenderPid: blender.pid }));
  } catch (error) {
    console.error("RIVET CAR SOAK FAILED", JSON.stringify(metrics));
    throw error;
  } finally {
    tcp.off("disconnect", onDisconnect);
    tcp.off("pong", onPong);
  }
}
module.exports = { verifyStudio, verifyLessons, verifyCarDemo, verifyCarSoak };
