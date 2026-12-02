"use strict";

const { randomUUID } = require("node:crypto");
const { validateConcept } = require("./concept-schema");

// A preview belongs to one generation. Only an explicit send may import it.
class StudioConcepts {
  constructor({ chatgpt, studio }) {
    if (!chatgpt || typeof chatgpt.generate !== "function") throw new Error("A ChatGPT sketch service is required.");
    if (!studio || typeof studio.action !== "function") throw new Error("A Studio controller is required.");
    this.chatgpt = chatgpt;
    this.studio = studio;
    this.listeners = new Set();
    this.snapshot = { concept: null, busy: false, error: null, canUndo: false };
    this.history = [];
    this.generation = 0;
    this.abort = null;
    this.disposed = false;
  }

  state() { return structuredClone(this.snapshot); }
  subscribe(listener) {
    if (typeof listener !== "function") throw new TypeError("Listener must be a function.");
    this.listeners.add(listener); listener(this.state());
    return () => this.listeners.delete(listener);
  }
  publish(patch) {
    if (this.disposed) return;
    this.snapshot = { ...this.snapshot, ...patch };
    const value = this.state();
    for (const listener of this.listeners) { try { listener(value); } catch {} }
  }
  cancelGeneration() {
    this.generation++;
    this.abort?.abort(); this.abort = null;
    this.chatgpt.cancelGeneration?.();
    this.publish({ busy: false });
  }
  reset() {
    this.cancelGeneration();
    this.history = [];
    this.publish({ concept: null, error: null, canUndo: false });
  }
  rememberCurrent() {
    if (!this.snapshot.concept) return;
    this.history.push(this.snapshot.concept.concept);
    if (this.history.length > 20) this.history.shift();
  }
  async generateConcept(request = {}) {
    const { brief, reference, target } = request || {};
    if (this.disposed) throw new Error("Sketch service is closed.");
    if (typeof brief !== "string" || !brief.trim() || brief.length > 2000) throw new Error("Describe a sketch in 1 to 2000 characters.");
    const scoped = Object.hasOwn(request || {}, "target");
    let current, selectedIndex;
    if (scoped) {
      if (this.snapshot.busy) throw new Error("Wait for Rivet to finish this sketch.");
      current = this.snapshot.concept;
      if (!target || typeof target !== "object" || Array.isArray(target) ||
          Object.keys(target).length !== 2 || typeof target.id !== "string" || target.id !== current?.id ||
          typeof target.partId !== "string") {
        throw new Error("That sketch preview is no longer current. Select a part again.");
      }
      selectedIndex = current.concept.parts.findIndex((part) => part.id === target.partId);
      if (selectedIndex < 0) throw new Error("That part is no longer in the sketch preview. Select a part again.");
      if (typeof this.chatgpt.refinePart !== "function") throw new Error("Part refinement is unavailable.");
    }
    this.cancelGeneration();
    const generation = this.generation;
    const abort = new AbortController(); this.abort = abort;
    this.publish({ busy: true, error: null });
    try {
      const previous = this.snapshot.concept?.concept;
      let concept;
      if (scoped) {
        const refined = await this.chatgpt.refinePart(brief.trim(), structuredClone(current.concept), target.partId, abort.signal, reference);
        const selected = validateConcept({ ...current.concept, parts: [refined] }).parts[0];
        if (selected.id !== target.partId) throw new Error("Rivet changed the selected part ID.");
        concept = validateConcept({ ...current.concept,
          parts: current.concept.parts.map((part, index) => index === selectedIndex ? selected : part) });
      } else {
        concept = validateConcept(await this.chatgpt.generate(brief.trim(), previous, abort.signal, reference));
      }
      abort.signal.throwIfAborted();
      if (generation !== this.generation) throw Object.assign(new Error("Sketch generation was superseded."), { code: "cancelled" });
      const result = { id: randomUUID(), concept };
      this.rememberCurrent();
      this.publish({ concept: result, canUndo: this.history.length > 0 });
      return structuredClone(result);
    } catch (error) {
      if (generation === this.generation && !abort.signal.aborted) this.publish({ error: "Rivet could not make a safe sketch. Try again." });
      throw error;
    } finally {
      if (generation === this.generation) { this.abort = null; this.publish({ busy: false }); }
    }
  }
  undoConcept({ id } = {}) {
    if (this.disposed) throw new Error("Sketch service is closed.");
    if (this.snapshot.busy) throw new Error("Wait for Rivet to finish this sketch.");
    if (!this.snapshot.concept || typeof id !== "string" || id !== this.snapshot.concept.id) {
      throw new Error("That sketch preview is no longer current. Try again.");
    }
    if (!this.history.length) throw new Error("There is no earlier sketch preview to restore.");
    const concept = validateConcept(this.history.pop());
    const result = { id: randomUUID(), concept };
    this.publish({ concept: result, canUndo: this.history.length > 0, error: null });
    return structuredClone(result);
  }
  async sendConcept({ id, revision } = {}) {
    if (this.disposed) throw new Error("Sketch service is closed.");
    if (this.snapshot.busy) throw new Error("Wait for Rivet to finish this sketch.");
    const current = this.snapshot.concept;
    if (!current || typeof id !== "string" || id !== current.id) throw new Error("That sketch preview is no longer current. Generate it again.");
    if (!Number.isInteger(revision) || revision < 0) throw new Error("Refresh Blender before sending the sketch.");
    // Revalidate the stored preview at the trust boundary. StudioController checks
    // Blender's current revision before dispatching the mutation.
    return this.studio.action({ kind: "import_concept", concept: validateConcept(current.concept), revision });
  }
  dispose() { this.cancelGeneration(); this.disposed = true; this.listeners.clear(); }
}

module.exports = { StudioConcepts, createStudioConcepts: (options) => new StudioConcepts(options) };
