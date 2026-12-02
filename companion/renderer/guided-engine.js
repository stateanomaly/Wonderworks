export function startEngineAfterEntrance({
  engine,
  mascot,
  entranceRect,
  playWelcome,
  stopWelcome,
  scheduleTimeout = globalThis.setTimeout,
  cancelTimeout = globalThis.clearTimeout,
  welcomeTimeoutMs = 16000,
}) {
  let engineStarted = false;
  const startEngine = () => {
    if (engineStarted) {
      return;
    }
    engineStarted = true;
    engine.start();
  };

  const releaseEntrance = () => {
    if (!mascot.finishEntranceToGuide()) {
      startEngine();
    }
  };

  const playWelcomeAndRelease = () => {
    if (typeof playWelcome !== "function") {
      releaseEntrance();
      return;
    }

    let welcome = null;
    try {
      welcome = playWelcome();
    } catch {
      releaseEntrance();
      return;
    }
    if (!welcome || typeof welcome.addEventListener !== "function") {
      releaseEntrance();
      return;
    }

    let settled = false;
    let timeoutId;
    const finish = ({ stop = false } = {}) => {
      if (settled) {
        return;
      }
      settled = true;
      welcome.removeEventListener?.("ended", onEnded);
      welcome.removeEventListener?.("error", onError);
      if (timeoutId !== undefined) {
        cancelTimeout(timeoutId);
      }
      if (stop) {
        stopWelcome?.();
      }
      releaseEntrance();
    };
    const onEnded = () => finish();
    const onError = () => finish({ stop: true });

    welcome.addEventListener("ended", onEnded, { once: true });
    welcome.addEventListener("error", onError, { once: true });
    timeoutId = scheduleTimeout(() => finish({ stop: true }), welcomeTimeoutMs);
    if (welcome.ended) {
      finish();
    }
  };

  const didStartEntrance = mascot.startEntrance(entranceRect, {
    onSpeechStart: playWelcomeAndRelease,
    onComplete: startEngine,
  });
  if (!didStartEntrance) {
    startEngine();
  }
}

export class StepVerificationBuffer {
  constructor() {
    this.engine = null;
    this.pendingStepIds = [];
  }

  verify(stepId) {
    if (!stepId) {
      return false;
    }
    if (!this.engine) {
      this.pendingStepIds.push(stepId);
      return true;
    }
    return this.engine.onStepVerified(stepId);
  }

  attach(engine) {
    this.engine = engine || null;
    if (!this.engine) {
      return;
    }
    const pendingStepIds = this.pendingStepIds;
    this.pendingStepIds = [];
    for (const stepId of pendingStepIds) {
      this.engine.onStepVerified(stepId);
    }
  }
}

export class GuidedEngine {
  constructor(quest, callbacks = {}) {
    this.quest = quest || {};
    this.steps = Array.isArray(this.quest.steps) ? this.quest.steps : [];
    this.callbacks = callbacks;
    this.currentIndex = 0;
    this.state = "idle";
    this.verifiedStepIds = new Set();
  }

  start() {
    this.currentIndex = 0;
    while (this.verifiedStepIds.has(this.currentStep()?.id)) {
      this.currentIndex += 1;
    }
    if (!this.steps.length) {
      this.state = "complete";
      this.callbacks.onWin?.({ quest: this.quest, elapsedSeconds: 0 });
      return;
    }
    if (this.currentIndex >= this.steps.length) {
      this.state = "complete";
      this.callbacks.onWin?.({ quest: this.quest, elapsedSeconds: 0 });
      return;
    }
    this.state = "running";
    this.emitStep();
  }

  currentStep() {
    return this.steps[this.currentIndex] || null;
  }

  onStepVerified(stepId) {
    if (this.state === "idle") {
      if (!this.steps.some((step) => step.id === stepId)) {
        return false;
      }
      this.verifiedStepIds.add(stepId);
      return true;
    }
    if (this.state !== "running") {
      return false;
    }
    const step = this.currentStep();
    if (!step || step.id !== stepId) {
      return false;
    }

    const finishedIndex = this.currentIndex;
    this.callbacks.onCorrect?.({
      quest: this.quest,
      step,
      stepIndex: finishedIndex,
    });

    this.verifiedStepIds.add(stepId);
    this.currentIndex += 1;
    while (this.verifiedStepIds.has(this.currentStep()?.id)) {
      this.currentIndex += 1;
    }
    if (this.currentIndex >= this.steps.length) {
      this.state = "complete";
      this.callbacks.onWin?.({
        quest: this.quest,
        elapsedSeconds: 0,
      });
      return true;
    }

    this.emitStep();
    return true;
  }

  emitStep() {
    const step = this.currentStep();
    if (!step) {
      return;
    }
    this.callbacks.onStep?.({
      quest: this.quest,
      step,
      stepIndex: this.currentIndex,
      totalSteps: this.steps.length,
    });
  }
}
