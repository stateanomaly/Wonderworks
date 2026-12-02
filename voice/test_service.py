import base64
import io
import json
import threading
import unittest
import urllib.error
import urllib.request
import wave
from http.server import ThreadingHTTPServer
from types import SimpleNamespace

from service import LiquidRuntime, RequestError, decode_audio, decode_text, make_handler


def wav_bytes(rate=16000, seconds=1, channels=1, width=2):
    out = io.BytesIO()
    with wave.open(out, "wb") as wav:
        wav.setnchannels(channels)
        wav.setsampwidth(width)
        wav.setframerate(rate)
        wav.writeframes(b"\0" * rate * seconds * channels * width)
    return out.getvalue()


class ValidationTests(unittest.TestCase):
    def test_valid_audio_and_rate(self):
        pcm, rate = decode_audio({"audio": base64.b64encode(wav_bytes()).decode(), "sample_rate": 16000})
        self.assertEqual((len(pcm), rate), (32000, 16000))

    def test_invalid_audio(self):
        for payload in ({}, {"audio": "!"}, {"audio": base64.b64encode(wav_bytes(channels=2)).decode()},
                        {"audio": base64.b64encode(wav_bytes(seconds=21)).decode()},
                        {"audio": base64.b64encode(wav_bytes()).decode(), "sample_rate": 44100}):
            with self.subTest(payload=str(payload)[:30]), self.assertRaises(RequestError):
                decode_audio(payload)

    def test_text_limits(self):
        self.assertEqual(decode_text({"text": " hi "}), "hi")
        for payload in ({}, {"text": ""}, {"text": "a" * 501}):
            with self.assertRaises(RequestError):
                decode_text(payload)

    def test_speak_reports_platform_limit_without_cuda(self):
        runtime = LiquidRuntime()
        runtime.model = object()
        runtime.processor = object()
        runtime.torch = SimpleNamespace(cuda=SimpleNamespace(is_available=lambda: False))
        with self.assertRaises(RequestError) as error:
            runtime.speak("Hello")
        self.assertEqual(error.exception.status, 501)


class ServerTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = ThreadingHTTPServer(("127.0.0.1", 0), make_handler(LiquidRuntime(), "x" * 24))
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()
        cls.base = f"http://127.0.0.1:{cls.server.server_port}"

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()
        cls.thread.join()

    def fetch(self, path, payload=None, token=True, content_type="application/json"):
        headers = {"Content-Type": content_type}
        if token:
            headers["Authorization"] = "Bearer " + "x" * 24
        body = None if payload is None else json.dumps(payload).encode()
        request = urllib.request.Request(self.base + path, data=body, headers=headers)
        try:
            with urllib.request.urlopen(request, timeout=3) as response:
                return response.status, json.load(response)
        except urllib.error.HTTPError as error:
            return error.code, json.load(error)

    def test_health_unloaded(self):
        status, response = self.fetch("/health")
        self.assertEqual(status, 200)
        self.assertEqual(response["provider"], "liquid")
        self.assertFalse(response["ready"])

    def test_auth_and_unloaded(self):
        self.assertEqual(self.fetch("/speak", {"text": "Hello"}, token=False)[0], 401)
        self.assertEqual(self.fetch("/speak", {"text": "Hello"})[0], 503)
        self.assertEqual(self.fetch("/transcribe", {"audio": "bad"})[0], 400)
        self.assertEqual(self.fetch("/speak", {"text": "Hello"}, content_type="text/plain")[0], 415)


if __name__ == "__main__":
    unittest.main()
