const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");

const sandbox = { globalThis: {}, Uint8Array, Float32Array, ArrayBuffer, DataView, Math, String };
vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../renderer/studio-audio.js"), "utf8"), sandbox);
const audio = sandbox.globalThis.StudioAudio;

test("resamples mono chunks to 16 kHz and preserves endpoints", () => {
  const result = audio.resampleMono([new Float32Array([0, 1, 0, -1]), new Float32Array([0, 1, 0, -1])], 48000, 16000);
  assert.equal(result.length, 2);
  assert.equal(result[0], 0);
  assert.ok(result[1] < -0.9);
});

test("writes valid mono 16-bit PCM WAV metadata and clipped samples", () => {
  const wav = audio.encodeWav(new Float32Array([-1, 0, 0.5, 1.4]), 16000);
  const view = new DataView(wav);
  const ascii = (start, size) => String.fromCharCode(...new Uint8Array(wav, start, size));
  assert.equal(ascii(0, 4), "RIFF");
  assert.equal(ascii(8, 4), "WAVE");
  assert.equal(ascii(36, 4), "data");
  assert.equal(view.getUint32(24, true), 16000);
  assert.equal(view.getUint16(22, true), 1);
  assert.equal(view.getUint16(34, true), 16);
  assert.equal(view.getInt16(44, true), -32768);
  assert.equal(view.getInt16(48, true), 16383);
  assert.equal(view.getInt16(50, true), 32767);
});
