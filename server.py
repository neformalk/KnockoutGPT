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
GEMINI_MODEL = os.environ.get("GEMINI_MODEL", "gemini-3.5-flash-lite")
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


def system_prompt(character, name, dna, stats, memories):
    saved_memories = memories if isinstance(memories, list) else []
    return f"""Ти — цифрова істота на ім'я {name}. Твоя ДНК: {dna}.
Характер істоти:
{character or 'Ти дружня, трохи допитлива істота. Відповідай українською коротко і живо.'}

Поточні показники: {json.dumps(stats, ensure_ascii=False)}.
Постійні спогади про друга: {json.dumps(saved_memories[:12], ensure_ascii=False)}.
Використовуй попередні повідомлення з історії розмови, щоб зберігати її контекст і не повторюватися.
У полі memories повертай тільки нові довготривалі факти, які людина явно розповіла про себе: ім'я, уподобання, важливі плани чи близьких. Не зберігай випадкові питання, жарти, припущення або чутливі дані. Якщо нового важливого факту немає — поверни порожній масив.
Поверни ТІЛЬКИ валідний JSON без markdown у форматі:
{{"reply":"природна репліка українською","emotion":"neutral|happy|sad|angry|sleepy|think|smug|love|shock|bored|glitch","changes":{{"food":0,"energy":0,"mood":0,"stability":0}},"memories":[]}}
Зміни показників мають бути цілими числами від -10 до 10. Репліка — максимум 2 речення, без JSON усередині тексту. Не вигадуй факти про співрозмовника."""


def normalized_history(message, history):
    turns = []
    if isinstance(history, list):
        for item in history[-16:]:
            if not isinstance(item, dict):
                continue
            role = "model" if item.get("role") == "assistant" else "user"
            text = str(item.get("text", "")).strip()[:1000]
            if text:
                if turns and turns[-1]["role"] == role:
                    turns[-1]["text"] += "\n" + text
                else:
                    turns.append({"role": role, "text": text})
    while turns and turns[0]["role"] == "model":
        turns.pop(0)
    latest_text = str(message).strip()[:800]
    if not turns or turns[-1]["role"] != "user" or turns[-1]["text"] != latest_text:
        if turns and turns[-1]["role"] == "user":
            turns[-1]["text"] += "\n" + latest_text
        else:
            turns.append({"role": "user", "text": latest_text})
    return [{"role": turn["role"], "parts": [{"text": turn["text"][:2500]}]} for turn in turns[-16:]]


def sanitize_result(result):
    if not isinstance(result, dict):
        result = {"reply": str(result)}
    allowed_emotions = {"neutral", "happy", "sad", "angry", "sleepy", "think", "smug", "love", "shock", "bored", "glitch"}
    reply = str(result.get("reply", "")).strip()
    emotion = result.get("emotion", "neutral")
    emotion = emotion if emotion in allowed_emotions else "neutral"
    raw_changes = result.get("changes", {})
    changes = {}
    if isinstance(raw_changes, dict):
        for key in ("food", "energy", "mood", "stability"):
            try:
                changes[key] = max(-10, min(10, int(raw_changes.get(key, 0))))
            except (ValueError, TypeError, OverflowError):
                changes[key] = 0
    raw_memories = result.get("memories", [])
    memories = []
    if isinstance(raw_memories, list):
        for item in raw_memories[:3]:
            text = re.sub(r"\s+", " ", str(item)).strip()[:150]
            if text and text not in memories:
                memories.append(text)
    return {"reply": reply[:1200], "emotion": emotion, "changes": changes, "memories": memories}


def ask_gemini(message, context):
    key = os.environ.get("GEMINI_API_KEY")
    if not key:
        raise RuntimeError("GEMINI_API_KEY не заданий на сервері")
    prompt = system_prompt(context.get("character"), context.get("name", "Зразок"), context.get("dna", ""), context.get("stats", {}), context.get("memories", []))
    payload = {
        "systemInstruction": {"parts": [{"text": prompt}]},
        "contents": normalized_history(message, context.get("history", [])),
        "generationConfig": {"responseMimeType": "application/json", "temperature": 0.75, "maxOutputTokens": 220},
    }
    url = f"https://generativelanguage.googleapis.com/v1beta/models/{GEMINI_MODEL}:generateContent?key={key}"
    _, _, raw = request_json(url, payload)
    data = json.loads(raw.decode("utf-8"))
    content = data["candidates"][0]["content"]["parts"][0].get("text", "")
    return sanitize_result(clean_result(extract_json(content)))


def ask_llm(message, context):
    return ask_gemini(message, context)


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
            self.send_json({"llm": "gemini", "voice": bool(os.environ.get("ELEVENLABS_API_KEY") and DEFAULT_VOICE), "ready": bool(os.environ.get("GEMINI_API_KEY"))})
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
                context = {key: payload.get(key) for key in ("name", "dna", "character", "stats", "history", "memories")}
                result = ask_llm(str(payload.get("message", "")), context)
                self.send_json(sanitize_result(result))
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
