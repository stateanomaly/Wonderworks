"use strict";

// Experimental Codex subscription transport. It is intentionally independent
// of the older CUA provider and never reads Codex CLI credential files.
const crypto = require("node:crypto");
const fs = require("node:fs/promises");
const http = require("node:http");
const path = require("node:path");

const CLIENT_ID = "app_EMoamEEZ73f0CkXaXp7hrann";
const AUTHORIZE_URL = "https://auth.openai.com/oauth/authorize";
const TOKEN_URL = "https://auth.openai.com/oauth/token";
const ISSUER = "https://auth.openai.com";
const REDIRECT_URI = "http://localhost:1455/auth/callback";
const MODELS_URL = "https://chatgpt.com/backend-api/codex/models?client_version=0.160.0";
const RESPONSES_URL = "https://chatgpt.com/backend-api/codex/responses";
const REALTIME_URL = "https://chatgpt.com/backend-api/codex/realtime/calls";
const CREDENTIAL_FILE = "subscription-credential.enc";
const MAX_SDP = 65536;

const problem = (code, message) => Object.assign(new Error(message), { code });
const b64url = (bytes) => Buffer.from(bytes).toString("base64url");
const jsonHeaders = { "content-type": "application/json", accept: "application/json" };

function validateSdp(sdp) {
  if (typeof sdp !== "string" || sdp.length < 20 || Buffer.byteLength(sdp) > MAX_SDP ||
      !sdp.startsWith("v=0\r\n") || !sdp.includes("\r\nm=audio ") || sdp.includes("\u0000")) {
    throw problem("invalid_sdp", "The voice connection offer was invalid.");
  }
}

function httpError(status) {
  if (status === 401) return problem("reauth_required", "ChatGPT sign-in expired. Sign in again.");
  if (status === 403) return problem("account_unavailable", "This ChatGPT account cannot use this subscription feature right now.");
  if (status === 429) return problem("quota_exhausted", "This ChatGPT account has reached its usage limit. Try again later.");
  return problem("service_unavailable", "ChatGPT could not complete the request. Try again later.");
}

async function privateDirectory(directory) {
  const stat = await fs.lstat(directory);
  if (!stat.isDirectory() || stat.isSymbolicLink() || (stat.mode & 0o077) ||
      (typeof process.getuid === "function" && stat.uid !== process.getuid())) throw problem("storage_unsafe", "Credential storage is not private.");
}

function publicSession(record, status = record ? "connected" : "disconnected") {
  return record ? {
    status, sharing: status === "connected", profileId: record.accountId,
    profileLabel: record.identity.email || record.identity.name || "ChatGPT account",
    identity: { ...record.identity },
  } : { status, sharing: false };
}

async function defaultVerifyIdToken(token, nonce) {
  const { createRemoteJWKSet, jwtVerify } = await import("jose");
  const jwks = createRemoteJWKSet(new URL(`${ISSUER}/.well-known/jwks.json`));
  const { payload } = await jwtVerify(token, jwks, {
    issuer: ISSUER, audience: CLIENT_ID, clockTolerance: "30s",
  });
  if (nonce && payload.nonce !== nonce) throw problem("identity_invalid", "ChatGPT sign-in identity could not be verified.");
  return payload;
}

function identityFromPayload(payload) {
  const accountId = payload?.["https://api.openai.com/auth"]?.chatgpt_account_id;
  if (typeof payload?.sub !== "string" || !payload.sub || typeof accountId !== "string" || !accountId) {
    throw problem("identity_invalid", "ChatGPT sign-in identity could not be verified.");
  }
  const identity = {
    ...(typeof payload.name === "string" ? { name: payload.name.slice(0, 200) } : {}),
    ...(typeof payload.email === "string" ? { email: payload.email.slice(0, 320) } : {}),
  };
  return { accountId, subject: payload.sub, identity };
}

function expiryFromToken(body, now = Date.now) {
  if (Number.isFinite(body?.expires_in) && body.expires_in > 0) return now() + Math.min(body.expires_in, 86400) * 1000;
  try {
    const payload = JSON.parse(Buffer.from(body.access_token.split(".")[1], "base64url"));
    if (Number.isFinite(payload.exp)) return payload.exp * 1000;
  } catch {}
  return now() + 30 * 60_000;
}

