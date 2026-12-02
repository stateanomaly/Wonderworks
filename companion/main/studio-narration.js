"use strict";

const { ElevenLabsTts } = require("./tts");
const fs = require("node:fs/promises");
const path = require("node:path");
const { CAR_NARRATION } = require("./car-demo");
const { WORKSHOP_NARRATION_LINES } = require("./studio-controller");

// Other replies can contain workshop text, so only app-authored lines use ElevenLabs.
const NARRATION_LINES = new Set(WORKSHOP_NARRATION_LINES);

class StudioNarration {
  constructor({ apiKey, voiceId, userDataPath, carNarrationDir, fetch, timeoutMs = 3000 }) {
    this.provider = apiKey ? new ElevenLabsTts({ apiKey, userDataPath, fetch }) : null;
    this.voiceId = voiceId;
    this.carNarrationDir = carNarrationDir;
    this.timeoutMs = timeoutMs;
    this.pending = null;
  }

  async speak({ requestId, text } = {}) {
    if (!Number.isSafeInteger(requestId) || requestId < 1) return null;
    const clip = CAR_NARRATION.get(text);
    if (clip ? !this.carNarrationDir : !this.provider || !NARRATION_LINES.has(text)) return null;
    this.cancel();
    const controller = new AbortController();
    this.pending = { requestId, controller };
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(this.timeoutMs)]);
    try {
      const audio = clip
        ? await fs.readFile(path.join(this.carNarrationDir, clip), { signal })
        : (await this.provider.synthesize({ voiceId: this.voiceId, text, signal })).audio;
      signal.throwIfAborted();
      return audio.length ? { audio: audio.toString("base64"), mime: "audio/mpeg" } : null;
    } catch {
      return null;
    } finally {
      if (this.pending?.controller === controller) this.pending = null;
    }
  }

  cancel(requestId) {
    if (this.pending && (requestId === undefined || requestId === this.pending.requestId)) {
      this.pending.controller.abort();
      this.pending = null;
    }
  }
}

module.exports = { StudioNarration };
