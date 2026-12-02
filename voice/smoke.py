"""Real on-device inference check; requires a running loaded service."""
import base64
import io
import json
import os
import subprocess
import sys
import tempfile
import time
import urllib.request
import wave
from pathlib import Path


TOKEN = os.environ["MSMD_VOICE_TOKEN"]
BASE = os.environ.get("MSMD_VOICE_URL", "http://127.0.0.1:41801")


def post(path, value):
    request = urllib.request.Request(
        BASE + path,
        data=json.dumps(value).encode(),
        headers={"Content-Type": "application/json", "Authorization": "Bearer " + TOKEN},
    )
    with urllib.request.urlopen(request, timeout=150) as response:
        return json.load(response)


def main():
    with urllib.request.urlopen(BASE + "/health", timeout=5) as response:
        health = json.load(response)
    if not health["ready"]:
        raise RuntimeError(f"Audio model not ready: {health.get('detail')}")

    phrase = "The blue piano is ready."
    with tempfile.TemporaryDirectory(prefix="msmd-voice-smoke-") as temp:
        aiff_path = Path(temp) / "speech.aiff"
        wav_path = Path(temp) / "speech.wav"
        subprocess.run(["say", "-o", str(aiff_path), phrase], capture_output=True, check=True)
        subprocess.run(
            ["ffmpeg", "-hide_banner", "-loglevel", "error", "-i", str(aiff_path), "-ac", "1", "-ar", "16000", "-acodec", "pcm_s16le", str(wav_path)],
            capture_output=True, check=True,
        )
        wav = wav_path.read_bytes()
    started = time.monotonic()
    transcript = post("/transcribe", {"audio": base64.b64encode(wav).decode(), "sample_rate": 16000})["text"]
    elapsed = time.monotonic() - started
    if not transcript.strip():
        raise RuntimeError("ASR returned empty transcript")
    if "<|" in transcript:
        raise RuntimeError(f"ASR returned a special token: {transcript}")
    print(f"ASR ({elapsed:.2f}s): {transcript}", flush=True)

    if "--speak" not in sys.argv[1:]:
        return

    started = time.monotonic()
    spoken = post("/speak", {"text": "Hello from local Liquid audio."})
    if spoken.get("mime") != "audio/wav":
        raise RuntimeError("TTS response MIME mismatch")
    with wave.open(io.BytesIO(base64.b64decode(spoken["audio"])), "rb") as audio:
        if audio.getnframes() == 0 or audio.getframerate() != 24000:
            raise RuntimeError("TTS WAV is empty or has unexpected rate")
        print(f"TTS ({time.monotonic() - started:.2f}s): {audio.getnframes() / audio.getframerate():.2f}s at {audio.getframerate()} Hz")


if __name__ == "__main__":
    main()
