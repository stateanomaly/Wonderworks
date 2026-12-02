(function (root) {
  "use strict";

  function resampleMono(chunks, sourceRate, targetRate) {
    if (!Array.isArray(chunks) || !chunks.length) return new Float32Array(0);
    const length = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
    const input = new Float32Array(length);
    let offset = 0;
    for (const chunk of chunks) { input.set(chunk, offset); offset += chunk.length; }
    if (sourceRate === targetRate) return input;
    const outputLength = Math.max(1, Math.floor(input.length * targetRate / sourceRate));
    const output = new Float32Array(outputLength);
    const ratio = sourceRate / targetRate;
    for (let i = 0; i < outputLength; i += 1) {
      const position = i * ratio;
      const left = Math.floor(position);
      const right = Math.min(left + 1, input.length - 1);
      const blend = position - left;
      output[i] = input[left] * (1 - blend) + input[right] * blend;
    }
    return output;
  }

  function encodeWav(samples, sampleRate) {
    const buffer = new ArrayBuffer(44 + samples.length * 2);
    const view = new DataView(buffer);
    const write = (at, value) => { for (let i = 0; i < value.length; i += 1) view.setUint8(at + i, value.charCodeAt(i)); };
    write(0, "RIFF"); view.setUint32(4, 36 + samples.length * 2, true); write(8, "WAVE");
    write(12, "fmt "); view.setUint32(16, 16, true); view.setUint16(20, 1, true);
    view.setUint16(22, 1, true); view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true);
    write(36, "data"); view.setUint32(40, samples.length * 2, true);
    let at = 44;
    for (const sample of samples) {
      const clamped = Math.max(-1, Math.min(1, sample));
      view.setInt16(at, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
      at += 2;
    }
    return buffer;
  }

  function toBase64(buffer) {
    const bytes = new Uint8Array(buffer);
    let binary = "";
    const block = 0x8000;
    for (let start = 0; start < bytes.length; start += block) {
      binary += String.fromCharCode(...bytes.subarray(start, start + block));
    }
    return root.btoa(binary);
  }

  class CaptureRecorder {
    constructor(options = {}) {
      this.maxMs = options.maxMs || 20000;
      this.targetRate = options.targetRate || 16000;
      this.onLimit = options.onLimit || null;
      this.stream = null;
      this.context = null;
      this.processor = null;
      this.source = null;
      this.chunks = [];
      this.finished = false;
      this.cancelled = false;
      this.startedAt = 0;
      this.limitTimer = 0;
    }

    async start() {
      if (this.stream) throw new Error("A recording is already in progress.");
      if (!root.navigator?.mediaDevices?.getUserMedia) throw new Error("Microphone access is not available in this window.");
      this.cancelled = false;
      const stream = await root.navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true }, video: false });
      if (this.cancelled) {
        stream.getTracks().forEach((track) => track.stop());
        throw new Error("Recording canceled.");
      }
      this.stream = stream;
      try {
        const AudioContext = root.AudioContext || root.webkitAudioContext;
        if (!AudioContext) throw new Error("Audio recording is not available in this window.");
        this.context = new AudioContext();
        this.source = this.context.createMediaStreamSource(this.stream);
        const size = 4096;
        this.processor = this.context.createScriptProcessor(size, 1, 1);
        this.chunks = [];
        this.finished = false;
        this.startedAt = Date.now();
        this.processor.onaudioprocess = (event) => {
          if (!this.finished) this.chunks.push(new Float32Array(event.inputBuffer.getChannelData(0)));
          event.outputBuffer.getChannelData(0).fill(0);
        };
        this.source.connect(this.processor);
        this.processor.connect(this.context.destination);
        this.limitTimer = root.setTimeout(() => {
          if (typeof this.onLimit === "function") this.onLimit();
          else this.stop().catch(() => {});
        }, this.maxMs);
        return true;
      } catch (error) {
        this.release();
        throw error;
      }
    }

    async stop() {
      if (!this.stream) return null;
      this.finished = true;
      const chunks = this.chunks;
      const sourceRate = this.context?.sampleRate || 48000;
      this.release();
      const samples = resampleMono(chunks, sourceRate, this.targetRate).subarray(0, Math.floor(this.targetRate * this.maxMs / 1000));
      if (!samples.length) throw new Error("No sound was recorded. Please try again.");
      return { base64: toBase64(encodeWav(samples, this.targetRate)), mime: "audio/wav", durationMs: Date.now() - this.startedAt };
    }

    cancel() {
      this.cancelled = true;
      this.finished = true;
      this.chunks = [];
      this.release();
    }

    release() {
      if (this.limitTimer) root.clearTimeout(this.limitTimer);
      this.limitTimer = 0;
      if (this.processor) { this.processor.onaudioprocess = null; try { this.processor.disconnect(); } catch {} }
      if (this.source) { try { this.source.disconnect(); } catch {} }
      if (this.stream) this.stream.getTracks().forEach((track) => { try { track.stop(); } catch {} });
      if (this.context && this.context.state !== "closed") this.context.close().catch(() => {});
      this.processor = null; this.source = null; this.stream = null; this.context = null;
    }
  }

  root.StudioAudio = { CaptureRecorder, encodeWav, resampleMono };
})(typeof window === "object" ? window : globalThis);
