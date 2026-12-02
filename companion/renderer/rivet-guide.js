const SCENE_ACTIONS = new Set([
  "start_rover", "start_creature", "configure_rover", "resize", "move", "rotate",
  "duplicate", "remove", "color", "add_shape", "undo", "redo",
]);

function sceneContents(snapshot) {
  if (!snapshot || !Array.isArray(snapshot.objects)) return null;
  return JSON.stringify({
    project: snapshot.engineering?.project || null,
    parameters: snapshot.engineering?.parameters || null,
    objects: snapshot.objects.map(({ selected, ...object }) => object),
  });
}

export function isMutationResult(result, beforeSnapshot, actionKind = "") {
  if (result?.ok !== true) return false;
  const beforeRevision = beforeSnapshot?.revision;
  const afterRevision = result.snapshot?.revision;
  if (!Number.isInteger(beforeRevision) || !Number.isInteger(afterRevision) || afterRevision <= beforeRevision) return false;
  if (actionKind) return SCENE_ACTIONS.has(actionKind);
  const beforeContents = sceneContents(beforeSnapshot);
  const afterContents = sceneContents(result.snapshot);
  return beforeContents !== null && afterContents !== null && beforeContents !== afterContents;
}

export class RivetGuide {
  constructor({ image, message, dock, Animator, mediaQuery = window.matchMedia?.("(prefers-reduced-motion: reduce)") }) {
    this.image = image;
    this.message = message;
    this.dock = dock;
    this.animator = new Animator(image);
    this.mediaQuery = mediaQuery;
    this.ready = false;
    this.disposed = false;
    this.state = "waiting";
    this.onMotionChange = () => this.syncMotion();
    this.mediaQuery?.addEventListener?.("change", this.onMotionChange);
  }

  async start() {
    this.show("waiting", "Welcome to Wonderworks. I’m Rivet. Let’s make something that works.");
    try {
      await this.animator.preload();
      if (this.disposed) return;
      this.ready = true;
      this.syncMotion(true);
    } catch {
      // The first local frame remains visible if the clip bundle cannot load.
    }
  }

  syncMotion(initial = false) {
    if (!this.ready || this.disposed) return;
    if (this.mediaQuery?.matches) {
      this.animator.stop();
      this.image.src = "./assets/rivet/idle/frame_0000.png";
      this.image.hidden = false;
      return;
    }
    if (initial) this.animator.playOnce("wave");
    this.animator.loop("idle");
  }

  show(state, text) {
    if (this.disposed) return;
    this.state = state;
    this.dock.dataset.state = state;
    this.message.textContent = String(text || "");
    if (this.ready && !this.mediaQuery?.matches) this.animator.loop("idle");
  }

  listening() { this.show("listening", "I’m listening. Press Done when you’ve finished."); }
  thinking() { this.show("thinking", "Let me work through that change…"); }
  feedback(text, { error = false, celebrate = false } = {}) {
    this.show(error ? "error" : "waiting", text || (error ? "That didn’t work. Let’s try again." : "Ready for your next idea."));
    if (celebrate && this.ready && !this.mediaQuery?.matches) {
      this.animator.playRandomSuccess();
      this.animator.loop("idle");
    }
  }

  dispose() {
    this.disposed = true;
    this.mediaQuery?.removeEventListener?.("change", this.onMotionChange);
    this.animator.stop();
  }
}
