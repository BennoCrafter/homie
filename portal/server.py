"""Portal web server.

Code and user data are kept apart:
  ./html      the app (HTML, CSS, JS) — served at /
  DATA_DIR    config.json plus any images it references — served at /data/,
              and /config.json is answered from DATA_DIR/config.json

On start, DATA_DIR/config.json is created from default_config.json if missing.
Everything is sent with `Cache-Control: no-cache`, so edits show up without a
hard refresh. Standard library only.

/status is a page showing whether each service answers; /api/status returns the
same as JSON, /api/status?i=<n> just the n-th visible service. The checks run
here on the server, not in the browser.

Host actions: the portal has no Docker access. POST /api/<action>/<app> (update,
restart, stop, start, logs, check, self-update, watch) drops DATA_DIR/requests/<action>@<app>,
which `homie process-requests` on the host picks up. homie writes the results:
updates.json (state and versions per app), updates-log.jsonl (history),
health.json (checks from `homie watch`) and logs/<app>.log. POST
/api/autoupdate/<app> with {"enabled": bool} edits autoupdate.json, read by the
nightly `homie auto-update`. GET /api/updates returns all of it.

POST /api/config replaces config.json (used by /admin), keeping config.json.bak.

Environment:
  PORT         port to listen on (default: 80)
  DATA_DIR     folder with config.json and images (default: ./data)
  STATUS_HOST  host used to check port-based services (default: the host the
               portal was opened with). Inside Docker, "localhost" is the
               container itself, so docker-compose.yml sets host.docker.internal.
"""

import json
import os
import re
import shutil
import ssl
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlsplit

APP_DIR = os.path.dirname(os.path.abspath(__file__))
HTML_DIR = os.path.join(APP_DIR, "html")
DEFAULT_CONFIG_PATH = os.path.join(APP_DIR, "default_config.json")
DATA_DIR = os.path.abspath(os.environ.get("DATA_DIR", os.path.join(APP_DIR, "data")))
CONFIG_PATH = os.path.join(DATA_DIR, "config.json")
DATA_URL_PREFIX = "/data/"
REQUESTS_DIR = os.path.join(DATA_DIR, "requests")
UPDATES_PATH = os.path.join(DATA_DIR, "updates.json")
AUTOUPDATE_PATH = os.path.join(DATA_DIR, "autoupdate.json")
UPDATES_LOG_PATH = os.path.join(DATA_DIR, "updates-log.jsonl")
UPDATES_LOG_SHOWN = 50
HEALTH_PATH = os.path.join(DATA_DIR, "health.json")
# What /admin may ask homie on the host to do; the target is an app name, "all" or "homie"
HOST_ACTIONS = ("update", "restart", "stop", "start", "logs", "check", "self-update", "watch")
MAX_CONFIG_BYTES = 1_000_000
# Compose app folder names; srv on the host also checks the name is a real app
APP_NAME = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$")

PORT = int(os.environ.get("PORT", "80"))
STATUS_HOST = os.environ.get("STATUS_HOST", "").strip()
STATUS_TIMEOUT_S = 4

# Self-signed certificates are common on a home server; we only care whether something answers.
INSECURE_SSL = ssl.create_default_context()
INSECURE_SSL.check_hostname = False
INSECURE_SSL.verify_mode = ssl.CERT_NONE


