const crypto = require("node:crypto");
const fs = require("node:fs/promises");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const DEFAULT_VOICE_ID = "Mtmp3KhFIjYpWYRycDe3";
const MAX_AUDIO_BYTES = 2 * 1024 * 1024;

class ElevenLabsTts {
  constructor(options = {}) {
    this.apiKey = options.apiKey || "";
    this.userDataPath = options.userDataPath;
    this.fetch = options.fetch || globalThis.fetch;
  }

  cacheDir() {
    if (!this.userDataPath) {
      throw new Error("TTS userDataPath is required");
    }
    return path.join(this.userDataPath, "tts-cache");
  }

  cachePath(voiceId, text) {
    const hash = crypto.createHash("sha1").update(`${voiceId}|${text}`).digest("hex");
    return path.join(this.cacheDir(), `${hash}.mp3`);
  }

  async synthesize(options = {}) {
    const voiceId = options.voiceId || DEFAULT_VOICE_ID;
    const text = String(options.text || "").trim();
    if (!text) throw new Error("TTS text is required");
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(voiceId)) throw new Error("Invalid ElevenLabs voice ID");
    const signal = options.signal;
    signal?.throwIfAborted();

    const filePath = this.cachePath(voiceId, text);
    const fileUrl = pathToFileURL(filePath).href;
    const cached = await fs.stat(filePath).catch((error) => {
      if (error.code !== "ENOENT") throw error;
      return null;
    });
    if (cached?.isFile() && cached.size > 0 && cached.size <= MAX_AUDIO_BYTES) {
      const audio = await fs.readFile(filePath, { signal });
      return { filePath, fileUrl, cached: true, audio };
    }

    if (!this.apiKey) {
      throw new Error("ELEVENLABS_API_KEY is required for uncached audio");
    }

    const url = new URL(`https://api.elevenlabs.io/v1/text-to-speech/${voiceId}`);
    url.searchParams.set("output_format", "mp3_44100_128");
    const response = await this.fetch(url, {
      method: "POST",
      redirect: "error",
      signal,
      headers: {
        accept: "audio/mpeg",
        "content-type": "application/json",
        "xi-api-key": this.apiKey,
      },
      body: JSON.stringify({
        text,
        model_id: "eleven_multilingual_v2",
      }),
    });

    const mime = response.headers.get("content-type")?.split(";")[0].trim();
    if (!response.ok || mime !== "audio/mpeg" || !response.body ||
        Number(response.headers.get("content-length")) > MAX_AUDIO_BYTES) {
      await response.body?.cancel().catch(() => {});
      throw new Error(`ElevenLabs did not return an MP3 clip (HTTP ${response.status})`);
    }
    let length = 0;
    const chunks = [];
    for await (const chunk of response.body) {
      length += chunk.byteLength;
      if (length > MAX_AUDIO_BYTES) throw new Error("ElevenLabs clip is too large");
      chunks.push(chunk);
    }
    if (!length) throw new Error("ElevenLabs returned an empty MP3 clip");
    const audio = Buffer.concat(chunks, length);
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    const temporary = `${filePath}.${crypto.randomUUID()}.tmp`;
    try {
      await fs.writeFile(temporary, audio, { flag: "wx", mode: 0o600, signal });
      signal?.throwIfAborted();
      await fs.rename(temporary, filePath);
    } finally {
      await fs.rm(temporary, { force: true });
    }
    return { filePath, fileUrl, cached: false, audio };
  }
}

module.exports = {
  ElevenLabsTts,
};