async function boundedText(response, maxBytes = 1024 * 1024) {
  const reader = response.body?.getReader?.();
  if (!reader) {
    const text = await response.text();
    if (Buffer.byteLength(text) > maxBytes) throw problem("response_too_large", "ChatGPT returned too much data.");
    return text;
  }
  const chunks = []; let size = 0;
  let finished = false;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) throw problem("response_too_large", "ChatGPT returned too much data.");
      chunks.push(value);
    }
    finished = true;
  } finally {
    if (!finished) { try { await reader.cancel(); } catch {} }
    reader.releaseLock();
  }
  return Buffer.concat(chunks).toString("utf8");
}

function responseOutputText(response) {
  if (typeof response?.output_text === "string") return response.output_text;
  const output = Array.isArray(response?.output) ? response.output : [];
  return output.flatMap((item) => Array.isArray(item?.content) ? item.content : [])
    .filter((part) => part?.type === "output_text" && typeof part.text === "string")
    .map((part) => part.text).join("");
}

function handleSseBlock(block, progress, onDelta) {
  const data = block.split("\n").filter((line) => line.startsWith("data:")).map((line) => line.slice(5).trimStart()).join("\n");
  if (!data || data === "[DONE]") return false;
  let event;
  try { event = JSON.parse(data); } catch { throw problem("invalid_stream", "ChatGPT returned an invalid sketch response."); }
  if (event.type === "response.output_text.delta" && typeof event.delta === "string") {
    progress.delta += event.delta;
    if (progress.delta.length > 65536) throw problem("response_too_large", "ChatGPT returned too much sketch text.");
    onDelta?.(event.delta);
  } else if (event.type === "response.failed" || event.type === "error") {
    throw problem("request_failed", "ChatGPT could not complete the sketch.");
  } else if (event.type === "response.incomplete") {
    throw problem("response_incomplete", "ChatGPT stopped before finishing the sketch.");
  } else if (event.type === "response.completed") {
    progress.text = responseOutputText(event.response) || progress.delta;
    if (!progress.text || progress.text.length > 65536) throw problem("invalid_stream", "ChatGPT returned an invalid sketch response.");
    return true;
  }
  return false;
}

function parseCompletedSse(raw, onDelta) {
  const progress = { delta: "", text: "" };
  for (const block of raw.replace(/\r\n/g, "\n").split(/\n\n+/)) {
    if (handleSseBlock(block, progress, onDelta)) return progress.text;
  }
  throw problem("stream_interrupted", "The sketch response ended before completion.");
}

async function streamCompletedSse(response, signal, onDelta) {
  const reader = response.body?.getReader?.();
  if (!reader) return parseCompletedSse(await boundedText(response, 1024 * 1024), onDelta);
  const decoder = new TextDecoder();
  const progress = { delta: "", text: "" };
  let buffer = ""; let bytes = 0;
  const read = () => new Promise((resolve, reject) => {
    const aborted = () => { reader.cancel().catch(() => {}); reject(signal.reason || problem("cancelled", "The sketch was stopped.")); };
    if (signal?.aborted) return aborted();
    signal?.addEventListener("abort", aborted, { once: true });
    reader.read().then(resolve, reject).finally(() => signal?.removeEventListener("abort", aborted));
  });
  try {
    while (true) {
      const { done, value } = await read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > 1024 * 1024) throw problem("response_too_large", "ChatGPT returned too much data.");
      buffer = (buffer + decoder.decode(value, { stream: true })).replace(/\r\n/g, "\n");
      let boundary;
      while ((boundary = buffer.indexOf("\n\n")) !== -1) {
        const block = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);
        if (handleSseBlock(block, progress, onDelta)) {
          await reader.cancel();
          return progress.text;
        }
      }
    }
    throw problem("stream_interrupted", "The sketch response ended before completion.");
  } finally {
    try { await reader.cancel(); } catch {}
    reader.releaseLock();
  }
}

