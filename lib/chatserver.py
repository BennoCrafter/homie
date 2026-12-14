"""`homie chat-server`: Claude Code on the host, for the chat page in the portal's /admin.

The portal runs in a container and can't start host processes, so it forwards /api/chat/* here
(after its own password check) with the secret from PORTAL_DATA/chat-secret, created here (0600)
when missing. Listens on 127.0.0.1 only; OrbStack lets the portal reach it as host.docker.internal.

Each message runs `claude -p` in ~/srv with full permissions and `--resume`s the conversation's
session. Conversations live in PORTAL_DATA/chat/:
  <id>.jsonl   one entry per line: user (text, images), assistant (text), tool (id, name, input),
               tool_result (id, content, error), error (text)
  <id>.json    title, model, session (Claude's session id), updated
  <id>/        pasted images; their paths go into the prompt, so Claude can Read them
The portal polls GET /api/chat/<id>?after=<n> for new entries plus the text being written
right now (`partial`, from --include-partial-messages).
"""
import hmac
import json
import os
import re
import secrets
import shutil
import subprocess
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

from common import CONFIG, SRV_ROOT, SERVER_NAME
from report import PORTAL_DATA, read_json, write_json

CHAT_DIR = PORTAL_DATA / "chat"
SECRET_PATH = PORTAL_DATA / "chat-secret"
MODELS = ("opus", "sonnet", "haiku")
CHAT_ID = re.compile(r"^[a-z0-9]{1,32}$")
IMAGE_NAME = re.compile(r"^paste-[0-9a-f-]+\.(png|jpg|gif|webp)$")
IMAGE_TYPES = {"image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp"}
MAX_IMAGE_BYTES = 10_000_000
MAX_BODY_BYTES = 200_000
SYSTEM = (
    f"You are the admin of the home server {SERVER_NAME or 'minibob'}, a Mac whose self-hosted apps are run by homie "
    f"from {SRV_ROOT}. Use the homie skill for anything about apps, updates, backups, the portal or the server. "
    "You run without permission prompts: say what you are about to change before doing anything destructive. "
    "The user talks to you from the portal's /admin page; answer briefly, in the user's language."
    + (f" The server's documentation is in {CONFIG['docs']['repo']} (pages under src/content/docs/): read the page "
       "about what you work on first, and update it when you change how something is set up." if CONFIG["docs"]["repo"] else "")
)

running = {}  # chat id -> Popen of the claude process answering right now
partial = {}  # chat id -> text of the assistant message being streamed


