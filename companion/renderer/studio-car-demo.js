export function setupCarDemo({ bridge, getState, speak, cancelNarration, guide }) {
  const $ = (id) => document.getElementById(id);
  const progress = [...$("car-demo-progress").children];
  const colors = [...$("car-demo-colors").querySelectorAll("button")];
  const shell = document.querySelector(".app-shell");
  const lesson = () => getState().lesson;
  const current = () => lesson()?.car ? lesson() : null;
  const inLessons = () => $("tab-learn").getAttribute("aria-selected") === "true";
  const ownsComposer = () => Boolean(current()) && inLessons();
  const commandTarget = () => {
    const active = current();
    if (!active?.car.ready || !active.car.step || active.car.needsRefresh || active.busy || !getState().connected) return null;
    return { runId: active.car.runId, step: active.car.step.id };
  };
  let previousStep = "";
  let actionPending = false;
  let startPending = false;
  let welcomePresented = false;
  let lastFlight = "";
  let highlighted = null;
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const stopFlight = () => { void bridge?.stopRivetFlight?.()?.catch(() => {}); };
  const unsubscribeFlight = bridge?.onRivetFlightVisibility?.((visible) => {
    shell.classList.toggle("rivet-in-flight", visible === true);
  });
  reducedMotion.addEventListener("change", stopFlight);

  function highlight(element) {
    if (highlighted === element) return;
    highlighted?.removeAttribute("data-rivet-target");
    highlighted = element;
    highlighted?.setAttribute("data-rivet-target", "");
  }

  function rect(element, clip) {
    if (!element?.getClientRects().length) return null;
    const { x, y, width, height, right, bottom } = element.getBoundingClientRect();
    if (clip && (x < clip.left - 1 || y < clip.top - 1 || right > clip.right + 1 || bottom > clip.bottom + 1)) return null;
    return { x, y, width, height };
  }

  function pointTo(kind, key, element, active) {
    if (lastFlight === key || !document.hasFocus()) return;
    if (reducedMotion.matches) { lastFlight = key; return; }
    const dock = $("rivet-mascot");
    const target = rect(element, kind === "complete" ? null : $("workspace").getBoundingClientRect());
    if (!target) return;
    lastFlight = key;
    void bridge?.playRivetFlight?.({
      kind, target, origin: rect(dock), runId: active?.car.runId, index: active?.index,
    })?.catch(() => {});
  }

  function status(message) {
    $("car-demo-status").textContent = message;
    $("car-demo-status").hidden = !message;
  }

  function render({ recording = false, locked = false } = {}) {
    const state = getState();
    const active = current();
    const inAnotherLesson = Boolean(state.lesson && !active);
    shell.dataset.carLesson = ownsComposer() ? active.complete ? "complete" : "building" : "";
    shell.classList.toggle("car-demo-entry", state.openCarDemo === true && $("tab-learn").getAttribute("aria-selected") === "true" && !state.lesson);
    $("car-demo").hidden = inAnotherLesson;
    $("car-demo-intro").hidden = Boolean(active);
    $("car-demo-build").hidden = !active;
    $("car-demo-start").disabled = startPending || !state.connected || Boolean(state.busy || state.lesson);
    $("learn-title").hidden = Boolean(active);
    $("other-lessons-copy").hidden = Boolean(state.lesson);
    $("learn-activities").hidden = Boolean(active);
    $("open-lessons").disabled = Boolean(active && (active.busy || actionPending || locked || recording));
    $("talk-button").hidden = ownsComposer() && !state.voice?.ready && !recording;
    if (!active) {
      previousStep = "";
      const canStart = !inAnotherLesson && inLessons() && state.connected && !state.busy;
      highlight(canStart ? $("car-demo-start") : null);
      if (canStart && !startPending && !welcomePresented && document.hasFocus() && state.carWelcome) {
        welcomePresented = true;
        guide.feedback(state.carWelcome);
        speak(state.carWelcome);
        pointTo("welcome", "welcome", $("car-demo-start"));
      }
      return;
    }
    welcomePresented = true;

    const { car, index, complete } = active;
    const busy = active.busy || actionPending || locked || recording;
    const next = $("car-demo-next");
    const ready = car.ready && !car.needsRefresh;
    const paint = ready && car.step?.id === "paint";
    const title = complete ? "Your car is ready!" : car.step?.title;
    const instruction = car.prompt || "";
    $("car-demo-step").textContent = ready ? title : car.needsRefresh || !active.busy ? "Check your car in Blender" : "Opening Blender…";
    $("car-demo-instruction").textContent = ready ? instruction : car.needsRefresh || !active.busy ? "Refresh to see which parts Blender has built." : "";
    $("car-demo-repeat").hidden = !ready || complete || !instruction;
    $("car-demo-repeat").disabled = busy;
    next.hidden = !ready || complete || paint;
    next.disabled = busy || !state.connected;
    next.textContent = ready && car.step && !paint ? car.step.command : "";
    $("car-demo-colors").hidden = !paint;
    for (const button of colors) button.disabled = busy || !state.connected;
    const refresh = $("car-demo-refresh");
    refresh.hidden = ready || (!car.needsRefresh && active.busy);
    refresh.disabled = busy || !state.connected;
    $("car-demo-tip").textContent = !ready ? "" : complete
      ? "To keep building another day, choose File → Save As in Blender."
      : !state.connected ? "Waiting for Blender to reconnect…"
      : `Look in Blender as you build. You can also ${state.voice?.ready ? "say" : "type"} “${car.step.command}”.`;
    for (const [position, item] of progress.entries()) {
      item.dataset.stage = position < index ? "done" : position === index ? "current" : "next";
      if (position === index) item.setAttribute("aria-current", "step");
      else item.removeAttribute("aria-current");
    }

    const key = ready ? `${car.runId}:${index}` : "";
    if (key && key !== previousStep) {
      previousStep = key;
      status("");
      if (ownsComposer()) {
        $("prompt").value = "";
        $("car-demo-step").focus({ preventScroll: true });
        guide.feedback(instruction, { celebrate: complete });
        speak(instruction);
      }
    }
    const target = complete ? $("rivet-mascot") : paint ? $("car-demo-colors") : next;
    const wantsCue = ownsComposer() && ready && state.connected;
    highlight(wantsCue && !complete ? target : null);
    if (wantsCue && !busy) pointTo(complete ? "complete" : "build", key, target, active);
    if (!ownsComposer()) return;
    const actionable = Boolean(commandTarget()) && !busy;
    $("prompt").disabled = !actionable;
    $("prompt").placeholder = car.step && ready ? `Try “${car.step.command}”` : "Follow the build above";
    $("prompt-label").textContent = "Type the current car build action";
    $("send-prompt").disabled = !actionable || !$("prompt").value.trim();
    $("send-prompt").setAttribute("aria-label", "Send car build command");
    $("talk-button").disabled = !recording && (!actionable || !state.voice?.ready);
    $("voice-note").textContent = complete ? "Your car is an editable Blender model."
      : state.voice?.ready ? "Use Talk, type a command, or pick a button above."
      : "Use the buttons or type your command.";
  }

  async function send(payload, target = commandTarget()) {
    const active = current();
    if (!target || actionPending || !active || active.car.runId !== target.runId || active.busy || !getState().connected) return;
    cancelNarration();
    stopFlight();
    actionPending = true;
    status("Checking with Blender…");
    render();
    try {
      const result = await bridge.carDemoAction({ ...payload, ...target });
      if (!current() || current().car.runId !== target.runId) return;
      status(result.ok ? "" : result.message);
      if (!result.ok) guide.feedback(result.message, { error: !result.hint });
    } catch (error) {
      status(error.message || "Couldn’t reach Blender. Try again.");
    } finally {
      actionPending = false;
      render();
    }
  }

  $("car-demo-start").addEventListener("click", async () => {
    if (startPending) return;
    stopFlight();
    cancelNarration();
    startPending = true;
    status("");
    $("car-demo-start-error").hidden = true;
    render();
    try {
      const result = await bridge.startCarDemo();
      if (!result.ok) throw new Error(result.message);
    } catch (error) {
      const message = error.message || "Couldn’t open the car scene.";
      $("car-demo-start-error").textContent = message;
      $("car-demo-start-error").hidden = false;
      if (current()) status(message);
      guide.feedback(message, { error: true });
    } finally {
      startPending = false;
      render();
    }
  });
  $("car-demo-next").addEventListener("click", () => void send({ action: current()?.car.step?.id }));
  for (const button of colors) button.addEventListener("click", () => void send({ color: button.dataset.carColor }));
  $("car-demo-repeat").addEventListener("click", () => speak($("car-demo-instruction").textContent));
  $("car-demo-refresh").addEventListener("click", () => void send({ action: "inspect" }, { runId: current()?.car.runId }));
  function dispose() {
    stopFlight();
    unsubscribeFlight?.();
    reducedMotion.removeEventListener("change", stopFlight);
  }
  return { render, ownsComposer, commandTarget, send, stopFlight, dispose };
}
