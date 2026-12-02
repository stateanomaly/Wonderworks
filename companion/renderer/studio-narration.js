const AUDIO_TYPES = new Set(["audio/mpeg", "audio/wav"]);

export class StudioNarration {
  constructor({
    request,
    cancelRequest,
    speechSynthesis = globalThis.speechSynthesis,
    SpeechSynthesisUtterance = globalThis.SpeechSynthesisUtterance,
    Audio = globalThis.Audio,
  } = {}) {
    this.request = request;
    this.cancelRequest = cancelRequest;
    this.speechSynthesis = speechSynthesis;
    this.SpeechSynthesisUtterance = SpeechSynthesisUtterance;
    this.Audio = Audio;
    this.sequence = 0;
    this.pending = null;
    this.player = null;
  }

  async speak(text) {
    if (typeof text !== "string" || !text.trim()) return;
    this.cancel();
    if (!this.request) {
      this.speakLocally(text);
      return;
    }

    const requestId = this.sequence;
    this.pending = requestId;
    let clip;
    try {
      clip = await this.request({ requestId, text });
    } catch {
      // System speech can read the same line when synthesis is unavailable.
    }
    if (this.pending === requestId) this.pending = null;
    if (requestId === this.sequence) {
      this.startClip(clip?.audio, clip?.mime === "audio/mpeg" ? clip.mime : null, text);
    }
  }

  playClip(audio, mime, fallbackText) {
    this.cancel();
    this.startClip(audio, mime, fallbackText);
  }

  cancel() {
    this.sequence += 1;
    const requestId = this.pending;
    this.pending = null;
    if (requestId !== null && this.cancelRequest) {
      try {
        Promise.resolve(this.cancelRequest(requestId)).catch(() => {});
      } catch {
        // The renderer may already be leaving. Invalidate its reply either way.
      }
    }
    this.stopPlayer();
    this.speechSynthesis?.cancel();
  }

  startClip(audio, mime, fallbackText) {
    if (!this.Audio || !AUDIO_TYPES.has(mime) || typeof audio !== "string" ||
        audio.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(audio)) {
      this.speakLocally(fallbackText);
      return;
    }

    let element;
    try {
      element = new this.Audio(`data:${mime};base64,${audio}`);
    } catch {
      this.speakLocally(fallbackText);
      return;
    }
    const ended = () => {
      if (this.player?.element === element) this.stopPlayer();
    };
    const failed = () => {
      if (this.player?.element !== element) return;
      this.stopPlayer();
      this.speakLocally(fallbackText);
    };
    this.player = { element, ended, failed };
    element.addEventListener("ended", ended);
    element.addEventListener("error", failed);
    try {
      Promise.resolve(element.play()).catch(failed);
    } catch {
      failed();
    }
  }

  stopPlayer() {
    const player = this.player;
    if (!player) return;
    this.player = null;
    const { element, ended, failed } = player;
    element.removeEventListener("ended", ended);
    element.removeEventListener("error", failed);
    element.pause();
    element.removeAttribute("src");
    element.load();
  }

  speakLocally(text) {
    if (!text || !this.speechSynthesis || !this.SpeechSynthesisUtterance) return;
    const utterance = new this.SpeechSynthesisUtterance(String(text));
    utterance.rate = 0.94;
    this.speechSynthesis.speak(utterance);
  }
}
