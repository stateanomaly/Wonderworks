"""Bounded loopback HTTP adapter for Liquid's local audio model."""
from __future__ import annotations

import argparse
import base64
import binascii
import hmac
import io
import json
import os
import threading
import wave
from concurrent.futures import ThreadPoolExecutor, TimeoutError as FutureTimeout
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

MODEL_ID = "LiquidAI/LFM2.5-Audio-1.5B"
MAX_SECONDS = 20
MAX_RATE = 48000
MAX_WAV_BYTES = MAX_SECONDS * MAX_RATE * 2 + 4096
MAX_JSON_BYTES = ((MAX_WAV_BYTES + 2) // 3) * 4 + 4096
MAX_TEXT_CHARS = 500
INFERENCE_TIMEOUT = 120


class RequestError(Exception):
    def __init__(self, status: int, detail: str):
        self.status, self.detail = status, detail


def decode_audio(payload: object) -> tuple[bytes, int]:
    if not isinstance(payload, dict) or not isinstance(payload.get("audio"), str):
        raise RequestError(400, "audio must be a base64 WAV string")
    encoded = payload["audio"]
    if len(encoded) > ((MAX_WAV_BYTES + 2) // 3) * 4 + 16:
        raise RequestError(413, "audio exceeds size limit")
    try:
        raw = base64.b64decode(encoded, validate=True)
    except (ValueError, binascii.Error):
        raise RequestError(400, "audio is not valid base64") from None
    if len(raw) > MAX_WAV_BYTES:
        raise RequestError(413, "audio exceeds size limit")
    try:
        with wave.open(io.BytesIO(raw), "rb") as wav:
            rate = wav.getframerate()
            frames = wav.getnframes()
            if wav.getcomptype() != "NONE" or wav.getnchannels() != 1 or wav.getsampwidth() != 2:
                raise RequestError(400, "audio must be uncompressed PCM16 mono WAV")
            if rate < 8000 or rate > MAX_RATE or frames == 0:
                raise RequestError(400, "sample rate must be 8000–48000 Hz and audio nonempty")
            if frames > rate * MAX_SECONDS:
                raise RequestError(413, "audio exceeds 20 seconds")
            pcm = wav.readframes(frames)
    except (wave.Error, EOFError):
        raise RequestError(400, "audio is not a valid WAV file") from None
    declared = payload.get("sample_rate")
    if declared is not None and (type(declared) is not int or declared != rate):
        raise RequestError(400, "sample_rate must match WAV header")
    if len(pcm) != frames * 2:
        raise RequestError(400, "audio WAV data is truncated")
    return pcm, rate


def decode_text(payload: object) -> str:
    if not isinstance(payload, dict) or not isinstance(payload.get("text"), str):
        raise RequestError(400, "text must be a string")
    value = payload["text"].strip()
    if not value or len(value) > MAX_TEXT_CHARS:
        raise RequestError(400, "text must be 1–500 characters")
    return value


class LiquidRuntime:
    def __init__(self) -> None:
        self.model = None
        self.processor = None
        self.torch = None
        self.detail = "Model not loaded; start with --load-model"
        self.executor = ThreadPoolExecutor(max_workers=1, thread_name_prefix="liquid")
        self.busy = threading.Lock()

    @property
    def ready(self) -> bool:
        return self.model is not None and self.processor is not None

    def load(self, model_path: str) -> None:
        import torch
        from liquid_audio import LFM2AudioModel, LFM2AudioProcessor

        self.detail = "Loading model"
        self.torch = torch
        device = os.environ.get("MSMD_VOICE_DEVICE", "cpu")
        if device not in ("cpu", "mps"):
            raise RuntimeError("MSMD_VOICE_DEVICE must be cpu or mps")
        if device == "mps" and not torch.backends.mps.is_available():
            raise RuntimeError("MPS is unavailable")
        dtype = torch.float32 if device == "cpu" else torch.float16
        model_dir = Path(model_path)
        self.processor = LFM2AudioProcessor.from_pretrained(model_dir, device=device).eval()
        self.model = LFM2AudioModel.from_pretrained(model_dir, device=device, dtype=dtype).eval()
        self.detail = "Ready"

    def _run(self, operation, *args):
        if not self.ready:
            raise RequestError(503, self.detail)
        if not self.busy.acquire(blocking=False):
            raise RequestError(503, "Audio model is busy")
        future = self.executor.submit(operation, *args)
        # Keep the lock until a timed-out inference actually finishes; avoid overlapping model use.
        future.add_done_callback(lambda _: self.busy.release())
        try:
            return future.result(timeout=INFERENCE_TIMEOUT)
        except FutureTimeout:
            raise RequestError(504, "Audio inference timed out") from None
        except Exception as exc:
            print(f"Liquid inference failed: {type(exc).__name__}: {exc}", flush=True)
            raise RequestError(500, "Audio inference failed; see local server log") from None

    def transcribe(self, pcm: bytes, rate: int) -> str:
        return self._run(self._transcribe, pcm, rate)

    def _transcribe(self, pcm: bytes, rate: int) -> str:
        from liquid_audio import ChatState

        torch = self.torch
        samples = torch.frombuffer(bytearray(pcm), dtype=torch.int16).to(torch.float32).div_(32768).unsqueeze(0)
        chat = ChatState(self.processor)
        chat.new_turn("system")
        chat.add_text("Perform ASR.")
        chat.end_turn()
        chat.new_turn("user")
        chat.add_audio(samples, rate)
        chat.end_turn()
        chat.new_turn("assistant")
        with torch.inference_mode():
            parts = [self.processor.text.decode(t, skip_special_tokens=True) for t in self.model.generate_sequential(**chat, max_new_tokens=256) if t.numel() == 1]
        return "".join(parts).strip()

    def speak(self, text: str) -> bytes:
        # liquid-audio 1.2.0's detokenizer calls .cuda() unconditionally.
        if not self.ready:
            raise RequestError(503, self.detail)
        if not self.torch.cuda.is_available():
            raise RequestError(501, "Liquid TTS requires CUDA in liquid-audio 1.2.0; use system speech")
        return self._run(self._speak, text)

    def _speak(self, text: str) -> bytes:
        from liquid_audio import ChatState

        torch = self.torch
        chat = ChatState(self.processor)
        chat.new_turn("system")
        chat.add_text("Perform TTS. Use the US female voice.")
        chat.end_turn()
        chat.new_turn("user")
        chat.add_text(text)
        chat.end_turn()
        chat.new_turn("assistant")
        with torch.inference_mode():
            codes = [t for t in self.model.generate_sequential(**chat, max_new_tokens=512, audio_temperature=0.8, audio_top_k=64) if t.numel() > 1]
            if len(codes) < 2:
                raise RuntimeError("No speech tokens generated")
            waveform = self.processor.decode(torch.stack(codes[:-1], 1).unsqueeze(0)).cpu()[0]
        import soundfile as sf

        output = io.BytesIO()
        sf.write(output, waveform.numpy(), 24000, format="WAV", subtype="PCM_16")
        return output.getvalue()


def make_handler(runtime: LiquidRuntime, token: str):
    class Handler(BaseHTTPRequestHandler):
        server_version = "MSMDLiquidVoice/1"

        def setup(self):
            super().setup()
            self.connection.settimeout(10)

        def log_message(self, format, *args):
            # Paths and statuses only; never log request text or audio.
            print("%s %s" % (self.address_string(), format % args), flush=True)

        def _json(self, status: int, value: dict):
            body = json.dumps(value, ensure_ascii=False).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.send_header("X-Content-Type-Options", "nosniff")
            self.end_headers()
            self.wfile.write(body)

        def do_GET(self):
            if self.path != "/health":
                return self._json(404, {"error": "Not found"})
            value = {"ok": True, "provider": "liquid", "model": MODEL_ID, "ready": runtime.ready}
            if not runtime.ready:
                value["detail"] = runtime.detail
            return self._json(200, value)

        def do_POST(self):
            if self.path not in ("/transcribe", "/speak"):
                return self._json(404, {"error": "Not found"})
            try:
                auth = self.headers.get("Authorization", "")
                if not hmac.compare_digest(auth, "Bearer " + token):
                    raise RequestError(401, "Unauthorized")
                if self.headers.get("Content-Type", "").split(";", 1)[0].strip().lower() != "application/json":
                    raise RequestError(415, "Content-Type must be application/json")
                length_header = self.headers.get("Content-Length")
                if length_header is None or not length_header.isdecimal():
                    raise RequestError(411, "Content-Length required")
                length = int(length_header)
                if length < 1 or length > MAX_JSON_BYTES:
                    raise RequestError(413, "Request exceeds size limit")
                try:
                    body = self.rfile.read(length)
                    if len(body) != length:
                        raise RequestError(400, "Request body is incomplete")
                    payload = json.loads(body)
                except TimeoutError:
                    raise RequestError(408, "Request body timed out") from None
                except (ValueError, UnicodeDecodeError):
                    raise RequestError(400, "Malformed JSON") from None
                if self.path == "/transcribe":
                    pcm, rate = decode_audio(payload)
                    return self._json(200, {"text": runtime.transcribe(pcm, rate)})
                spoken = runtime.speak(decode_text(payload))
                return self._json(200, {"audio": base64.b64encode(spoken).decode("ascii"), "mime": "audio/wav"})
            except RequestError as exc:
                return self._json(exc.status, {"error": exc.detail})

    return Handler


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--load-model", action="store_true", help="load the local audio weights on startup")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=41801)
    args = parser.parse_args()
    if args.host != "127.0.0.1":
        parser.error("Only 127.0.0.1 binding is supported")
    token = os.environ.get("MSMD_VOICE_TOKEN", "")
    if len(token) < 24:
        parser.error("MSMD_VOICE_TOKEN must be at least 24 characters")
    runtime = LiquidRuntime()
    if args.load_model:
        model_path = os.path.join(os.path.dirname(__file__), ".models", "audio")
        if not os.path.isdir(model_path):
            runtime.detail = "Audio model missing; run ./setup.sh --download-model"
        else:
            try:
                runtime.load(model_path)
            except Exception as exc:
                runtime.detail = f"Model load failed: {type(exc).__name__}: {exc}"
                print(runtime.detail, flush=True)
    server = ThreadingHTTPServer((args.host, args.port), make_handler(runtime, token))
    server.daemon_threads = True
    server.timeout = 5
    print(f"Liquid voice listening at http://{args.host}:{args.port}, ready={runtime.ready}", flush=True)
    try:
        server.serve_forever(poll_interval=0.5)
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