def secret():
    """The shared secret, made on first use; only the owner can read it."""
    if not SECRET_PATH.exists():
        PORTAL_DATA.mkdir(parents=True, exist_ok=True)
        fd = os.open(SECRET_PATH, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(fd, "w") as file:
            file.write(secrets.token_urlsafe(32))
    return SECRET_PATH.read_text().strip()


def claude_bin():
    found = shutil.which("claude")
    fallbacks = [Path.home() / ".local/bin/claude", Path.home() / ".claude/local/claude"]
    return found or next((str(p) for p in fallbacks if p.exists()), "claude")


def meta(chat_id):
    return read_json(CHAT_DIR / f"{chat_id}.json", {})


def save_meta(chat_id, **fields):
    write_json(CHAT_DIR / f"{chat_id}.json", {**meta(chat_id), **fields, "updated": int(time.time())})


def append(chat_id, entry):
    with open(CHAT_DIR / f"{chat_id}.jsonl", "a") as file:
        file.write(json.dumps(entry, ensure_ascii=False) + "\n")


def entries(chat_id, after=0):
    path = CHAT_DIR / f"{chat_id}.jsonl"
    lines = path.read_text().splitlines() if path.exists() else []
    return [json.loads(line) for line in lines[after:]], len(lines)


def conversations():
    found = [{"id": p.stem, **read_json(p, {})} for p in CHAT_DIR.glob("*.json")] if CHAT_DIR.is_dir() else []
    for chat in found:
        chat["running"] = chat["id"] in running
    return sorted(found, key=lambda chat: chat.get("updated", 0), reverse=True)


def command(chat_id, prompt, model):
    cmd = [claude_bin(), "-p", prompt, "--output-format", "stream-json", "--verbose", "--include-partial-messages",
           "--dangerously-skip-permissions", "--model", model, "--append-system-prompt", SYSTEM]
    if session := meta(chat_id).get("session"):
        cmd += ["--resume", session]
    return cmd


def send(chat_id, text, images, model, context=""):
    """Start claude for a new message; False if it is still answering the last one."""
    if chat_id in running:
        return False
    folder = CHAT_DIR / chat_id
    images = [name for name in images if IMAGE_NAME.match(name) and (folder / name).is_file()]
    append(chat_id, {"role": "user", "text": text, "images": images, "at": int(time.time())})
    save_meta(chat_id, model=model, **({} if meta(chat_id).get("title") else {"title": text.strip()[:60] or "Image"}))
    prompt = text + "".join(f"\n\nPasted image (read it): {folder / name}" for name in images)
    if context:  # where the user is asking from, e.g. the docs page they're reading; shown to Claude, not in the chat
        prompt = f"(Context: {context})\n\n{prompt}"
    running[chat_id] = None  # taken before the thread starts, so a second send is refused
    threading.Thread(target=run, args=(chat_id, command(chat_id, prompt, model)), daemon=True).start()
    return True


def handle_event(chat_id, event):
    """One line of claude's stream-json output."""
    if event.get("session_id") and event["session_id"] != meta(chat_id).get("session"):
        save_meta(chat_id, session=event["session_id"])
    kind = event.get("type")
    if kind == "stream_event":
        delta = event.get("event", {}).get("delta", {})
        if delta.get("type") == "text_delta":
            partial[chat_id] = partial.get(chat_id, "") + delta.get("text", "")
    elif kind == "assistant":
        partial.pop(chat_id, None)
        for item in event["message"]["content"]:
            if item["type"] == "text" and item["text"].strip():
                append(chat_id, {"role": "assistant", "text": item["text"]})
            elif item["type"] == "tool_use":
                append(chat_id, {"role": "tool", "id": item["id"], "name": item["name"], "input": item["input"]})
    elif kind == "user":
        for item in event.get("message", {}).get("content", []):
            if isinstance(item, dict) and item.get("type") == "tool_result":
                content = item.get("content")
                if isinstance(content, list):  # [{"type": "text", "text": …}, {"type": "image", …}]
                    content = "\n".join(part.get("text", f"[{part.get('type')}]") for part in content)
                append(chat_id, {"role": "tool_result", "id": item.get("tool_use_id"), "content": str(content or "")[-20_000:],
                                 "error": bool(item.get("is_error"))})
    elif kind == "result" and event.get("is_error"):
        append(chat_id, {"role": "error", "text": str(event.get("result") or event.get("subtype"))})


def run(chat_id, cmd):
    code = None
    try:
        process = subprocess.Popen(cmd, cwd=SRV_ROOT, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, stdin=subprocess.DEVNULL,
                                   text=True, env={**os.environ, "HOMIE_SOURCE": "cli"})
        running[chat_id] = process
        for line in process.stdout:
            try:
                handle_event(chat_id, json.loads(line))
            except (ValueError, KeyError, TypeError, AttributeError):
                if line.strip():
                    append(chat_id, {"role": "error", "text": line.strip()})
        code = process.wait()
        if code not in (0, -15):  # -15: stopped by the user
            append(chat_id, {"role": "error", "text": f"claude exited with code {code}"})
    except OSError as error:
        append(chat_id, {"role": "error", "text": f"could not start claude: {error}"})
    finally:
        if text := partial.pop(chat_id, ""):  # stopped while writing: keep what it had written
            append(chat_id, {"role": "assistant", "text": text})
        if code == -15:
            append(chat_id, {"role": "error", "text": "Stopped."})
        running.pop(chat_id, None)
        save_meta(chat_id)


def stop(chat_id):
    process = running.get(chat_id)
    if process:
        process.terminate()


class ChatHandler(BaseHTTPRequestHandler):
    def do_GET(self):
        self.route("GET")

    def do_POST(self):
        self.route("POST")

    def route(self, method):
        if not hmac.compare_digest(self.headers.get("X-Chat-Secret", ""), secret()):
            return self.send_json(403, {"error": "wrong or missing chat secret"})
        url = urlsplit(self.path)
        parts = url.path.strip("/").split("/")[2:]  # after "api/chat"
        if not url.path.startswith("/api/chat") or (parts and not CHAT_ID.match(parts[0])):
            return self.send_json(404, {"error": "unknown endpoint"})
        chat_id, action = (parts + ["", ""])[:2]
        if method == "GET" and not chat_id:
            return self.send_json(200, {"conversations": conversations(), "models": MODELS})
        if method == "POST" and not chat_id:
            new_id = secrets.token_hex(6)
            CHAT_DIR.mkdir(parents=True, exist_ok=True)
            save_meta(new_id, title="", model=self.body().get("model") if self.body().get("model") in MODELS else MODELS[1])
            return self.send_json(200, {"id": new_id})
        if not (CHAT_DIR / f"{chat_id}.json").exists():
            return self.send_json(404, {"error": "no such conversation"})
        if method == "GET" and not action:
            after = (parse_qs(url.query).get("after") or ["0"])[0]
            items, total = entries(chat_id, int(after) if after.isdigit() else 0)
            return self.send_json(200, {**meta(chat_id), "id": chat_id, "messages": items, "total": total,
                                        "running": chat_id in running, "partial": partial.get(chat_id, "")})
        if method != "POST":
            return self.send_json(404, {"error": "unknown endpoint"})
        if action == "send":
            body = self.body()
            text, images, model, context = body.get("text"), body.get("images") or [], body.get("model"), body.get("context") or ""
            if not isinstance(text, str) or not isinstance(images, list) or model not in MODELS or not isinstance(context, str):
                return self.send_json(400, {"error": 'body must be {"text": str, "images": [names], "model": "opus|sonnet|haiku", "context"?: str}'})
            if not send(chat_id, text, [str(name) for name in images], model, context[:500]):
                return self.send_json(409, {"error": "Claude is still answering"})
            return self.send_json(202, {"running": True})
        if action == "image":
            return self.save_image(chat_id)
        if action == "stop":
            stop(chat_id)
            return self.send_json(200, {"running": False})
        if action == "delete":
            if chat_id in running:
                return self.send_json(409, {"error": "Claude is still answering: stop it first"})
            for path in (CHAT_DIR / f"{chat_id}.json", CHAT_DIR / f"{chat_id}.jsonl"):
                path.unlink(missing_ok=True)
            shutil.rmtree(CHAT_DIR / chat_id, ignore_errors=True)
            return self.send_json(200, {"deleted": chat_id})
        self.send_json(404, {"error": "unknown endpoint"})

    def body(self):
        if not hasattr(self, "_body"):
            length = int(self.headers.get("Content-Length") or 0)
            try:
                self._body = json.loads(self.rfile.read(length)) if 0 < length <= MAX_BODY_BYTES else {}
            except ValueError:
                self._body = {}
            if not isinstance(self._body, dict):
                self._body = {}
        return self._body

    def save_image(self, chat_id):
        extension = IMAGE_TYPES.get(self.headers.get("Content-Type", ""))
        length = int(self.headers.get("Content-Length") or 0)
        if not extension or not 0 < length <= MAX_IMAGE_BYTES:
            return self.send_json(400, {"error": "send a PNG, JPEG, GIF or WebP image of at most 10 MB"})
        folder = CHAT_DIR / chat_id
        folder.mkdir(exist_ok=True)
        name = f"paste-{time.strftime('%Y%m%d-%H%M%S')}-{secrets.token_hex(2)}.{extension}"  # matches IMAGE_NAME
        (folder / name).write_bytes(self.rfile.read(length))
        self.send_json(200, {"name": name})

    def send_json(self, status, body):
        data = json.dumps(body).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def log_message(self, format, *args):
        pass  # polled several times a second: keep ~/Library/Logs/chat-server.log for errors


def serve():
    secret()
    CHAT_DIR.mkdir(parents=True, exist_ok=True)
    port = int(CONFIG["chat"]["port"])
    print(f"Chat server on 127.0.0.1:{port} (claude: {claude_bin()}, chats: {CHAT_DIR})", flush=True)
    ThreadingHTTPServer(("127.0.0.1", port), ChatHandler).serve_forever()
