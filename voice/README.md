# Local Liquid voice and text runtime

This directory runs the two Liquid AI models locally for MSMD Studio. No request audio or text is written to disk. Only explicit setup downloads weights; starting the services never downloads a model. The audio model uses the official [Liquid Audio](https://github.com/Liquid4All/liquid-audio) Python API. The text model uses Liquid AI's [LFM2.5-2.6B Q4_K_M GGUF](https://huggingface.co/LiquidAI/LFM2.5-2.6B-GGUF) with `llama-server`.

On Apple silicon, with `uv`, Python 3.12 (available through `uv`), and `llama-server` installed:

```sh
cd voice
./setup.sh --download-model
./setup-text.sh
export MSMD_VOICE_TOKEN="$(openssl rand -hex 32)"
./start.sh             # terminal 1: 127.0.0.1:41801
./start-text.sh        # terminal 2: 127.0.0.1:41802
```

For integration, create a fresh token per Studio run and pass the same `MSMD_VOICE_TOKEN` environment variable to both launchers. The companion should poll `/health` until `ready` is true before sending audio. An unready audio service returns 503 for valid inference requests. The text server exposes OpenAI-compatible `/v1/chat/completions` with model alias `liquid-local` and requires `Authorization: Bearer <token>`. Both services bind only to `127.0.0.1`.

The 2.6B text model is a [pure reasoning model](https://huggingface.co/LiquidAI/LFM2.5-2.6B#chat-template). It may spend dozens of output tokens in `reasoning_content` before populating `message.content`; set a generous `max_tokens` (at least 512 for normal Studio responses) and use only the final `content` field as the assistant reply.

Audio API:

| Endpoint | Request | Response |
| --- | --- | --- |
| `GET /health` | none | `{ "ok": true, "provider": "liquid", "model": "LiquidAI/LFM2.5-Audio-1.5B", "ready": boolean, "detail"?: string }` |
| `POST /transcribe` | JSON `{ "audio": "<base64 WAV>", "sample_rate"?: 16000 }` | JSON `{ "text": "..." }` |
| `POST /speak` | JSON `{ "text": "..." }` | JSON `{ "audio": "<base64 WAV>", "mime": "audio/wav" }` where CUDA is available; 501 on this Mac |

POST requests require `Authorization: Bearer <MSMD_VOICE_TOKEN>` and `Content-Type: application/json`. The WAV must be uncompressed PCM16 mono, 8–48 kHz, at most 20 seconds. Text is limited to 500 characters. Inference is serialized and capped at 120 seconds per request. An inference that times out may continue internally, during which new inference requests receive 503. There is no CORS access.

Run no-model HTTP and validation tests with `python3 -m unittest discover -s voice -p 'test_*.py'` from the repository root. For a real ASR smoke test after setup, run `MSMD_VOICE_TOKEN=... ./start.sh` and `MSMD_VOICE_TOKEN=... .venv/bin/python smoke.py` in separate terminals. Add `--speak` on a CUDA host to also test the optional TTS path. Liquid Audio 1.2.0's detokenizer initializes with `.cuda()` regardless of the selected device, so this adapter reports HTTP 501 for `/speak` on Apple silicon; use macOS system speech for spoken feedback.

The launcher defaults to Apple Metal with PyTorch's fallback for unsupported operators. On this Apple silicon host, a synthesized short phrase transcribed correctly in 6.23 seconds on Metal versus 29.74 seconds on CPU. Set `MSMD_VOICE_DEVICE=cpu` if Metal is unavailable; direct `service.py` invocation defaults to CPU. If model loading fails, `/health` reports the failure and remains unready; inspect the local server output for details. See [Liquid AI's model card](https://huggingface.co/LiquidAI/LFM2.5-Audio-1.5B) for model details and license.
