"""Small dependency-free backend for the Zrazok project.

It serves the frontend and keeps LLM/TTS secrets on the server. Render can run it
with: python server.py
"""

import json
import mimetypes
import os
import re
import urllib.error
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent


def load_env_file():
    env_file = ROOT / ".env"
    if not env_file.is_file():
        return
    for line in env_file.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        key, value = key.strip(), value.strip().strip('"').strip("'")
        os.environ.setdefault(key, value)


load_env_file()
PORT = int(os.environ.get("PORT", "8000"))
LLM_PROVIDER = os.environ.get("LLM_PROVIDER", "deepseek").lower()
DEEPSEEK_MODEL = os.environ.get("DEEPSEEK_MODEL", "deepseek-flash")
GEMINI_MODEL = os.environ.get("GEMINI_MODEL", "gemini-2.0-flash")
ELEVEN_MODEL = os.environ.get("ELEVENLABS_MODEL", "eleven_flash_v2_5")
DEFAULT_VOICE = os.environ.get("ELEVENLABS_VOICE_ID", "")


def json_bytes(value):
    return json.dumps(value, ensure_ascii=False).encode("utf-8")


def request_json(url, payload, headers=None, timeout=45):
    body = json_bytes(payload)
    request = urllib.request.Request(url, data=body, method="POST")
    request.add_header("Content-Type", "application/json")
    for key, value in (headers or {}).items():
        request.add_header(key, value)
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            return response.status, response.headers, response.read()
    except urllib.error.HTTPError as error:
        detail = error.read().decode("utf-8", errors="replace")
        raise RuntimeError(f"Provider HTTP {error.code}: {detail[:500]}") from error
    except urllib.error.URLError as error:
        raise RuntimeError(f"Provider connection failed: {error.reason}") from error


def get_json(url, headers=None, timeout=30):
    request = urllib.request.Request(url, method="GET")
    for key, value in (headers or {}).items():
        request.add_header(key, value)
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            return response.status, response.headers, response.read()
    except urllib.error.HTTPError as error:
        detail = error.read().decode("utf-8", errors="replace")
        raise RuntimeError(f"Provider HTTP {error.code}: {detail[:500]}") from error


def extract_json(text):
    text = str(text).strip().replace("```json", "").replace("```", "").strip()
    try:
        return json.loads(text)
    except json.JSONDecodeError:
        match = re.search(r"\{.*\}", text, re.DOTALL)
        if match:
            try:
                return json.loads(match.group(0))
            except json.JSONDecodeError:
                pass
        reply_match = re.search(r'"reply"\s*:\s*"((?:\\.|[^"\\])*)"', text, re.DOTALL)
        if reply_match:
            try:
                reply = json.loads('"' + reply_match.group(1) + '"')
                emotion_match = re.search(r'"emotion"\s*:\s*"([a-zA-Z]+)"', text)
                return {"reply": reply, "emotion": emotion_match.group(1) if emotion_match else "neutral", "changes": {}}
            except json.JSONDecodeError:
                pass
    return {"reply": text, "emotion": "neutral", "changes": {}}


def clean_result(result):
    if isinstance(result, dict) and isinstance(result.get("reply"), str) and result["reply"].lstrip().startswith("{"):
        nested = extract_json(result["reply"])
        if nested.get("reply") and nested["reply"] != result["reply"]:
            return nested
    return result


def system_prompt(character, name, dna, stats):
    return f"""Ти — цифрова істота на ім'я {name}. Твоя ДНК: {dna}.
Характер істоти:
{character or 'Ти дружня, трохи допитлива істота. Відповідай українською коротко і живо.'}

Поточні показники: {json.dumps(stats, ensure_ascii=False)}.
Поверни ТІЛЬКИ валідний JSON без markdown у форматі:
{{"reply":"коротка репліка українською","emotion":"neutral|happy|sad|angry|sleepy|think|smug|love|shock|bored|glitch","changes":{{"food":0,"energy":0,"mood":0,"stability":0}}}}
Зміни показників мають бути цілими числами від -20 до 20. Не вигадуй інші поля."""


def ask_deepseek(message, context):
    key = os.environ.get("DEEPSEEK_API_KEY")
    if not key:
        raise RuntimeError("DEEPSEEK_API_KEY не заданий на сервері")
    payload = {
        "model": DEEPSEEK_MODEL,
        "messages": [
            {"role": "system", "content": system_prompt(context.get("character"), context.get("name", "Зразок"), context.get("dna", ""), context.get("stats", {}))},
            {"role": "user", "content": message},
        ],
        "response_format": {"type": "json_object"},
        "thinking": {"type": "disabled"},
        "max_tokens": 180,
    }
    _, _, raw = request_json("https://api.deepseek.com/chat/completions", payload, {"Authorization": f"Bearer {key}"})
    data = json.loads(raw.decode("utf-8"))
    content = data["choices"][0]["message"].get("content", "")
    return clean_result(extract_json(content))