function createSubscriptionRuntime(config, { fetchImpl = globalThis.fetch, verifyIdToken = defaultVerifyIdToken,
  redirectUri = REDIRECT_URI, now = Date.now } = {}) {
  if (!config?.storageDir || !path.isAbsolute(config.storageDir) || !config.credentialEncryption || typeof config.openBrowser !== "function") {
    throw problem("invalid_config", "ChatGPT sign-in is not configured.");
  }
  if (typeof fetchImpl !== "function") throw problem("invalid_config", "Network access is unavailable.");
  const credentialPath = path.join(config.storageDir, CREDENTIAL_FILE);
  const listeners = new Set();
  let record = null;
  let loaded = false;
  let loadPromise = null;
  let pendingSignIn = null;
  let refreshPromise = null;
  let mutation = Promise.resolve();
  let epoch = 0;
  let session = publicSession(null);
  const snapshot = () => structuredClone(session);
  const publish = (value) => { session = value; for (const listener of listeners) { try { listener(snapshot()); } catch {} } return snapshot(); };
  const markReauth = () => { if (record) publish(publicSession(record, "reauth_required")); };
  const withMutation = (operation) => {
    const result = mutation.then(operation);
    mutation = result.catch(() => {});
    return result;
  };

  async function load() {
    if (loaded) return;
    if (loadPromise) return loadPromise;
    loadPromise = (async () => {
      try {
        await privateDirectory(config.storageDir);
        const stat = await fs.lstat(credentialPath);
        if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || (stat.mode & 0o077) ||
            (typeof process.getuid === "function" && stat.uid !== process.getuid())) throw problem("storage_unsafe", "Credential storage is not private.");
        const bytes = await fs.readFile(credentialPath);
        if (!bytes.length || bytes.length > 65536) throw problem("storage_invalid", "Saved ChatGPT connection is invalid.");
        if (!await config.credentialEncryption.isAvailable()) throw problem("storage_encryption_unavailable", "Secure credential storage is unavailable.");
        const candidate = JSON.parse(await config.credentialEncryption.decrypt(bytes));
        if (candidate?.version !== 1 || typeof candidate.accessToken !== "string" ||
            typeof candidate.refreshToken !== "string" || typeof candidate.accountId !== "string" ||
            typeof candidate.subject !== "string" || !Number.isFinite(candidate.expiresAt) ||
            !candidate.identity || typeof candidate.identity !== "object") throw problem("storage_invalid", "Saved ChatGPT connection is invalid.");
        record = candidate;
        publish(publicSession(record));
      } catch (error) {
        if (error?.code !== "ENOENT") throw error;
      }
      loaded = true;
    })();
    try { await loadPromise; } finally { loadPromise = null; }
  }

  async function save(next, expectedEpoch = epoch, signal) { return withMutation(async () => {
    if (expectedEpoch !== epoch) throw problem("cancelled", "The connection changed.");
    signal?.throwIfAborted();
    if (!await config.credentialEncryption.isAvailable()) throw problem("storage_encryption_unavailable", "Secure credential storage is unavailable.");
    const bytes = Buffer.from(await config.credentialEncryption.encrypt(JSON.stringify(next)));
    signal?.throwIfAborted();
    await fs.mkdir(config.storageDir, { recursive: true, mode: 0o700 });
    await privateDirectory(config.storageDir);
    let priorBytes = null;
    try { priorBytes = await fs.readFile(credentialPath); }
    catch (error) { if (error?.code !== "ENOENT") throw error; }
    const temp = path.join(config.storageDir, `${CREDENTIAL_FILE}.${crypto.randomUUID()}.tmp`);
    let committed = false;
    try {
      await fs.writeFile(temp, bytes, { mode: 0o600, flag: "wx" });
      if (expectedEpoch !== epoch) throw problem("cancelled", "The connection changed.");
      signal?.throwIfAborted();
      await fs.rename(temp, credentialPath);
      committed = true;
    } finally { await fs.rm(temp, { force: true }).catch(() => {}); }
    if (expectedEpoch !== epoch || signal?.aborted) {
      if (committed) {
        if (priorBytes) {
          const rollback = path.join(config.storageDir, `${CREDENTIAL_FILE}.${crypto.randomUUID()}.rollback`);
          try { await fs.writeFile(rollback, priorBytes, { mode: 0o600, flag: "wx" }); await fs.rename(rollback, credentialPath); }
          finally { await fs.rm(rollback, { force: true }).catch(() => {}); }
        } else await fs.rm(credentialPath, { force: true });
      }
      throw problem("cancelled", "The connection changed.");
    }
    record = next;
    publish(publicSession(record));
  }); }

  async function tokenRequest(body, signal) {
    const response = await fetchImpl(TOKEN_URL, { method: "POST", headers: jsonHeaders, body: JSON.stringify(body), redirect: "error", signal });
    if (!response.ok) throw httpError(response.status);
    let data;
    try { data = JSON.parse(await boundedText(response, 32768)); } catch { throw problem("invalid_token_response", "ChatGPT sign-in returned an invalid response."); }
    if (typeof data.access_token !== "string" || !data.access_token ||
        (data.refresh_token !== undefined && typeof data.refresh_token !== "string") ||
        (data.id_token !== undefined && typeof data.id_token !== "string")) throw problem("invalid_token_response", "ChatGPT sign-in returned an invalid response.");
    return data;
  }

  async function credentials(signal) {
    signal?.throwIfAborted();
    await load();
    signal?.throwIfAborted();
    if (!record) throw problem("sign_in_required", "Sign in with ChatGPT to continue.");
    if (session.status === "reauth_required") throw problem("reauth_required", "ChatGPT sign-in expired. Sign in again.");
    if (record.expiresAt > now() + 60_000) return { ...record };
    if (!refreshPromise) {
      const refreshEpoch = epoch;
      const previous = { ...record };
      refreshPromise = (async () => {
        const data = await tokenRequest({ grant_type: "refresh_token", refresh_token: previous.refreshToken,
          client_id: CLIENT_ID, scope: "openid profile email offline_access" }, AbortSignal.timeout(30000));
        let identity = { accountId: previous.accountId, subject: previous.subject, identity: previous.identity };
        if (data.id_token) identity = identityFromPayload(await verifyIdToken(data.id_token));
        if (identity.accountId !== previous.accountId || identity.subject !== previous.subject || refreshEpoch !== epoch) {
          throw problem("account_mismatch", "ChatGPT returned a different account. Sign in again.");
        }
        await save({ version: 1, ...identity, accessToken: data.access_token,
          refreshToken: data.refresh_token || previous.refreshToken, expiresAt: expiryFromToken(data, now) }, refreshEpoch);
      })().finally(() => { refreshPromise = null; });
    }
    try { await refreshPromise; }
    catch (error) { if (error?.code === "reauth_required") markReauth(); throw error; }
    signal?.throwIfAborted();
    return { ...record };
  }

  async function waitForCode(state, signal) {
    signal.throwIfAborted();
    const target = new URL(redirectUri);
    if (target.protocol !== "http:" || target.hostname !== "localhost" || !Number.isInteger(Number(target.port))) throw problem("invalid_config", "Invalid ChatGPT callback.");
    const server = http.createServer();
    const codePromise = new Promise((resolve, reject) => {
      let finished = false;
      const done = (error, code) => {
        if (finished) return;
        finished = true; signal.removeEventListener("abort", aborted); server.close();
        if (error) reject(error); else resolve(code);
      };
      const aborted = () => done(problem("cancelled", "ChatGPT sign-in was cancelled."));
      signal.addEventListener("abort", aborted, { once: true });
      if (signal.aborted) return aborted();
      server.on("error", () => done(problem("callback_unavailable", "The ChatGPT sign-in callback could not start.")));
      server.on("request", (request, response) => {
        const finishResponse = (status, message) => { response.writeHead(status, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" }); response.end(message); };
        if (request.method !== "GET" || request.headers.host !== target.host) { finishResponse(400, "Invalid callback."); return; }
        const url = new URL(request.url, redirectUri);
        if (url.pathname !== target.pathname || url.searchParams.get("state") !== state) { finishResponse(400, "Invalid callback."); return; }
        if (url.searchParams.has("error")) { finishResponse(400, "ChatGPT sign-in was declined."); done(problem("sign_in_denied", "ChatGPT sign-in was declined.")); return; }
        const code = url.searchParams.get("code");
        if (!code || code.length > 4096) { finishResponse(400, "Missing sign-in code."); return; }
        finishResponse(200, "Signed in. You can close this tab."); done(null, code);
      });
    });
    codePromise.catch(() => {});
    await new Promise((resolve, reject) => {
      const cleanup = () => { server.off("listening", listening); server.off("error", failed); signal.removeEventListener("abort", aborted); };
      const listening = () => { cleanup(); resolve(); };
      const failed = () => { cleanup(); reject(problem("callback_unavailable", "The ChatGPT sign-in callback could not start.")); };
      const aborted = () => { cleanup(); server.close(); reject(problem("cancelled", "ChatGPT sign-in was cancelled.")); };
      server.once("listening", listening); server.once("error", failed);
      signal.addEventListener("abort", aborted, { once: true });
      if (signal.aborted) return aborted();
      try { server.listen(Number(target.port), "127.0.0.1"); } catch { failed(); }
    });
    return { codePromise, close: () => server.close() };
  }

  async function signIn(options = {}) {
    await load();
    if (pendingSignIn) throw problem("connection_busy", "ChatGPT sign-in is already open.");
    const priorStatus = session.status;
    const own = new AbortController(); pendingSignIn = own;
    const signInEpoch = epoch;
    const signal = AbortSignal.any([own.signal, AbortSignal.timeout(5 * 60_000), ...(options.signal ? [options.signal] : [])]);
    publish({ ...session, status: "connecting", sharing: false });
    let callback;
    try {
      const state = b64url(crypto.randomBytes(24));
      const nonce = b64url(crypto.randomBytes(24));
      const verifier = b64url(crypto.randomBytes(32));
      const challenge = b64url(crypto.createHash("sha256").update(verifier).digest());
      callback = await waitForCode(state, signal);
      const url = new URL(AUTHORIZE_URL);
      for (const [key, value] of Object.entries({ response_type: "code", client_id: CLIENT_ID,
        redirect_uri: redirectUri, scope: "openid profile email offline_access",
        code_challenge: challenge, code_challenge_method: "S256", state, nonce,
        id_token_add_organizations: "true", codex_cli_simplified_flow: "true",
        ...(options.reconsent ? { prompt: "consent" } : {}) })) url.searchParams.set(key, value);
      await config.openBrowser(url.toString());
      const code = await callback.codePromise;
      signal.throwIfAborted();
      const data = await tokenRequest({ grant_type: "authorization_code", code, client_id: CLIENT_ID,
        redirect_uri: redirectUri, code_verifier: verifier }, signal);
      if (!data.id_token || !data.refresh_token) throw problem("invalid_token_response", "ChatGPT sign-in returned incomplete credentials.");
      const identity = identityFromPayload(await verifyIdToken(data.id_token, nonce));
      signal.throwIfAborted();
      await save({ version: 1, ...identity, accessToken: data.access_token,
        refreshToken: data.refresh_token, expiresAt: expiryFromToken(data, now) }, signInEpoch, signal);
      epoch++;
      return snapshot();
    } catch (error) {
      publish(publicSession(record, priorStatus === "reauth_required" ? "reauth_required" : record ? "connected" : "disconnected"));
      if (signal.aborted) throw problem("cancelled", "ChatGPT sign-in was cancelled.");
      throw error;
    } finally { callback?.close(); pendingSignIn = null; }
  }

  async function listModels({ signal } = {}) {
    const auth = await credentials(signal);
    const requestSignal = AbortSignal.any(signal ? [signal, AbortSignal.timeout(30000)] : [AbortSignal.timeout(30000)]);
    const response = await fetchImpl(MODELS_URL, { method: "GET", redirect: "error",
      headers: { ...authHeaders(auth), accept: "application/json" }, signal: requestSignal });
    if (!response.ok) { if (response.status === 401) markReauth(); throw httpError(response.status); }
    let data;
    try { data = JSON.parse(await boundedText(response, 1024 * 1024)); } catch { throw problem("invalid_model_catalog", "ChatGPT returned an invalid model list."); }
    if (!Array.isArray(data.models)) throw problem("invalid_model_catalog", "ChatGPT returned an invalid model list.");
    return data.models.filter((model) => model?.visibility === "list" && model?.supported_in_api !== false &&
      typeof model.slug === "string" && model.slug.length <= 200 && typeof model.display_name === "string")
      .map((model) => ({ slug: model.slug, displayName: model.display_name }));
  }

  function authHeaders(auth) {
    return { authorization: `Bearer ${auth.accessToken}`, "chatgpt-account-id": auth.accountId,
      originator: "codex_cli_rs" };
  }

  async function streamResponse({ model, input, instructions, signal, onDelta } = {}) {
    if (typeof model !== "string" || !model || typeof instructions !== "string" ||
        (typeof input !== "string" && !Array.isArray(input))) throw problem("invalid_request", "Choose a model and sketch idea.");
    const auth = await credentials(signal);
    const requestSignal = AbortSignal.any(signal ? [signal, AbortSignal.timeout(120000)] : [AbortSignal.timeout(120000)]);
    const inputMessages = typeof input === "string" ? [{ role: "user", content: input }] : input;
    const response = await fetchImpl(RESPONSES_URL, { method: "POST", redirect: "error",
      headers: { ...authHeaders(auth), "content-type": "application/json", accept: "text/event-stream",
        "OpenAI-Beta": "responses=experimental", session_id: crypto.randomUUID() },
      body: JSON.stringify({ model, instructions, input: inputMessages, stream: true, store: false }),
      signal: requestSignal });
    if (!response.ok) { if (response.status === 401) markReauth(); throw httpError(response.status); }
    const contentType = response.headers?.get?.("content-type")?.split(";", 1)[0]?.toLowerCase();
    if (contentType && contentType !== "text/event-stream") throw problem("invalid_stream", "ChatGPT returned an invalid sketch response.");
    const text = await streamCompletedSse(response, requestSignal, onDelta);
    requestSignal.throwIfAborted();
    return { text };
  }

  async function negotiateRealtime({ sdp } = {}, signal) {
    validateSdp(sdp);
    const auth = await credentials(signal);
    const sessionConfig = { type: "realtime", model: "gpt-realtime-2",
      instructions: "You are Rivet, a friendly design partner. Talk with the child to refine a simple 3D sketch idea. When they ask to make a sketch or change any part of one, call propose_sketch with their request. The app knows which part they have selected. Pass a direct edit like “make this longer” through without guessing a part name or asking which part they meant. This tool only proposes a sketch; it never sends anything to Blender. Only the child's explicit Send button may change Blender.",
      audio: { output: { voice: "marin" }, input: { transcription: { model: "gpt-4o-mini-transcribe" } } },
      tools: [{ type: "function", name: "propose_sketch", description: "Propose a 3D sketch idea for preview. The app will generate it for review; this does not change Blender.", parameters: { type: "object", properties: { brief: { type: "string", maxLength: 2000 } }, required: ["brief"], additionalProperties: false } }],
      tool_choice: "auto" };
    const requestSignal = AbortSignal.any(signal ? [signal, AbortSignal.timeout(30000)] : [AbortSignal.timeout(30000)]);
    const response = await fetchImpl(REALTIME_URL, { method: "POST", redirect: "error",
      headers: { ...authHeaders(auth), "content-type": "application/json", accept: "application/sdp" },
      body: JSON.stringify({ sdp, session: sessionConfig }), signal: requestSignal });
    if (response.status !== 201) { if (response.status === 401) markReauth(); throw httpError(response.status); }
    const answer = await boundedText(response, MAX_SDP);
    if (!answer.startsWith("v=0") || !answer.includes("m=audio ")) throw problem("invalid_sdp", "ChatGPT returned an invalid voice answer.");
    return { sdp: answer };
  }

  return {
    async getSession() { await load(); return snapshot(); },
    async listProfiles() { await load(); return record ? [{ id: record.accountId, label: record.identity.email || record.identity.name || "ChatGPT account", status: session.status, sharing: session.sharing, identity: { ...record.identity } }] : []; },
    subscribe(listener) { listeners.add(listener); listener(snapshot()); return () => listeners.delete(listener); },
    signIn,
    cancelSignIn() { if (pendingSignIn) { epoch++; pendingSignIn.abort(); } },
    async disconnect() { pendingSignIn?.abort(); epoch++; await withMutation(async () => {
      await fs.rm(credentialPath, { force: true }); record = null; publish(publicSession(null));
    }); },
    async selectProfile(id) { await load(); if (id !== record?.accountId) throw problem("profile_not_found", "ChatGPT account was not found."); return snapshot(); },
    listModels, streamResponse, negotiateRealtime,
  };
}

module.exports = { createSubscriptionRuntime, parseCompletedSse, validateSdp,
  CLIENT_ID, AUTHORIZE_URL, TOKEN_URL, REDIRECT_URI, MODELS_URL, RESPONSES_URL, REALTIME_URL };
