"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");

const source = readFileSync(join(__dirname, "../renderer/studio-narration.js"), "utf8");
const modulePromise = import(`data:text/javascript;base64,${Buffer.from(source).toString("base64")}`);
const clip = { audio: "SUQz", mime: "audio/mpeg" };
const wav = "UklGRg==";

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((ok, fail) => {
    resolve = ok;
    reject = fail;
  });
  return { promise, resolve, reject };
}

async function fixture({ play = () => Promise.resolve(), ...options } = {}) {
  const { StudioNarration } = await modulePromise;
  const elements = [];
  const spoken = [];
  const events = [];
  class Audio extends EventTarget {
    constructor(src) {
      super();
      this.src = src;
      elements.push(this);
    }
    play() {
      events.push("play");
      return play();
    }
    pause() { events.push("pause"); }
    removeAttribute(name) { assert.equal(name, "src"); this.src = ""; }
    load() { events.push("load"); }
  }
  const narration = new StudioNarration({
    Audio,
    SpeechSynthesisUtterance: class { constructor(text) { this.text = text; } },
    speechSynthesis: {
      cancel() { events.push("cancel speech"); },
      speak(line) { spoken.push(line); events.push("speak"); },
    },
    ...options,
  });
  return { narration, elements, spoken, events };
}

test("plays the requested MP3 and releases it at the end", async () => {
  const requests = [];
  const f = await fixture({ request: async (value) => { requests.push(value); return clip; } });
  await f.narration.speak("Add four wheels.");
  assert.deepEqual(requests, [{ requestId: 1, text: "Add four wheels." }]);
  assert.equal(f.elements[0].src, `data:audio/mpeg;base64,${clip.audio}`);
  f.elements[0].dispatchEvent(new Event("ended"));
  assert.equal(f.elements[0].src, "");
  assert.deepEqual(f.events, ["cancel speech", "play", "pause", "load"]);
  assert.equal(f.spoken.length, 0);
});

test("falls back to system speech for missing, failed or malformed synthesis", async () => {
  for (const request of [
    undefined,
    async () => null,
    async () => { throw new Error("Timed out"); },
    async () => ({ audio: "not base64", mime: "audio/mpeg" }),
    async () => ({ audio: wav, mime: "audio/wav" }),
  ]) {
    const f = await fixture({ request });
    await f.narration.speak("Choose a color.");
    assert.equal(f.elements.length, 0);
    assert.equal(f.spoken.length, 1);
    assert.equal(f.spoken[0].text, "Choose a color.");
    assert.equal(f.spoken[0].rate, 0.94);
  }
});

test("replacing a pending line cancels its request and discards its late audio", async () => {
  const previous = deferred();
  const next = deferred();
  const ids = [];
  const canceled = [];
  const f = await fixture({
    request: ({ requestId }) => {
      ids.push(requestId);
      return ids.length === 1 ? previous.promise : next.promise;
    },
    cancelRequest: async (id) => { canceled.push(id); throw new Error("Window moved on"); },
  });
  const first = f.narration.speak("Build the body.");
  const second = f.narration.speak("Add the wheels.");
  assert.deepEqual(ids, [1, 2]);
  assert.deepEqual(canceled, [1]);
  next.resolve(clip);
  await second;
  previous.resolve(clip);
  await first;
  assert.equal(f.elements.length, 1);
  assert.equal(f.spoken.length, 0);
});

test("canceling an outstanding request also prevents a late local fallback", async () => {
  const request = deferred();
  const canceled = [];
  const f = await fixture({ request: () => request.promise, cancelRequest: (id) => canceled.push(id) });
  const pending = f.narration.speak("Choose a color.");
  f.narration.cancel();
  request.resolve(null);
  await pending;
  assert.deepEqual(canceled, [1]);
  assert.equal(f.elements.length, 0);
  assert.equal(f.spoken.length, 0);
});

test("falls back once if audio cannot start or errors after playback starts", async () => {
  const blocked = await fixture({ request: async () => clip, play: () => Promise.reject(new Error("Playback blocked")) });
  await blocked.narration.speak("Paint the body.");
  assert.equal(blocked.spoken.length, 1);
  assert.equal(blocked.elements[0].src, "");

  const broken = await fixture({ request: async () => clip });
  await broken.narration.speak("Add the headlights.");
  broken.elements[0].dispatchEvent(new Event("error"));
  broken.elements[0].dispatchEvent(new Event("error"));
  assert.equal(broken.spoken.length, 1);
  assert.equal(broken.spoken[0].text, "Add the headlights.");
  assert.deepEqual(broken.events, ["cancel speech", "play", "pause", "load", "speak"]);
});

test("replaces in-flight media with a WAV clip and ignores a stale playback failure", async () => {
  const firstPlay = deferred();
  const f = await fixture({ request: async () => clip, play: () => firstPlay.promise });
  await f.narration.speak("Build the cabin.");
  f.narration.playClip(wav, "audio/wav");
  assert.equal(f.elements[0].src, "");
  assert.equal(f.elements[1].src, `data:audio/wav;base64,${wav}`);
  f.narration.cancel();
  firstPlay.reject(new Error("Playback interrupted"));
  await firstPlay.promise.catch(() => {});
  assert.equal(f.elements[1].src, "");
  assert.deepEqual(f.spoken, []);
  assert.deepEqual(f.events, ["cancel speech", "play", "pause", "load", "cancel speech", "play", "pause", "load", "cancel speech"]);
});
