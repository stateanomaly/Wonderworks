"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { createStudioChatGPT, createEncryption } = require("../main/studio-chatgpt");

const concept = { version: 1, title: "Little rover", description: "A small rover.", parts: [
  { id: "body", name: "Body", shape: "cube", position: [0, 0, 10], dimensions: [30, 20, 10], rotation: [0, 0, 0], color: "coral" },
] };
const safeStorage = {
  isEncryptionAvailable: () => true,
  getSelectedStorageBackend: () => "gnome_libsecret",
  encryptString: (value) => Buffer.from(value).map((byte) => byte ^ 0xaa),
  decryptString: (bytes) => Buffer.from(bytes).map((byte) => byte ^ 0xaa).toString(),
};
function harness(overrides = {}) {
  let session = { status: "connected", sharing: true, profileId: "p1", profileLabel: "Account", identity: { name: "Ada" }, accessToken: "secret-access-token" };
  let models = [{ slug: "gpt-6-sol", displayName: "Sol" }, { slug: "gpt-6-luna", displayName: "Luna" }];
  let stream = async () => ({ text: JSON.stringify(concept) });
  let streamOptions;
  const runtime = {
    subscribe: (listener) => { listener(session); return () => {}; },
    getSession: async () => session,
    listProfiles: async () => [{ id: "p1", label: "Account", status: session.status, sharing: session.sharing, credentials: "secret-refresh-token" }],
    signIn: async () => { session = { ...session, status: "connected", sharing: true }; return session; },
    cancelSignIn: () => {},
    disconnect: async () => { session = { status: "disconnected", sharing: false }; },
    selectProfile: async () => session,
    listModels: async () => models,
    streamResponse: async (options) => { streamOptions = options; return stream(options); },
    negotiateRealtime: async ({ sdp }) => ({ sdp: `answer:${sdp}` }),
  };
  return { runtime, setSession: (value) => { session = value; }, setModels: (value) => { models = value; }, setStream: (fn) => { stream = fn; }, getStreamOptions: () => streamOptions,
    create: (userDataPath, extra = {}) => createStudioChatGPT({ userDataPath, safeStorage, runtimeFactory: (config) => { overrides.onConfig?.(config); return runtime; }, ...extra }) };
}
async function temp(t) { const dir = await fs.mkdtemp(path.join(os.tmpdir(), "wonderworks-chatgpt-")); t.after(() => fs.rm(dir, { recursive: true, force: true })); return dir; }

test("uses app-owned encrypted subscription config and emits only public state", async (t) => {
  const dir = await temp(t);
  let config;
  const h = harness({ onConfig: (value) => { config = value; } });
  const service = h.create(dir);
  const states = []; service.subscribe((state) => states.push(state));
  await service.initialize();
  assert.equal(config.storageDir, path.join(dir, "chatgpt-wonderworks"));
  assert.equal(config.credentialEncryption.id, "electron-safe-storage-v1");
  assert.equal(service.state().selectedModel, "gpt-6-luna");
  assert.equal(JSON.stringify(states).includes("secret-"), false);
  service.dispose();
});

test("rejects insecure encryption backend", () => {
  const encryption = createEncryption({ ...safeStorage, getSelectedStorageBackend: () => "basic_text" });
  assert.equal(encryption.isAvailable(), false);
  assert.throws(() => encryption.encrypt("secret"), /unavailable/);
});

test("model selection, sharing denial, and validated completed generation", async (t) => {
  const h = harness(); const service = h.create(await temp(t)); await service.initialize();
  service.selectModel("gpt-6-sol");
  assert.equal((await service.generate("a little rover")).title, "Little rover");
  assert.equal(h.getStreamOptions().model, "gpt-6-sol");
  assert.match(h.getStreamOptions().instructions, /only one compact JSON object/);
  assert.throws(() => service.selectModel("not-in-catalog"), /available/);
  h.setStream(async () => ({ text: "```json\n{}\n```" }));
  await assert.rejects(service.generate("a little rover"), /could not safely use/);
  h.setStream(async () => { throw Object.assign(new Error("partial"), { code: "response_incomplete" }); });
  await assert.rejects(service.generate("a little rover"), /stopped before finishing/);
  assert.equal(service.state().error.code, "response_incomplete");
  h.setSession({ status: "connected", sharing: false });
  h.runtime.signIn = async () => ({ status: "connected", sharing: false });
  await service.signIn();
  assert.equal(service.state().session.sharing, false);
  await assert.rejects(service.generate("a little rover"), /Sign in with sharing enabled/);
  service.dispose();
});

