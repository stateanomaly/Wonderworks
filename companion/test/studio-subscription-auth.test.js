"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { createSubscriptionRuntime, parseCompletedSse, MODELS_URL, RESPONSES_URL, REALTIME_URL,
  TOKEN_URL, CLIENT_ID } = require("../main/studio-subscription-auth");

const sdp = "v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\na=mid:0\r\n";
const answer = "v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n";
const encryption = {
  id: "test-safe-storage", isAvailable: () => true,
  encrypt: (value) => Buffer.from(value).map((byte) => byte ^ 0xaa),
  decrypt: (bytes) => Buffer.from(bytes).map((byte) => byte ^ 0xaa).toString(),
};
async function directory(t) { const dir = await fs.mkdtemp(path.join(os.tmpdir(), "wonderworks-subscription-")); t.after(() => fs.rm(dir, { recursive: true, force: true })); return dir; }
async function port() { const server = http.createServer(); await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve)); const value = server.address().port; await new Promise((resolve) => server.close(resolve)); return value; }
async function callback(url, override = {}) {
  const target = new URL(url);
  const code = override.code || "code-example";
  const state = override.state || target.searchParams.get("state");
  const callbackPath = `/auth/callback?state=${encodeURIComponent(state)}&code=${encodeURIComponent(code)}`;
  return new Promise((resolve, reject) => {
    http.get({ hostname: "127.0.0.1", port: override.port, path: callbackPath,
      headers: { host: `localhost:${override.port}` } }, (response) => { response.resume(); response.on("end", () => resolve(response.statusCode)); }).on("error", reject);
  });
}
function jsonResponse(value, status = 200) { return new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json" } }); }
function fixture(t, options = {}) {
  const seen = [];
  let calls = 0;
  let refreshes = 0;
  let forceStatus = null;
  const fetchImpl = async (url, init) => {
    seen.push({ url, init });
    if (url === TOKEN_URL) {
      const body = JSON.parse(init.body);
      if (body.grant_type === "refresh_token") refreshes++;
      return jsonResponse({ access_token: body.grant_type === "refresh_token" ? "subscription-access-refreshed" : "subscription-access-initial",
        refresh_token: "subscription-refresh", id_token: "signed-id-token", expires_in: body.grant_type === "refresh_token" ? 3600 : (options.initialExpiresIn ?? 1) });
    }
    if (forceStatus) return jsonResponse({ error: "hidden upstream detail" }, forceStatus);
    if (url === MODELS_URL) return jsonResponse({ models: [
      { slug: "gpt-6-sol", display_name: "Sol", visibility: "list", supported_in_api: true },
      { slug: "gpt-6-luna", display_name: "Luna", visibility: "list", supported_in_api: true },
      { slug: "hidden", display_name: "Hidden", visibility: "hide" },
    ] });
    if (url === RESPONSES_URL && options.responsesResponse) return options.responsesResponse();
    if (url === RESPONSES_URL) return new Response(
      'data: {"type":"response.output_text.delta","delta":"{\\"version\\":1}"}\n\n' +
      'data: {"type":"response.completed","response":{"output_text":"{\\"version\\":1}"}}\n\n',
      { status: 200, headers: { "content-type": "text/event-stream" } });
    if (url === REALTIME_URL) { calls++; return new Response(answer, { status: 201, headers: { "content-type": "application/sdp", location: "/v1/realtime/calls/rtc_test" } }); }
    throw new Error(`Unexpected URL ${url}`);
  };
  const verifyIdToken = async (_token, nonce) => {
    if (nonce) assert.equal(typeof nonce, "string");
    return { sub: "user-1", nonce, email: "ada@example.test", "https://api.openai.com/auth": { chatgpt_account_id: "account-1" } };
  };
  return { seen, fetchImpl, verifyIdToken, calls: () => calls, refreshes: () => refreshes, setStatus: (status) => { forceStatus = status; } };
}

test("explicit app login stores encrypted credentials and uses one subscription for models, sketches, and Realtime", async (t) => {
  const dir = await directory(t); const callbackPort = await port(); const f = fixture(t);
  const runtime = createSubscriptionRuntime({ storageDir: dir, credentialEncryption: encryption,
    openBrowser: async (url) => {
      const auth = new URL(url);
      assert.equal(auth.origin, "https://auth.openai.com");
      assert.equal(auth.searchParams.get("client_id"), CLIENT_ID);
      assert.equal(auth.searchParams.get("code_challenge_method"), "S256");
      assert.equal(auth.searchParams.get("nonce")?.length > 20, true);
      assert.equal(await callback(url, { port: callbackPort, state: "wrong-state" }), 400);
      assert.equal(await callback(url, { port: callbackPort }), 200);
    } }, { fetchImpl: f.fetchImpl, verifyIdToken: f.verifyIdToken,
    redirectUri: `http://localhost:${callbackPort}/auth/callback` });
  assert.equal((await runtime.getSession()).status, "disconnected");
  await runtime.signIn();
  assert.equal((await runtime.getSession()).profileId, "account-1");
  assert.equal(JSON.stringify(await runtime.getSession()).includes("subscription-access"), false);
  const encrypted = await fs.readFile(path.join(dir, "subscription-credential.enc"));
  assert.equal(encrypted.includes(Buffer.from("subscription-access")), false);
  assert.equal((await runtime.listModels()).length, 2);
  const sketch = await runtime.streamResponse({ model: "gpt-6-luna", input: "rocket", instructions: "JSON only" });
  assert.equal(sketch.text, '{"version":1}');
  assert.deepEqual(await runtime.negotiateRealtime({ sdp }), { sdp: answer });
  assert.equal(f.calls(), 1);
  for (const request of f.seen.filter((item) => item.url !== TOKEN_URL)) {
    assert.equal(request.init.headers.authorization.startsWith("Bearer subscription-access"), true);
    assert.equal(request.init.headers["chatgpt-account-id"], "account-1");
    assert.equal(request.init.headers.originator, "codex_cli_rs");
    assert.equal(request.init.redirect, "error");
  }
  const sketchRequest = f.seen.find((item) => item.url === RESPONSES_URL);
  const sketchBody = JSON.parse(sketchRequest.init.body);
  assert.deepEqual({ store: sketchBody.store, stream: sketchBody.stream }, { store: false, stream: true });
  const realtimeRequest = f.seen.find((item) => item.url === REALTIME_URL);
  const realtimeBody = JSON.parse(realtimeRequest.init.body);
  assert.equal(realtimeBody.sdp, sdp);
  assert.equal(realtimeBody.session.model, "gpt-realtime-2");
  assert.deepEqual(realtimeBody.session.tools.map((tool) => tool.name), ["propose_sketch"]);
  assert.equal(realtimeRequest.url.includes("?"), false);
  assert.equal(Object.hasOwn(realtimeRequest.init.headers, "OpenAI-Alpha"), false);
  await runtime.disconnect();
  assert.equal((await runtime.getSession()).status, "disconnected");
  await assert.rejects(fs.stat(path.join(dir, "subscription-credential.enc")), { code: "ENOENT" });
});

test("no CLI credential borrowing; cancellation closes login and no plaintext file is created", async (t) => {
  const dir = await directory(t); const callbackPort = await port(); const f = fixture(t);
  let opened;
  const runtime = createSubscriptionRuntime({ storageDir: dir, credentialEncryption: encryption,
    openBrowser: async (url) => { opened = url; } }, { fetchImpl: f.fetchImpl, verifyIdToken: f.verifyIdToken,
    redirectUri: `http://localhost:${callbackPort}/auth/callback` });
  assert.equal((await runtime.getSession()).status, "disconnected");
  const pending = runtime.signIn();
  while (!opened) await new Promise((resolve) => setTimeout(resolve, 1));
  runtime.cancelSignIn();
  await assert.rejects(pending, { code: "cancelled" });
  assert.equal((await runtime.getSession()).status, "disconnected");
  assert.deepEqual(await fs.readdir(dir), []);
});

test("an already-aborted sign-in never opens the browser or callback listener", async (t) => {
  const dir = await directory(t); const callbackPort = await port(); const f = fixture(t);
  let browserOpened = false;
  const runtime = createSubscriptionRuntime({ storageDir: dir, credentialEncryption: encryption,
    openBrowser: () => { browserOpened = true; } }, { fetchImpl: f.fetchImpl,
    verifyIdToken: f.verifyIdToken, redirectUri: `http://localhost:${callbackPort}/auth/callback` });
  await assert.rejects(runtime.signIn({ signal: AbortSignal.abort() }), { code: "cancelled" });
  assert.equal(browserOpened, false);
  assert.equal((await runtime.getSession()).status, "disconnected");
});

test("refresh is serialized and account 403/429 errors stay distinct", async (t) => {
  const dir = await directory(t); const callbackPort = await port(); const f = fixture(t);
  const runtime = createSubscriptionRuntime({ storageDir: dir, credentialEncryption: encryption,
    openBrowser: (url) => callback(url, { port: callbackPort }) }, { fetchImpl: f.fetchImpl,
    verifyIdToken: f.verifyIdToken, redirectUri: `http://localhost:${callbackPort}/auth/callback`,
    now: () => Date.now() + 30 * 60_000 });
  await runtime.signIn();
  await Promise.all([runtime.listModels(), runtime.negotiateRealtime({ sdp })]);
  assert.equal(f.refreshes(), 1);
  f.setStatus(403);
  await assert.rejects(runtime.negotiateRealtime({ sdp }), { code: "account_unavailable" });
  f.setStatus(429);
  await assert.rejects(runtime.negotiateRealtime({ sdp }), { code: "quota_exhausted" });
});

test("SSE requires response.completed and refuses partial, failed, and malformed events", () => {
  assert.equal(parseCompletedSse('data: {"type":"response.output_text.delta","delta":"hello"}\n\n' +
    'data: {"type":"response.completed","response":{}}\n\n'), "hello");
  assert.throws(() => parseCompletedSse('data: {"type":"response.output_text.delta","delta":"partial"}\n\n'), { code: "stream_interrupted" });
  assert.throws(() => parseCompletedSse('data: {"type":"response.incomplete"}\n\n'), { code: "response_incomplete" });
  assert.throws(() => parseCompletedSse('data: {"type":"response.failed"}\n\n'), { code: "request_failed" });
  assert.throws(() => parseCompletedSse('data: nope\n\n'), { code: "invalid_stream" });
});

test("sketch stream resolves at response.completed even if the connection stays open", async (t) => {
  const dir = await directory(t); const callbackPort = await port();
  let cancelled = false;
  const f = fixture(t, { responsesResponse: () => new Response(new ReadableStream({
    start(controller) { controller.enqueue(Buffer.from('data: {"type":"response.completed","response":{"output_text":"{\\"version\\":1}"}}\n\n')); },
    cancel() { cancelled = true; },
  }), { status: 200, headers: { "content-type": "text/event-stream" } }) });
  const runtime = createSubscriptionRuntime({ storageDir: dir, credentialEncryption: encryption,
    openBrowser: (url) => callback(url, { port: callbackPort }) }, { fetchImpl: f.fetchImpl,
    verifyIdToken: f.verifyIdToken, redirectUri: `http://localhost:${callbackPort}/auth/callback` });
  await runtime.signIn();
  const result = await Promise.race([
    runtime.streamResponse({ model: "gpt-6-luna", input: "rocket", instructions: "JSON only" }),
    new Promise((_, reject) => setTimeout(() => reject(new Error("stream did not finish at response.completed")), 200)),
  ]);
  assert.equal(result.text, '{"version":1}');
  assert.equal(cancelled, true);
});

test("malformed sketch stream cancels its reader", async (t) => {
  const dir = await directory(t); const callbackPort = await port();
  let cancelled = false;
  const f = fixture(t, { responsesResponse: () => new Response(new ReadableStream({
    start(controller) { controller.enqueue(Buffer.from("data: not-json\n\n")); },
    cancel() { cancelled = true; },
  }), { status: 200, headers: { "content-type": "text/event-stream" } }) });
  const runtime = createSubscriptionRuntime({ storageDir: dir, credentialEncryption: encryption,
    openBrowser: (url) => callback(url, { port: callbackPort }) }, { fetchImpl: f.fetchImpl,
    verifyIdToken: f.verifyIdToken, redirectUri: `http://localhost:${callbackPort}/auth/callback` });
  await runtime.signIn();
  await assert.rejects(runtime.streamResponse({ model: "gpt-6-luna", input: "rocket", instructions: "JSON only" }), { code: "invalid_stream" });
  assert.equal(cancelled, true);
});

test("cancel during encryption cannot persist or publish a completed login", async (t) => {
  const dir = await directory(t); const callbackPort = await port(); const f = fixture(t);
  let releaseEncryption;
  let encryptionStarted;
  const enteredEncryption = new Promise((resolve) => { encryptionStarted = resolve; });
  const gate = new Promise((resolve) => { releaseEncryption = resolve; });
  const delayedEncryption = { ...encryption,
    async encrypt(value) { encryptionStarted(); await gate; return encryption.encrypt(value); } };
  const runtime = createSubscriptionRuntime({ storageDir: dir, credentialEncryption: delayedEncryption,
    openBrowser: (url) => callback(url, { port: callbackPort }) }, { fetchImpl: f.fetchImpl,
    verifyIdToken: f.verifyIdToken, redirectUri: `http://localhost:${callbackPort}/auth/callback` });
  const pending = runtime.signIn();
  await enteredEncryption;
  runtime.cancelSignIn();
  releaseEncryption();
  await assert.rejects(pending, { code: "cancelled" });
  assert.equal((await runtime.getSession()).status, "disconnected");
  await assert.rejects(fs.stat(path.join(dir, "subscription-credential.enc")), { code: "ENOENT" });
});

test("cancel after credential rename rolls back before publishing login", async (t) => {
  const dir = await directory(t); const callbackPort = await port(); const f = fixture(t);
  const originalRename = fs.rename;
  let releaseRename; let renameReached;
  const gate = new Promise((resolve) => { releaseRename = resolve; });
  const atRename = new Promise((resolve) => { renameReached = resolve; });
  let first = true;
  fs.rename = async (...args) => {
    await originalRename(...args);
    if (first && args[1].endsWith("subscription-credential.enc")) {
      first = false; renameReached(); await gate;
    }
  };
  t.after(() => { fs.rename = originalRename; });
  const runtime = createSubscriptionRuntime({ storageDir: dir, credentialEncryption: encryption,
    openBrowser: (url) => callback(url, { port: callbackPort }) }, { fetchImpl: f.fetchImpl,
    verifyIdToken: f.verifyIdToken, redirectUri: `http://localhost:${callbackPort}/auth/callback` });
  const pending = runtime.signIn();
  await atRename;
  runtime.cancelSignIn();
  releaseRename();
  await assert.rejects(pending, { code: "cancelled" });
  assert.equal((await runtime.getSession()).status, "disconnected");
  await assert.rejects(fs.stat(path.join(dir, "subscription-credential.enc")), { code: "ENOENT" });
});

test("refresh 401 retains identity but requires a new login", async (t) => {
  const dir = await directory(t); const callbackPort = await port(); const f = fixture(t);
  let clock = Date.now();
  const runtime = createSubscriptionRuntime({ storageDir: dir, credentialEncryption: encryption,
    openBrowser: (url) => callback(url, { port: callbackPort }) }, { fetchImpl: f.fetchImpl,
    verifyIdToken: f.verifyIdToken, redirectUri: `http://localhost:${callbackPort}/auth/callback`, now: () => clock });
  await runtime.signIn();
  clock += 30 * 60_000;
  f.setStatus(401);
  await assert.rejects(runtime.listModels(), { code: "reauth_required" });
  const session = await runtime.getSession();
  assert.equal(session.status, "reauth_required");
  assert.equal(session.sharing, false);
  assert.equal(session.identity.email, "ada@example.test");
  const requests = f.seen.length;
  await assert.rejects(runtime.negotiateRealtime({ sdp }), { code: "reauth_required" });
  assert.equal(f.seen.length, requests);
  assert.equal((await fs.stat(path.join(dir, "subscription-credential.enc"))).isFile(), true);
});

test("protected endpoint 401 marks the account for reconnection without retry", async (t) => {
  const dir = await directory(t); const callbackPort = await port(); const f = fixture(t, { initialExpiresIn: 3600 });
  const runtime = createSubscriptionRuntime({ storageDir: dir, credentialEncryption: encryption,
    openBrowser: (url) => callback(url, { port: callbackPort }) }, { fetchImpl: f.fetchImpl,
    verifyIdToken: f.verifyIdToken, redirectUri: `http://localhost:${callbackPort}/auth/callback` });
  await runtime.signIn();
  f.setStatus(401);
  await assert.rejects(runtime.negotiateRealtime({ sdp }), { code: "reauth_required" });
  assert.equal((await runtime.getSession()).status, "reauth_required");
  assert.equal(f.seen.filter((request) => request.url === REALTIME_URL).length, 1);
});
