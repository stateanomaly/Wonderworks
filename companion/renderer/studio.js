import { MascotAnimator } from "./js/mascot.js";
import { RivetGuide, isMutationResult } from "./rivet-guide.js";
import { setupNavigation } from "./studio-navigation.js";
import { setupWorkflow } from "./studio-workflow.js";
import { setupCarDemo } from "./studio-car-demo.js";
import { StudioNarration } from "./studio-narration.js";

(async () => {
  const navigation = setupNavigation();
  const bridge = window.studio;
  const narration = new StudioNarration({
    request: (request) => bridge?.narrate?.(request),
    cancelRequest: (requestId) => bridge?.cancelNarration?.(requestId),
  });
  const $ = (selector) => document.querySelector(selector);
  const appShell = $(".app-shell");
  const connection = $("#connection");
  const connectionLabel = $("#connection-label");
  const partsList = $("#parts-list");
  const feedback = $("#feedback");
  const selectionCount = $("#selection-count");
  const grownupDetails = $("#grownup-details");
  const voiceNote = $("#voice-note");
  const talkButton = $("#talk-button");
  const talkLabel = $("#talk-label");
  const repeatLessonStep = $("#guided-lesson-repeat");
  const guide = new RivetGuide({ image: $("#rivet-mascot"), message: $("#rivet-message"), dock: $("#rivet-guide"), Animator: MascotAnimator });
  void guide.start();
  const engineeringControls = $("#engineering-controls");
  const parameterInputs = [$("#wheel-diameter"), $("#wheelbase"), $("#track-width")];
  const parameterNames = ["wheel_diameter_mm", "wheelbase_mm", "track_width_mm"];
  const recorder = new window.StudioAudio.CaptureRecorder({ onLimit: () => finishRecording(false) });
  let appState = { connected: false, busy: false, snapshot: { revision: 0, objects: [], selected_ids: [] }, voice: { ready: false }, model: { ready: false } };
  let feedbackTimer = 0;
  let recording = false;
  let recordingRevision = 0;
  let recordingCar = null;
  let transcribingCar = false;
  let requestInFlight = false;
  let understandingPending = false;
  let recordingStarting = false;
  let recordingStartToken = 0;
  let pageLeaving = false;
  let unsubscribe = null;
  let partsStructureKey = "";
  let parametersDirty = false;
  let loadedParameterRevision = null;
  let activityKey = null;
  let hadRover = false;
  let previousCheckFailure = false;
  let lastLessonKey = "";
  let workflow = null;
  const carDemo = setupCarDemo({
    bridge, getState: () => appState, speak, cancelNarration: () => narration.cancel(), guide,
  });

  function snapshot() { return appState.snapshot || { revision: 0, objects: [], selected_ids: [] }; }
  function selectedIds() { return Array.isArray(snapshot().selected_ids) ? snapshot().selected_ids : []; }
  function selectedObjects() { const selected = new Set(selectedIds()); return (snapshot().objects || []).filter((item) => selected.has(item.id)); }
  function canChange() { return Boolean(appState.connected && !appState.busy && !requestInFlight && !appState.lesson); }
  function tell(message, kind = "") {
    if (feedbackTimer) window.clearTimeout(feedbackTimer);
    feedback.textContent = String(message || "");
    feedback.hidden = !message;
    feedback.className = `feedback${kind ? ` is-${kind}` : ""}`;
    feedbackTimer = message ? window.setTimeout(() => { feedback.hidden = true; }, 5000) : 0;
    if (kind === "error") guide.feedback(message, { error: true });
    else if (kind === "busy") guide.thinking();
  }
  function setBusy(value) {
    requestInFlight = value;
    renderControls();
  }

  function renderConnection() {
    const online = Boolean(appState.connected);
    connection.className = `connection${online ? " is-ready" : " is-error"}`;
    connectionLabel.textContent = online ? "Blender is here" : "Waiting for Blender";
  }

  function renderParts() {
    const objects = Array.isArray(snapshot().objects) ? snapshot().objects : [];
    const ids = new Set(selectedIds());
    const structureKey = JSON.stringify(objects.map((object) => [String(object.id), String(object.name || object.role || "Rover part")]));
    selectionCount.textContent = ids.size ? `${ids.size} picked` : "Nothing picked";
    if (!objects.length) {
      if (partsStructureKey !== "empty") {
        partsList.replaceChildren();
        const empty = document.createElement("p");
        empty.className = "empty-state";
        partsList.append(empty);
        partsStructureKey = "empty";
      }
      partsList.firstElementChild.textContent = appState.connected ? "No project parts yet." : "When Blender connects, scene parts will show up here.";
      appShell.classList.remove("has-scene");
      return;
    }
    appShell.classList.add("has-scene");
    if (structureKey !== partsStructureKey) {
      partsList.replaceChildren();
      for (const object of objects) {
        const chip = document.createElement("button");
        chip.type = "button";
        chip.className = "part-chip";
        chip.addEventListener("click", () => sendAction({ kind: "select", target_ids: [object.id] }));
        partsList.append(chip);
      }
      partsStructureKey = structureKey;
    }
    objects.forEach((object, index) => {
      const chip = partsList.children[index];
      chip.textContent = String(object.name || object.role || "Rover part");
      chip.title = chip.textContent;
      chip.setAttribute("aria-pressed", ids.has(object.id) ? "true" : "false");
      chip.setAttribute("aria-label", `${chip.textContent}${ids.has(object.id) ? ", selected" : ""}`);
      chip.disabled = !canChange();
    });
  }

  function renderVoice() {
    const voice = appState.voice || {};
    const ready = Boolean(voice.ready);
    talkButton.disabled = recordingStarting || !ready || !canChange() && !recording;
    talkButton.classList.toggle("is-recording", recording);
    talkButton.setAttribute("aria-label", recording ? "Finish talking" : ready ? "Start talking to Rivet" : "Microphone is not ready");
    talkLabel.textContent = recording ? "Done" : ready ? "Talk" : "No voice";
    voiceNote.textContent = ready ? "Say one change. Press Done when finished." : "Voice isn’t ready. Type your idea instead.";
  }

  function renderControls() {
    renderConnection();
    renderParts();
    renderEngineering();
    const ready = canChange();
    const hasSelection = selectedIds().length > 0;
    $("#make-creature").disabled = !ready;
    document.querySelectorAll("[data-shape], [data-action]").forEach((button) => { button.disabled = !ready || (button.dataset.action && !["save", "check_print", "export_stl"].includes(button.dataset.action) && !hasSelection); });
    document.querySelectorAll(".color-swatch").forEach((button) => { button.disabled = !ready || !hasSelection; button.setAttribute("aria-pressed", selectedObjects().some((item) => item.color === button.dataset.color) ? "true" : "false"); });
    $("#undo").disabled = !ready || !snapshot().can_undo;
    $("#redo").disabled = !ready || !snapshot().can_redo;
    $("#send-prompt").disabled = !ready || !$("#prompt").value.trim();
    $("#prompt").disabled = !appState.connected || Boolean(appState.busy) || requestInFlight || Boolean(appState.lesson);
    talkButton.disabled = recordingStarting || !appState.voice?.ready || ((!ready) && !recording);
    renderVoice();
    const lesson = appState.lesson;
    const guidedLesson = lesson && !lesson.car ? lesson : null;
    const guidedStep = guidedLesson?.step;
    $("#guided-lesson").hidden = !guidedLesson;
    repeatLessonStep.hidden = !guidedStep?.hasNarration;
    repeatLessonStep.disabled = !appState.connected || !guidedStep?.canReplay;
    const lessonsButton = $("#open-lessons");
    lessonsButton.textContent = lesson ? "Back to workshop" : "Choose a lesson";
    lessonsButton.setAttribute("aria-label", lesson ? "Return to the Wonderworks workshop" : "Open Wonderworks lessons");
    const lessonKey = lesson ? JSON.stringify([lesson.title, lesson.index, lesson.total, lesson.complete]) : "";
    if (lessonKey !== lastLessonKey) {
      $("#learn-title").textContent = guidedLesson?.title || "More Blender lessons";
      $("#guided-lesson-progress").textContent = guidedLesson?.complete ? "Lesson complete"
        : guidedStep ? `Step ${guidedLesson.index + 1} of ${guidedLesson.total}` : "";
      $("#guided-lesson-instruction").textContent = guidedStep?.instruction || "";
      if (lesson) {
        navigation.show("learn");
        const progress = Number.isInteger(lesson.index) && Number.isInteger(lesson.total) && lesson.total > 0
          ? ` · ${Math.min(lesson.index + 1, lesson.total)} of ${lesson.total}` : "";
        if (!lesson.car) guide.feedback(`${lesson.title || "Lesson"}${progress}${lesson.complete ? " · complete" : ""}`);
      } else if (lastLessonKey) {
        navigation.show("workshop");
        guide.feedback("Back in the workshop. What would you like to build?");
      }
      lastLessonKey = lessonKey;
    }
    const model = appState.model || {};
    const notes = [];
    if (model.detail) notes.push(`Model: ${model.detail}`);
    if (appState.voice?.detail) notes.push(`Voice: ${appState.voice.detail}`);
    grownupDetails.textContent = notes.join("\n") || "This app works with Blender on this computer.";
    workflow?.render(appState);
    carDemo.render({ recording, locked: requestInFlight || recordingStarting });
  }

  function formatMillimeters(value) {
    if (typeof value !== "number" || !Number.isFinite(value)) return "Not measured";
    const number = value;
    return `${Number(number.toFixed(1))} mm`;
  }

  function loadRoverParameters(engineering) {
    const parameters = engineering?.parameters || {};
    parameterNames.forEach((name, index) => {
      const value = parameters[name];
      parameterInputs[index].value = typeof value === "number" && Number.isFinite(value) ? String(value) : "";
    });
    loadedParameterRevision = snapshot().revision;
    parametersDirty = false;
  }

  function renderEngineering() {
    const activity = appState.activity;
    if (activity?.id && activity.id !== activityKey) {
      const list = $("#activity-prompts");
      list.replaceChildren();
      for (const step of Array.isArray(activity.steps) ? activity.steps : []) {
        const item = document.createElement("li");
        const prompt = document.createElement("p");
        prompt.textContent = `${step.optional ? "Extra: " : ""}${String(step.prompt || "")}`;
        item.append(prompt);
        for (const question of [step.prediction_question, step.explanation_question].filter(Boolean)) {
          const text = document.createElement("p");
          text.className = "helper";
          text.textContent = String(question);
          item.append(text);
        }
        list.append(item);
      }
      $("#original-guide").hidden = false;
      activityKey = activity.id;
    }
    const engineering = snapshot().engineering;
    const hasRover = engineering?.project === "rolling-rover";
    if (hasRover && !hadRover) $("#parts-browser").open = false;
    hadRover = Boolean(hasRover);
    appShell.classList.toggle("has-rover", Boolean(hasRover));
    engineeringControls.hidden = !hasRover;
    const selected = selectedObjects();
    const active = selected.find((object) => object.id === snapshot().active_id) || selected[0];
    const dimensions = active?.dimensions;
    const dimensionsLabel = $("#selected-dimensions");
    dimensionsLabel.textContent = Array.isArray(dimensions) && dimensions.length >= 3
      ? `${String(active.name || "Selected part")}: ${dimensions.slice(0, 3).map((value) => Number.isFinite(Number(value)) ? Number(value).toFixed(1) : "—").join(" × ")} mm`
      : "";
    dimensionsLabel.hidden = !dimensionsLabel.textContent;
    if (!hasRover) {
      loadedParameterRevision = null;
      parametersDirty = false;
      return;
    }

    const parameterFocused = parameterInputs.includes(document.activeElement);
    if (!parametersDirty && !parameterFocused && loadedParameterRevision !== snapshot().revision) loadRoverParameters(engineering);
    const ready = canChange();
    parameterInputs.forEach((input) => { input.disabled = !ready || !engineering.configurable; });
    $("#apply-design").disabled = !ready || !engineering.configurable;

    const metrics = engineering.metrics || {};
    const metricRows = [
      ["Side clearance", metrics.side_clearance_mm],
      ["Ground clearance", metrics.ground_clearance_mm],
      ["Axle overhang", metrics.axle_overhang_mm],
    ];
    const metricList = $("#rover-metrics");
    metricList.replaceChildren();
    for (const [label, value] of metricRows) {
      const term = document.createElement("dt");
      term.textContent = label;
      const detail = document.createElement("dd");
      detail.textContent = formatMillimeters(value);
      metricList.append(term, detail);
    }

    const checks = Array.isArray(engineering.checks) ? engineering.checks : [];
    const failures = checks.filter((check) => check.ok !== true).length;
    $("#check-count").textContent = failures ? `${failures} to review` : `${checks.length} passed`;
    if (failures && !previousCheckFailure) $("#design-checks").open = true;
    previousCheckFailure = failures > 0;
    const checkList = $("#rover-checks");
    checkList.replaceChildren();
    if (!checks.length) {
      const item = document.createElement("li");
      item.textContent = "No geometric checks are available yet.";
      checkList.append(item);
    }
    for (const check of checks) {
      const item = document.createElement("li");
      item.className = check.ok === true ? "check-pass" : check.ok === false ? "check-needs-attention" : "check-unknown";
      const status = document.createElement("span");
      status.className = "check-status";
      status.textContent = check.ok === true ? "✓ Pass" : check.ok === false ? "! Review" : "… Not checked";
      const copy = document.createElement("span");
      const descriptions = {
        template: check.ok ? "Whole-design controls are ready." : "A part changed on its own. Restore its original shape and position to use whole-design controls.",
        side_clearance: `Space beside wheels: ${formatMillimeters(metrics.side_clearance_mm)}. Our goal is at least 2 mm.`,
        ground_clearance: `Deck above ground: ${formatMillimeters(metrics.ground_clearance_mm)}.`,
        axle_on_deck: check.ok ? "Both axle centers are under the deck." : `An axle center extends past the deck by ${formatMillimeters(metrics.axle_overhang_mm)}.`,
        wheel_ground_contact: check.ok ? "Wheel bottoms meet the reference ground." : "A wheel is missing or no longer meets the reference ground.",
      };
      copy.textContent = descriptions[check.id] || `${String(check.label || check.id || "Measurement")}${check.detail ? ` — ${String(check.detail)}` : ""}`;
      item.append(status, copy);
      checkList.append(item);
    }
    $("#engineering-notice").textContent = engineering.notice
      ? `Geometric checks only; no motion or strength simulation. ${String(engineering.notice)}`
      : "Geometric checks only. This panel does not simulate motion or strength.";
  }

  async function applyResult(result, beforeSnapshot, actionKind = "") {
    const changedScene = isMutationResult(result, beforeSnapshot, actionKind);
    if (result?.snapshot) appState = { ...appState, snapshot: result.snapshot };
    requestInFlight = false;
    understandingPending = false;
    renderControls();
    if (result?.message) tell(result.message, result?.ok === false ? "error" : "");
    if (!workflow?.ownsComposer() && !appState.lesson && !pageLeaving) {
      if (result?.audio && result?.mime) narration.playClip(result.audio, result.mime, result.message);
      else if (result?.message) speak(result.message);
    }
    if (!result?.ok) tell(result?.message || "That didn’t work this time. Try again.", "error");
    guide.feedback(result?.message, { error: result?.ok !== true, celebrate: changedScene });
  }
  async function sendAction(payload) {
    if (!bridge || !canChange()) return;
    const beforeSnapshot = snapshot();
    const focusNewRover = payload.kind === "start_rover" && document.activeElement === $("#make-creature");
    setBusy(true);
    tell("One moment…", "busy");
    try {
      const result = await bridge.action({ ...payload, revision: snapshot().revision });
      if (payload.kind === "configure_rover" && result?.ok && (result.snapshot?.engineering || snapshot().engineering)) {
        loadedParameterRevision = null;
        parametersDirty = false;
      }
      await applyResult(result, beforeSnapshot, payload.kind);
      if (focusNewRover && result?.ok && [document.body, $("#make-creature")].includes(document.activeElement) && !$("#view-workshop").hidden) parameterInputs[0].focus();
    }
    catch (error) { tell(error?.message || "We lost the connection. Try again in a moment.", "error"); }
    finally { setBusy(false); }
  }
  function speak(text) {
    if (!recording && !recordingStarting && !pageLeaving) void narration.speak(text);
  }

  async function sendPrompt() {
    if (workflow?.ownsComposer()) return workflow.submitComposer();
    const text = $("#prompt").value.trim();
    if (carDemo.ownsComposer()) {
      if (text && !$("#prompt").disabled) {
        $("#prompt").value = "";
        await carDemo.send({ text });
      }
      return;
    }
    if (!text || !bridge || !canChange()) return;
    const beforeSnapshot = snapshot();
    setBusy(true);
    understandingPending = true;
    tell("I’m figuring out one change…", "busy");
    try {
      const result = await bridge.command({ text, revision: snapshot().revision });
      $("#prompt").value = "";
      $("#send-prompt").disabled = true;
      await applyResult(result, beforeSnapshot);
    } catch (error) { understandingPending = false; tell(error?.message || "Your idea didn’t get through. Try once more.", "error"); }
    finally { understandingPending = false; setBusy(false); }
  }

  async function finishRecording(cancel = false) {
    if (!recording) return;
    recording = false;
    const carTarget = recordingCar;
    recordingCar = null;
    try {
      const clip = cancel ? (recorder.cancel(), null) : await recorder.stop();
      narration.cancel();
      if (clip && bridge) {
        if (carTarget) {
          const voiceAttempt = recordingStartToken;
          transcribingCar = true;
          setBusy(true);
          tell("I’m listening back to your command…", "busy");
          const { text } = await bridge.transcribe({ audio: clip.base64 });
          if (!pageLeaving && voiceAttempt === recordingStartToken && carDemo.ownsComposer()) {
            tell("");
            await carDemo.send({ text }, carTarget);
          }
          return;
        }
        const beforeSnapshot = snapshot();
        setBusy(true);
        understandingPending = true;
        tell("I’m working on one change…", "busy");
        const result = await bridge.voice({ audio: clip.base64, mime: clip.mime, revision: recordingRevision });
        await applyResult(result, beforeSnapshot);
      }
    } catch (error) { understandingPending = false; tell(error?.message || "I couldn’t hear that. Try typing your idea.", "error"); }
    finally { transcribingCar = false; understandingPending = false; setBusy(false); renderControls(); }
  }

  async function toggleRecording() {
    if (workflow?.ownsComposer()) {
      narration.cancel();
      return workflow.toggleVoice();
    }
    if (recording) { await finishRecording(false); return; }
    const carTarget = carDemo.ownsComposer() ? carDemo.commandTarget() : null;
    if (!appState.voice?.ready || (!carTarget && !canChange())) return;
    narration.cancel();
    carDemo.stopFlight();
    recordingRevision = snapshot().revision;
    recordingCar = carTarget;
    const startToken = ++recordingStartToken;
    recordingStarting = true;
    renderControls();
    try {
      await recorder.start();
      if (pageLeaving || startToken !== recordingStartToken) { recorder.cancel(); return; }
      recording = true;
      tell("I’m listening. Press Done when you’ve finished.");
      guide.listening();
      renderControls();
    } catch (error) {
      recording = false;
      recordingCar = null;
      if (!pageLeaving && startToken === recordingStartToken) {
        tell(error?.message || "Microphone could not start. You can type your idea instead.", "error");
        renderControls();
      }
    } finally { recordingStarting = false; renderControls(); }
  }

  workflow = setupWorkflow({ bridge, navigation, getState: () => appState, onChange: renderControls, tell, guide });

  document.querySelectorAll("[data-shape]").forEach((button) => button.addEventListener("click", () => sendAction({ kind: "add_shape", shape: button.dataset.shape })));
  document.querySelectorAll("[data-action]").forEach((button) => button.addEventListener("click", () => {
    const kind = button.dataset.action;
    const ids = selectedIds();
    if (kind === "bigger" || kind === "smaller") return sendAction({ kind: "resize", target_ids: ids, factor: kind === "bigger" ? 1.2 : 1 / 1.2 });
    if (kind === "turn") return sendAction({ kind: "rotate", target_ids: ids, axis: "z", degrees: 15 });
    if (kind === "duplicate") return sendAction({ kind: "duplicate", target_ids: ids });
    if (kind === "remove") return sendAction({ kind: "remove", target_ids: ids });
    return sendAction({ kind });
  }));
  document.querySelectorAll(".color-swatch").forEach((button) => button.addEventListener("click", () => sendAction({ kind: "color", target_ids: selectedIds(), color: button.dataset.color })));
  $("#make-creature").addEventListener("click", () => sendAction({ kind: "start_rover" }));
  $("#undo").addEventListener("click", () => sendAction({ kind: "undo" }));
  $("#redo").addEventListener("click", () => sendAction({ kind: "redo" }));
  $("#send-prompt").addEventListener("click", sendPrompt);
  $("#open-creations").addEventListener("click", async () => {
    try {
      const result = await bridge?.openCreations?.();
      if (typeof result === "string" && result) tell(result, "error");
      else if (result?.message) tell(result.message, result.ok === false ? "error" : "");
      else tell("Your saved projects folder is open.");
    } catch (error) { tell(error?.message || "Could not open your saved projects.", "error"); }
  });
  $("#open-lessons").addEventListener("click", async () => {
    try {
      const returning = Boolean(appState.lesson);
      if (returning) {
        narration.cancel();
        carDemo.stopFlight();
      }
      if (typeof bridge?.openLessons !== "function") {
        tell("Lessons are still setting up. Try reopening Wonderworks.", "error");
        return;
      }
      const result = await bridge.openLessons();
      if (typeof result === "string" && result) tell(result, "error");
      else if (result?.ok === false) tell(result.message || "Could not open Lessons.", "error");
      else {
        guide.feedback(returning ? "Back in the workshop. What would you like to build?" : "Choose a lesson to build step by step.");
      }
    } catch (error) { tell(error?.message || "Could not open Lessons.", "error"); }
  });
  repeatLessonStep.addEventListener("click", async () => {
    try {
      if (await bridge.replayLessonStep(appState.lesson?.step?.id)) return;
    } catch { /* The lesson window may have just closed. */ }
    tell("Couldn’t replay this step. Check the current instruction.", "error");
  });
  $("#prompt").addEventListener("input", renderControls);
  $("#prompt").addEventListener("keydown", (event) => { if (event.key === "Enter") sendPrompt(); });
  parameterInputs.forEach((input) => input.addEventListener("input", () => { parametersDirty = true; }));
  parameterInputs.forEach((input) => input.addEventListener("blur", renderControls));
  $("#rover-form").addEventListener("submit", (event) => {
    event.preventDefault();
    const engineering = snapshot().engineering;
    if (!canChange() || !engineering?.configurable) return;
    if (!$("#rover-form").reportValidity()) return;
    const values = parameterInputs.map((input) => Number(input.value));
    if (values.some((value) => !Number.isFinite(value))) return;
    sendAction({ kind: "configure_rover", wheel_diameter_mm: values[0], wheelbase_mm: values[1], track_width_mm: values[2] });
  });
  talkButton.addEventListener("click", toggleRecording);
  window.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    narration.cancel();
    carDemo.stopFlight();
    if (workflow?.handleEscape()) return;
    if (recording || recordingStarting) {
      recordingStartToken += 1;
      recording = false;
      recordingCar = null;
      recordingStarting = false;
      recorder.cancel();
      tell("Canceled. Nothing was sent.");
      guide.feedback("Canceled. Nothing was sent.");
      renderControls();
    } else if (transcribingCar) {
      recordingStartToken += 1;
      tell("Canceled that car command.");
      guide.feedback("You can try it again with Talk or use the buttons above.");
    } else if (understandingPending && bridge?.cancel) {
      bridge.cancel().then((result) => {
        const message = result?.message || "Stopped. Your rover is still here.";
        tell(message);
        guide.feedback(message);
      })
        .catch((error) => tell(error?.message || "Could not stop that request.", "error"));
    }
  });
  window.addEventListener("pagehide", () => {
    pageLeaving = true;
    recordingStartToken += 1;
    recordingStarting = false;
    if (recording || recordingStarting || recorder.stream) { recording = false; recorder.cancel(); }
    narration.cancel();
    carDemo.dispose();
    workflow?.dispose();
    guide.dispose();
  });
  document.addEventListener("studio:view-change", (event) => {
    narration.cancel();
    carDemo.stopFlight();
    if (appState.openCarDemo && ["design", "account"].includes(event.detail.view)) {
      void bridge?.initializeDesign?.()?.catch(() => {});
    }
    if (event.detail.view === "learn" || (!recordingCar && !transcribingCar)) return;
    recordingStartToken += 1;
    recording = false;
    recordingCar = null;
    recorder.cancel();
    renderControls();
  }, { capture: true });
  window.addEventListener("focus", renderControls);

  if (!bridge) {
    appState = { ...appState, connected: false, voice: { ready: false, detail: "This window is not connected to Blender." } };
    tell("Wonderworks is still setting up. Close and reopen the app.", "error");
    renderControls();
  } else {
    try {
      const state = await bridge.bootstrap();
      if (state) appState = { ...appState, ...state };
      if (state?.openCarDemo) {
        navigation.show("learn");
      }
      renderControls();
    } catch (error) { tell(error?.message || "Waiting for Blender to connect.", "error"); }
    if (typeof bridge.onState === "function") {
      unsubscribe = bridge.onState((state) => { if (state) { appState = { ...appState, ...state }; renderControls(); } });
    }
    if (typeof unsubscribe === "function") window.addEventListener("pagehide", unsubscribe, { once: true });
  }
  renderControls();
})();