def ask_gemini(message, context):
    key = os.environ.get("GEMINI_API_KEY")
    if not key:
        raise RuntimeError("GEMINI_API_KEY не заданий на сервері")
    payload = {
        "systemInstruction": {"parts": [{"text": system_prompt(context.get("character"), context.get("name", "Зразок"), context.get("dna", ""), context.get("stats", {}))}]},
        "contents": [{"role": "user", "parts": [{"text": message}]}],
        "generationConfig": {"responseMimeType": "application/json", "temperature": 0.8, "maxOutputTokens": 300},
    }
    url = f"https://generativelanguage.googleapis.com/v1beta/models/{GEMINI_MODEL}:generateContent?key={key}"
    _, _, raw = request_json(url, payload)
    data = json.loads(raw.decode("utf-8"))
    content = data["candidates"][0]["content"]["parts"][0].get("text", "")
    return clean_result(extract_json(content))


def ask_llm(message, context, requested_model=""):
    provider = "gemini" if requested_model == "gemini" else LLM_PROVIDER
    return ask_gemini(message, context) if provider == "gemini" else ask_deepseek(message, context)


def speak(text, voice_id=""):
    key = os.environ.get("ELEVENLABS_API_KEY")
    if not key:
        raise RuntimeError("ELEVENLABS_API_KEY не заданий на сервері")
    voice = voice_id or DEFAULT_VOICE
    if not voice:
        raise RuntimeError("ELEVENLABS_VOICE_ID не заданий на сервері")
    payload = {"text": str(text)[:4000], "model_id": ELEVEN_MODEL, "voice_settings": {"stability": 0.45, "similarity_boost": 0.75}}
    _, headers, raw = request_json(f"https://api.elevenlabs.io/v1/text-to-speech/{voice}/stream", payload, {"xi-api-key": key}, timeout=60)
    return headers.get("Content-Type", "audio/mpeg"), raw


class Handler(BaseHTTPRequestHandler):
    def log_message(self, format_string, *args):
        print(format_string % args)

    def send_json(self, value, status=200):
        body = json_bytes(value)
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path == "/api/status":
            self.send_json({"llm": LLM_PROVIDER, "voice": bool(os.environ.get("ELEVENLABS_API_KEY") and DEFAULT_VOICE), "ready": bool(os.environ.get("DEEPSEEK_API_KEY") or os.environ.get("GEMINI_API_KEY"))})
            return
        if self.path == "/api/voices":
            try:
                key = os.environ.get("ELEVENLABS_API_KEY")
                if not key:
                    raise RuntimeError("ELEVENLABS_API_KEY не заданий на сервері")
                _, _, raw = get_json("https://api.elevenlabs.io/v1/voices", {"xi-api-key": key})
                voices = json.loads(raw.decode("utf-8")).get("voices", [])
                self.send_json({"voices": [{"voice_id": v.get("voice_id"), "name": v.get("name", "Без назви")} for v in voices]})
            except Exception as error:
                self.send_json({"error": str(error)}, 503)
            return
        self.serve_static()

    def do_POST(self):
        length = int(self.headers.get("Content-Length", "0"))
        try:
            payload = json.loads(self.rfile.read(length) or b"{}")
        except json.JSONDecodeError:
            self.send_json({"error": "Некоректний JSON"}, 400)
            return
        try:
            if self.path == "/api/chat":
                context = {key: payload.get(key) for key in ("name", "dna", "character", "stats")}
                result = ask_llm(str(payload.get("message", "")), context, payload.get("model", ""))
                self.send_json({"reply": result.get("reply", ""), "emotion": result.get("emotion", "neutral"), "changes": result.get("changes", {})})
                return
            if self.path == "/api/speak":
                content_type, audio = speak(payload.get("text", ""), payload.get("voice_id", ""))
                self.send_response(200)
                self.send_header("Content-Type", content_type)
                self.send_header("Content-Length", str(len(audio)))
                self.end_headers()
                self.wfile.write(audio)
                return
            self.send_json({"error": "Маршрут не знайдено"}, 404)
        except Exception as error:
            self.send_json({"error": str(error)}, 502)

    def serve_static(self):
        requested = self.path.split("?", 1)[0]
        relative = "index.html" if requested in ("", "/") else requested.lstrip("/")
        file_path = (ROOT / relative).resolve()
        if ROOT not in file_path.parents and file_path != ROOT:
            self.send_error(403)
            return
        if not file_path.is_file():
            self.send_error(404)
            return
        body = file_path.read_bytes()
        self.send_response(200)
        self.send_header("Content-Type", mimetypes.guess_type(file_path.name)[0] or "application/octet-stream")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)


if __name__ == "__main__":
    print(f"Zrazok server listening on http://127.0.0.1:{PORT}")
    ThreadingHTTPServer(("0.0.0.0", PORT), Handler).serve_forever()
