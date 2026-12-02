"use strict";

const { modelMessages, parseModelReply } = require("./studio-commands");

// llama-server constrains the broad JSON shape here. validateAction remains
// the authority for per-kind fields, object IDs, and numeric bounds.
const MODEL_REPLY_SCHEMA = {
  oneOf: [
    {
      type: "object", properties: {
        action: {
          type: "object", properties: {
            kind: { type: "string", enum: ["resize", "move", "rotate", "color", "duplicate", "remove", "select", "add_shape", "undo", "redo", "save", "check_print", "export_stl", "start_creature", "start_rover", "configure_rover", "inspect"] },
            wheel_diameter_mm: { type: "number" },
            wheelbase_mm: { type: "number" },
            track_width_mm: { type: "number" },
            target_ids: { type: "array", items: { type: "string" }, minItems: 1, maxItems: 32 },
            factor: { type: "number" },
            delta: { type: "array", items: { type: "number" }, minItems: 3, maxItems: 3 },
            axis: { type: "string", enum: ["x", "y", "z"] },
            degrees: { type: "number" },
            color: { type: "string", enum: ["coral", "cream", "sky", "mint", "lavender", "sunny", "charcoal"] },
            shape: { type: "string", enum: ["sphere", "cube", "cylinder", "cone"] },
          }, required: ["kind"], additionalProperties: false,
        },
      }, required: ["action"], additionalProperties: false,
    },
    { type: "object", properties: { message: { type: "string" } }, required: ["message"], additionalProperties: false },
  ],
};

function loopbackUrl(value) {
  const url = new URL(value);
  if (url.protocol !== "http:" || !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) || url.username || url.password || url.search || url.hash) {
    throw new Error("Local voice and model addresses must point to this computer.");
  }
  return url.origin;
}

class LocalStudioProvider {
  constructor({ voiceUrl = "http://127.0.0.1:41801", modelUrl = "http://127.0.0.1:41802", token = "", fetchImpl = globalThis.fetch } = {}) {
    this.voiceUrl = loopbackUrl(voiceUrl);
    this.modelUrl = loopbackUrl(modelUrl);
    this.token = token;
    this.fetch = fetchImpl;
  }

  async request(url, { body, signal, timeout = 30000 } = {}) {
    const deadline = AbortSignal.timeout(timeout);
    const combined = signal ? AbortSignal.any([signal, deadline]) : deadline;
    const response = await this.fetch(url, {
      method: body === undefined ? "GET" : "POST", signal: combined,
      headers: { ...(body === undefined ? {} : { "content-type": "application/json" }), ...(this.token ? { authorization: `Bearer ${this.token}` } : {}) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      redirect: "error",
    });
    const length = Number(response.headers.get("content-length"));
    if (length > 8000000) throw new Error("The local voice response was too large.");
    const raw = await response.text();
    if (raw.length > 8000000) throw new Error("The local voice response was too large.");
    let data;
    try { data = JSON.parse(raw); } catch { throw new Error("The local service returned an unreadable answer."); }
    if (!response.ok) throw new Error(data.error?.message || data.error || data.detail || `The local service could not answer (${response.status}).`);
    return data;
  }

  async health() {
    const [voice, model] = await Promise.allSettled([
      this.request(`${this.voiceUrl}/health`, { timeout: 2500 }),
      this.request(`${this.modelUrl}/health`, { timeout: 2500 }),
    ]);
    return {
      voice: voice.status === "fulfilled"
        ? { ready: voice.value.ready === true, provider: "liquid", detail: voice.value.detail || (voice.value.ready ? "Liquid speech is ready on this computer." : "Liquid speech is warming up.") }
        : { ready: false, provider: "liquid", detail: "Local speech is not running yet. Mouse controls and typing still work." },
      model: model.status === "fulfilled"
        ? { ready: model.value.status === "ok" || model.value.ready === true || model.value.ok === true, detail: "Liquid understands commands on this computer." }
        : { ready: false, detail: "Simple typed commands work while the local model starts." },
    };
  }

  async transcribe(audio, signal) {
    if (typeof audio !== "string" || audio.length < 60 || audio.length > 1800000 || !/^[A-Za-z0-9+/]+={0,2}$/.test(audio)) throw new Error("Try a short recording of up to twenty seconds.");
    const result = await this.request(`${this.voiceUrl}/transcribe`, { body: { audio, sample_rate: 16000 }, signal, timeout: 90000 });
    if (typeof result.text !== "string" || result.text.length > 1000) throw new Error("I did not catch that. Try a shorter sentence.");
    return result.text.trim();
  }

  async understand(text, snapshot, signal) {
    const result = await this.request(`${this.modelUrl}/v1/chat/completions`, {
      body: { model: "liquid-local", messages: modelMessages(text, snapshot), temperature: 0, max_tokens: 768, stream: false, response_format: { type: "json_schema", json_schema: { name: "studio_reply", strict: true, schema: MODEL_REPLY_SCHEMA } } },
      signal, timeout: 45000,
    });
    return parseModelReply(result.choices?.[0]?.message?.content, snapshot);
  }
}

module.exports = { LocalStudioProvider, loopbackUrl };
