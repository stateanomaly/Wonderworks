"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { once } = require("node:events");
const { EventEmitter } = require("node:events");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { StudioNarration } = require("../main/studio-narration");
const { CAR_NARRATION } = require("../main/car-demo");
const { WORKSHOP_NARRATION_LINES } = require("../main/studio-controller");

const clip = Buffer.from([0x49, 0x44, 0x33, 0x04]);
const [prompt, anotherPrompt] = WORKSHOP_NARRATION_LINES;
const mp3 = () => new Response(clip, { headers: { "content-type": "audio/mpeg" } });

async function voice(t, fetch, options = {}) {
  const userDataPath = await fs.mkdtemp(path.join(os.tmpdir(), "studio-narration-test-"));
  t.after(() => fs.rm(userDataPath, { recursive: true, force: true }));
  return new StudioNarration({ userDataPath, apiKey: "test-key", voiceId: "fixtureVoice", fetch, ...options });
}

test("only app-authored lines use ElevenLabs and successful MP3 clips are cached by voice", async (t) => {
  let requests = 0;
  const narration = await voice(t, async (url, options) => {
    requests += 1;
    assert.equal(url.href, "https://api.elevenlabs.io/v1/text-to-speech/fixtureVoice?output_format=mp3_44100_128");
    assert.equal(options.headers["xi-api-key"], "test-key");
    assert.equal(options.redirect, "error");
    assert.equal(JSON.parse(options.body).text, prompt);
    return mp3();
  });
  assert.equal(await narration.speak({ requestId: 1, text: "A child's custom command" }), null);
  assert.equal(requests, 0);
  const expected = { audio: clip.toString("base64"), mime: "audio/mpeg" };
  assert.deepEqual(await narration.speak({ requestId: 2, text: prompt }), expected);
  assert.deepEqual(await narration.speak({ requestId: 3, text: prompt }), expected);
  assert.equal(requests, 1);
});

test("missing key, provider errors and invalid voice configuration request local fallback", async (t) => {
  const unavailable = await voice(t, () => assert.fail("called without key"), { apiKey: "" });
  const failed = await voice(t, () => new Response("denied", { status: 403 }));
  const invalid = await voice(t, () => assert.fail("sent an invalid voice ID"), { voiceId: "../wrong" });
  for (const narration of [unavailable, failed, invalid]) {
    assert.equal(await narration.speak({ requestId: 1, text: prompt }), null);
  }
});

test("all car lines use the included MP3s without a provider", async (t) => {
  const carNarrationDir = path.resolve(__dirname, "../../quests/car-demo/narration");
  const narration = await voice(t, () => assert.fail("car narration must stay offline"), { apiKey: "", carNarrationDir });
  let requestId = 0;
  for (const [text, filename] of CAR_NARRATION) {
    const result = await narration.speak({ requestId: ++requestId, text });
    assert.equal(result.mime, "audio/mpeg");
    const audio = Buffer.from(result.audio, "base64");
    assert.ok(audio.length > 1024, filename);
    assert.deepEqual(audio, await fs.readFile(path.join(carNarrationDir, filename)));
  }
  const unavailable = await voice(t, () => assert.fail("a missing car recording must use local fallback"), { carNarrationDir: "missing-fixture-dir" });
  assert.equal(await unavailable.speak({ requestId: 1, text: CAR_NARRATION.keys().next().value }), null);
});

test("cancel and timeout settle pending synthesis, and an old cancellation leaves newer speech alone", async (t) => {
  const called = new EventEmitter();
  const narration = await voice(t, (_url, { signal }) => new Promise((resolve, reject) => {
    signal.addEventListener("abort", () => reject(signal.reason), { once: true });
    called.emit("request", signal, resolve);
  }), { timeoutMs: 200 });

  const firstStarted = once(called, "request");
  const first = narration.speak({ requestId: 1, text: prompt });
  const [firstSignal] = await firstStarted;
  narration.cancel(1);
  assert.equal(firstSignal.aborted, true);
  assert.equal(await first, null);

  const secondStarted = once(called, "request");
  const second = narration.speak({ requestId: 2, text: prompt });
  const [secondSignal, resolve] = await secondStarted;
  narration.cancel(1);
  assert.equal(secondSignal.aborted, false);
  resolve(mp3());
  assert.equal((await second).mime, "audio/mpeg");

  const timeout = setTimeout(() => {}, 1000);
  try {
    assert.equal(await narration.speak({ requestId: 3, text: anotherPrompt }), null);
  } finally {
    clearTimeout(timeout);
  }
});