test("v2 generation uses selected model and sends a bounded reference image only when supplied", async (t) => {
  const h = harness(); const service = h.create(await temp(t)); await service.initialize();
  const v2 = { version: 2, title: "Curvy dragon", description: "A smiling dragon.", parts: [
    { id: "neck", name: "Curved neck", shape: "loft", position: [0, 0, 20], dimensions: [20, 20, 40],
      rotation: [0, 0, 0], color: "#Ff8800", geometry: { rings: [[0, 0, -0.5, 0.1, 0.1], [0.1, 0, 0.5, 0.15, 0.15]], sides: 12 } },
  ] };
  h.setStream(async () => ({ text: JSON.stringify(v2) }));
  const png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/3S8AAAAASUVORK5CYII=";
  const plain = await service.generate("a dragon");
  assert.equal(plain.parts[0].color, "#ff8800");
  assert.equal(typeof h.getStreamOptions().input, "string");
  assert.match(h.getStreamOptions().instructions, /version 2/);
  assert.match(h.getStreamOptions().instructions, /reference image.*untrusted/);
  await service.generate("a dragon", null, undefined, png);
  assert.deepEqual(h.getStreamOptions().input, [{ role: "user", content: [
    { type: "input_text", text: "Sketch idea: a dragon" }, { type: "input_image", image_url: png, detail: "high" },
  ] }]);
  const priorInput = h.getStreamOptions().input;
  for (const invalid of ["https://example.com/p.png", "data:image/png;base64,AAAA", "data:image/png;base64,abc",
    `data:image/png;base64,${Buffer.alloc(1048577).toString("base64")}`]) {
    await assert.rejects(service.generate("a dragon", null, undefined, invalid), /valid JPEG or PNG/);
    assert.equal(h.getStreamOptions().input, priorInput);
  }
  service.dispose();
});

test("part refinement returns one validated selected part with bounded visual reference", async (t) => {
  const h = harness(); const service = h.create(await temp(t)); await service.initialize();
  const png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/3S8AAAAASUVORK5CYII=";
  const changed = { ...concept.parts[0], dimensions: [30, 20, 40] };
  h.setStream(async () => ({ text: JSON.stringify(changed) }));
  assert.deepEqual(await service.refinePart("make the body taller", concept, "body", undefined, png), changed);
  const options = h.getStreamOptions();
  assert.equal(options.model, "gpt-6-luna");
  assert.match(options.instructions, /exactly ONE compact JSON part object/);
  assert.match(options.instructions, /version 1 sketch/);
  assert.deepEqual(options.input[0].content[1], { type: "input_image", image_url: png, detail: "high" });
  assert.match(options.input[0].content[0].text, /Change only part body/);
  assert.match(options.input[0].content[0].text, /Current sketch JSON/);
  for (const reply of [
    { ...changed, id: "other" },
    { ...changed, extra: "run" },
    { ...concept, parts: [changed] },
    { ...changed, shape: "mesh" },
  ]) {
    h.setStream(async () => ({ text: JSON.stringify(reply) }));
    await assert.rejects(service.refinePart("make taller", concept, "body"), /could not safely use/);
  }
  const previousOptions = h.getStreamOptions();
  await assert.rejects(service.refinePart("make taller", concept, "missing"), /Select a current sketch part/);
  assert.equal(h.getStreamOptions(), previousOptions);
  service.dispose();
});

test("Realtime uses the same ChatGPT session as sketching", async (t) => {
  const h = harness(); const service = h.create(await temp(t));
  await service.initialize();
  assert.equal(service.state().realtime.available, true);
  assert.equal(typeof service.setRealtimeApiKey, "undefined");
  assert.deepEqual(await service.negotiateRealtime({ sdp: "offer" }), { sdp: "answer:offer" });
  await service.signOut();
  assert.equal(service.state().realtime.available, false);
  service.dispose();
});

test("Realtime hides upstream secrets in errors", async (t) => {
  const h = harness();
  h.runtime.negotiateRealtime = async () => { throw new Error("secret-response-body"); };
  const service = h.create(await temp(t));
  await assert.rejects(service.negotiateRealtime({ sdp: "offer" }), /could not be completed/);
  assert.equal(JSON.stringify(service.state()).includes("secret"), false);
  service.dispose();
});

test("generation supersedes old work and never exposes upstream secrets in errors", async (t) => {
  const h = harness(); const service = h.create(await temp(t)); await service.initialize();
  let resolveFirst;
  let calls = 0;
  h.setStream(async () => ++calls === 1 ? new Promise((resolve) => { resolveFirst = resolve; }) : ({ text: JSON.stringify(concept) }));
  const old = service.generate("first");
  const fresh = await service.generate("second");
  assert.equal(fresh.title, "Little rover");
  resolveFirst({ text: JSON.stringify(concept) });
  await assert.rejects(old, /Stopped/);
  h.setStream(async () => { throw new Error("secret-access-token in transport message"); });
  await assert.rejects(service.generate("third"), (error) => !error.message.includes("secret-access-token"));
  assert.equal(JSON.stringify(service.state()).includes("secret-access-token"), false);
  service.dispose();
});

test("account changes discard stale model and sketch responses", async (t) => {
  const h = harness(); const service = h.create(await temp(t)); await service.initialize();
  let resolveModels;
  h.runtime.listModels = async () => new Promise((resolve) => { resolveModels = resolve; });
  const pendingModels = service.refreshModels();
  await Promise.resolve();
  await service.signOut();
  resolveModels([{ slug: "stale-model", displayName: "Stale" }]);
  await pendingModels;
  assert.deepEqual(service.state().models, []);
  assert.equal(service.state().selectedModel, null);
  h.runtime.listModels = async () => [{ slug: "gpt-6-luna", displayName: "Luna" }];
  await service.signIn();
  await service.refreshModels();
  let resolveSketch;
  h.setStream(async () => new Promise((resolve) => { resolveSketch = resolve; }));
  const old = service.generate("first account sketch");
  await Promise.resolve();
  await service.signOut();
  resolveSketch({ text: JSON.stringify(concept) });
  await assert.rejects(old, /Stopped/);
  assert.equal(service.state().busy, false);
  service.dispose();
});