class PortalHandler(SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Cache-Control", "no-cache")
        super().end_headers()

    def do_GET(self):
        path = urlsplit(self.path).path
        if path == "/api/status":
            self.send_status_json()
        elif path == "/api/updates":
            self.send_json(200, {
                "status": read_json(UPDATES_PATH, {}),
                "auto": read_json(AUTOUPDATE_PATH, []),
                "log": read_log(UPDATES_LOG_PATH, UPDATES_LOG_SHOWN),
                "health": read_json(HEALTH_PATH, None),
            })
        else:
            super().do_GET()

    def do_POST(self):
        # A custom header forces a CORS preflight (which we never answer), so other sites can't post here.
        if self.headers.get("X-Portal") != "1":
            return self.send_json(403, {"error": "missing X-Portal header"})
        if urlsplit(self.path).path == "/api/config":
            return self.save_config()
        match = re.fullmatch(r"/api/([a-z-]+)/([^/]+)", urlsplit(self.path).path)
        if not match or not APP_NAME.match(match[2]) or match[1] not in (*HOST_ACTIONS, "autoupdate"):
            return self.send_json(404, {"error": "unknown endpoint or app"})
        action, app = match.groups()
        if action != "autoupdate":
            # "<action>@<app>": '@' can't appear in an app name, so homie on the host can split it safely
            os.makedirs(REQUESTS_DIR, exist_ok=True)
            open(os.path.join(REQUESTS_DIR, f"{action}@{app}"), "w").close()
            return self.send_json(202, {"requested": action, "app": app, "at": int(time.time())})
        try:
            enabled = json.loads(self.rfile.read(int(self.headers.get("Content-Length") or 0)) or b"{}")["enabled"]
            if not isinstance(enabled, bool):
                raise TypeError
        except (ValueError, KeyError, TypeError):
            return self.send_json(400, {"error": 'body must be {"enabled": true|false}'})
        auto = set(read_json(AUTOUPDATE_PATH, []))
        auto.add(app) if enabled else auto.discard(app)
        write_json(AUTOUPDATE_PATH, sorted(auto))
        self.send_json(200, {"auto": sorted(auto)})

    def save_config(self):
        """Replace config.json with the posted one; the previous version is kept as config.json.bak."""
        length = int(self.headers.get("Content-Length") or 0)
        if length > MAX_CONFIG_BYTES:
            return self.send_json(413, {"error": "config too large"})
        try:
            config = json.loads(self.rfile.read(length))
            if not isinstance(config, dict) or not isinstance(config.get("services", []), list):
                raise ValueError("expected an object with a services list")
            if not all(isinstance(s, dict) and str(s.get("name", "")).strip() for s in config.get("services", [])):
                raise ValueError("every service needs a name")
        except ValueError as error:
            return self.send_json(400, {"error": str(error)})
        if os.path.exists(CONFIG_PATH):
            shutil.copyfile(CONFIG_PATH, CONFIG_PATH + ".bak")
        write_json(CONFIG_PATH, config)
        self.send_json(200, {"saved": True})

    def send_status_json(self):
        try:
            with open(CONFIG_PATH, encoding="utf-8") as file:
                config = json.load(file)
            # Same host/protocol logic as serviceUrl() in html/js/portal.js, seen from the request.
            request_host = urlsplit("//" + self.headers.get("Host", "localhost")).hostname or "localhost"
            protocol = self.headers.get("X-Forwarded-Proto", "http")
            host = STATUS_HOST or request_host
            index = parse_qs(urlsplit(self.path).query).get("i")
            if index is None:
                status, body = 200, status_report(config, host, protocol)
            else:
                # One service by its position among the visible ones, so /status can fill in row by row
                status, body = 200, check_service(visible_services(config)[service_index(index[0])], host, protocol)
        except IndexError:
            status, body = 404, {"error": "no such service"}
        except (OSError, ValueError) as error:
            status, body = 500, {"error": f"Could not read config.json: {error}"}
        self.send_json(status, body)

    def send_json(self, status, body):
        data = json.dumps(body, indent=2).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def translate_path(self, path):
        url_path = urlsplit(path).path
        if url_path == "/config.json":
            return CONFIG_PATH
        if url_path in ("/status", "/admin"):
            return os.path.join(HTML_DIR, url_path[1:] + ".html")
        if url_path.startswith(DATA_URL_PREFIX):
            # Reuse the base class's safe path handling (strips "..", etc.), rooted at DATA_DIR.
            html_dir, self.directory = self.directory, DATA_DIR
            try:
                return super().translate_path(path[len(DATA_URL_PREFIX) - 1 :])
            finally:
                self.directory = html_dir
        return super().translate_path(path)


def service_url(service: dict, host: str, protocol: str) -> str:
    """`url` wins; otherwise build one from port/path. Mirrors serviceUrl() in html/js/portal.js."""
    protocol = service.get("protocol") or protocol
    url = str(service.get("url") or "").strip()
    if url.startswith("/"):  # path on the portal's own host
        return f"{protocol}://{service.get('host') or host}{url}"
    if url:
        return url if re.match(r"^[a-z][a-z0-9+.-]*://", url, re.I) else f"{protocol}://{url}"
    port = f":{service['port']}" if service.get("port") else ""
    return f"{protocol}://{service.get('host') or host}{port}{service.get('path') or '/'}"


def check_service(service: dict, host: str, protocol: str) -> dict:
    """Any HTTP answer (even 404 or 500) counts as up; no connection or a timeout counts as down."""
    url = service_url(service, host, protocol)
    result = {"name": service.get("name", ""), "group": service.get("group", ""), "url": url}
    started = time.monotonic()
    try:
        request = urllib.request.Request(url, headers={"User-Agent": "portal-status"})
        with urllib.request.urlopen(request, timeout=STATUS_TIMEOUT_S, context=INSECURE_SSL) as response:
            http_status = response.status
    except urllib.error.HTTPError as error:
        http_status = error.code
    except Exception as error:  # URLError, timeouts, bad URLs, …
        reason = getattr(error, "reason", error)
        message = getattr(reason, "strerror", None) or str(reason)  # "Connection refused", not "[Errno 61] …"
        return {**result, "status": "down", "httpStatus": None, "latencyMs": None, "error": message}
    latency = round((time.monotonic() - started) * 1000)
    return {**result, "status": "up", "httpStatus": http_status, "latencyMs": latency, "error": None}


def service_index(value: str) -> int:
    if not value.isdigit():
        raise IndexError(value)
    return int(value)


def visible_services(config: dict) -> list:
    return [s for s in config.get("services", []) if not s.get("hidden")]


def status_report(config: dict, host: str, protocol: str) -> dict:
    services = visible_services(config)
    with ThreadPoolExecutor(max_workers=max(1, min(16, len(services)))) as pool:
        results = list(pool.map(lambda service: check_service(service, host, protocol), services))
    up = sum(result["status"] == "up" for result in results)
    return {
        "checkedAt": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "summary": {"total": len(results), "up": up, "down": len(results) - up},
        "services": results,
    }


def read_json(path: str, default):
    try:
        with open(path, encoding="utf-8") as file:
            return json.load(file)
    except (OSError, ValueError):
        return default


def read_log(path: str, count: int) -> list:
    """Newest `count` entries of a JSON-lines file, newest first; unreadable lines are skipped."""
    try:
        with open(path, encoding="utf-8") as file:
            lines = file.readlines()[-count:]
    except OSError:
        return []
    entries = []
    for line in reversed(lines):
        try:
            entries.append(json.loads(line))
        except ValueError:
            pass
    return entries


def write_json(path: str, value) -> None:
    tmp = f"{path}.tmp"
    with open(tmp, "w", encoding="utf-8") as file:
        json.dump(value, file, indent=2)
    os.replace(tmp, path)


def ensure_config() -> None:
    if os.path.exists(CONFIG_PATH):
        return
    os.makedirs(DATA_DIR, exist_ok=True)
    shutil.copyfile(DEFAULT_CONFIG_PATH, CONFIG_PATH)
    print(f"Created {CONFIG_PATH} from default_config.json", flush=True)


def main() -> None:
    ensure_config()
    print(f"Portal listening on :{PORT}, serving {HTML_DIR} (data: {DATA_DIR})", flush=True)
    handler = partial(PortalHandler, directory=HTML_DIR)
    ThreadingHTTPServer(("", PORT), handler).serve_forever()


if __name__ == "__main__":
    main()
