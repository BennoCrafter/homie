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
restart, stop, start, logs, check, self-update, watch, and for the Backups page backup,
offsite, timemachine, backup-status) drops DATA_DIR/requests/<action>@<app>,
which `homie process-requests` on the host picks up. homie writes the results:
updates.json (state and versions per app), updates-log.jsonl (history),
health.json (checks from `homie watch`), backups.json and logs/<app>.log. POST
/api/autoupdate/<app> with {"enabled": bool} edits autoupdate.json, read by the
nightly `homie auto-update`; POST /api/timemachine-register/all with the same body
writes timemachine.json (homie shows and watches Time Machine only when registered).
GET /api/updates returns all of it.

Admin password (auth.py): /admin, every POST to /api/ and /data/logs/ need a session cookie;
/, /status and the read-only APIs the dashboard uses stay open. Without a session /admin
shows login.html, which sets the password on the first visit (POST /api/auth/setup) and
logs in afterwards (POST /api/auth/login); POST /api/auth/logout ends the session.
DATA_DIR/auth.json is never served.

Chat (/admin#chat): GET and POST /api/chat/... go, after the password check, to
`homie chat-server` on the host (CHAT_URL), which runs Claude Code there. The portal
adds the secret from DATA_DIR/chat-secret (written by the chat server, never served);
DATA_DIR/chat/ (conversations, pasted images) is served only with a session.

Server (/admin#server): GET /api/stats touches DATA_DIR/stats-wanted and returns stats.json, which
`homie daemon` keeps fresh while it is asked for (lib/stats.py); {"waiting": true} until then.

VPN (/admin#vpn, set up with `homie setup vpn`): GET /api/vpn returns vpn.json (on/off,
which apps go through it and what they do while it's off), vpn-status.json from homie, the
tunnel's state and public IP from gluetun's control server (VPN_CONTROL_URL) and this
server's own public IP. POST /api/vpn stores vpn.json and requests vpn@all, which makes
homie apply it; POST /api/vpn-status/all has homie refresh vpn-status.json (traffic).
GET /api/vpn/status is the open, read-only summary (enabled, connected, tunnel and direct IP,
routed apps, traffic) for scripts and Home Assistant.

POST /api/config replaces config.json (used by /admin), keeping config.json.bak.

Icons: POST /api/icon?name=<file> stores the body in DATA_DIR/icons/ (served at
/data/icons/), GET /api/icons lists them. GET /api/favicon?i=<n> fetches the
favicon of the n-th service (in config order) from the service itself.

Environment:
  PORT         port to listen on (default: 80)
  DATA_DIR     folder with config.json and images (default: ./data)
  STATUS_HOST  host used to check port-based services (default: the host the
               portal was opened with). Inside Docker, "localhost" is the
               container itself, so docker-compose.yml sets host.docker.internal.
  CHAT_URL     `homie chat-server` (default: http://host.docker.internal:8790)
  VPN_CONTROL_URL  gluetun's control server (default: http://host.docker.internal:8012)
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
from urllib.parse import parse_qs, unquote, urljoin, urlsplit

import auth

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
BACKUPS_PATH = os.path.join(DATA_DIR, "backups.json")
TIMEMACHINE_PATH = os.path.join(DATA_DIR, "timemachine.json")
AUTH_PATH = os.path.join(DATA_DIR, "auth.json")
# Files in DATA_DIR never served at /data/, and folders served only with a session
PRIVATE_DATA = ("auth.json", "auth.json.tmp", "chat-secret")
ADMIN_DATA = ("logs/", "chat/", "stats")
CHAT_SECRET_PATH = os.path.join(DATA_DIR, "chat-secret")
CHAT_URL = os.environ.get("CHAT_URL", "http://host.docker.internal:8790").rstrip("/")
MAX_CHAT_BODY_BYTES = 10_500_000  # a pasted image
VPN_PATH = os.path.join(DATA_DIR, "vpn.json")
VPN_STATUS_PATH = os.path.join(DATA_DIR, "vpn-status.json")
VPN_CONTROL_URL = os.environ.get("VPN_CONTROL_URL", "http://host.docker.internal:8012").rstrip("/")
STATS_PATH = os.path.join(DATA_DIR, "stats.json")
STATS_WANTED_PATH = os.path.join(DATA_DIR, "stats-wanted")
STATS_FRESH_S = 30  # older means the daemon isn't writing it
PUBLIC_IP_URL = "https://ipinfo.io/json"
PUBLIC_IP_CACHE_S = 600
# What /admin may ask homie on the host to do; the target is an app name, "all" or "homie"
HOST_ACTIONS = ("update", "restart", "stop", "start", "logs", "check", "self-update", "watch", "backup", "offsite", "timemachine", "backup-status", "vpn-status")
# Switches the portal stores itself: body {"enabled": bool}
TOGGLES = ("autoupdate", "timemachine-register")
MAX_CONFIG_BYTES = 1_000_000
# Compose app folder names; srv on the host also checks the name is a real app
APP_NAME = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$")
ICONS_DIR = os.path.join(DATA_DIR, "icons")
ICON_NAME = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,63}\.(png|jpe?g|gif|svg|webp|ico|avif)$", re.I)
MAX_ICON_BYTES = 2_000_000
# <link rel="apple-touch-icon" href=…> / rel="icon" / rel="shortcut icon"; attribute order varies
ICON_LINK = re.compile(r"<link\b[^>]*>", re.I)

PORT = int(os.environ.get("PORT", "80"))
STATUS_HOST = os.environ.get("STATUS_HOST", "").strip()
STATUS_TIMEOUT_S = 4

# Self-signed certificates are common on a home server; we only care whether something answers.
INSECURE_SSL = ssl.create_default_context()
INSECURE_SSL.check_hostname = False
INSECURE_SSL.verify_mode = ssl.CERT_NONE


class PortalHandler(SimpleHTTPRequestHandler):
    cache_control = "no-cache"

    def end_headers(self):
        self.send_header("Cache-Control", self.cache_control)
        if urlsplit(self.path).path.startswith(DATA_URL_PREFIX):
            # Uploaded files (an SVG icon opened directly) must not run scripts on the portal's origin
            self.send_header("Content-Security-Policy", "sandbox")
        super().end_headers()

    def logged_in(self):
        return auth.valid(AUTH_PATH, auth.cookie_token(self.headers.get("Cookie")))

    def do_GET(self):
        path = urlsplit(self.path).path
        if path.startswith(DATA_URL_PREFIX):
            name = data_name(path)
            if name in PRIVATE_DATA:
                return self.send_json(404, {"error": "not found"})
            if name.startswith(ADMIN_DATA) and not self.logged_in():
                return self.send_json(401, {"error": "log in on /admin first"})
        if path in ("/admin", "/admin.html") and not self.logged_in():
            self.path = "/login.html"  # same URL, so reloading after logging in shows /admin
            return super().do_GET()
        if path.startswith("/api/chat"):
            if not self.logged_in():
                return self.send_json(401, {"error": "log in on /admin first"})
            self.proxy_chat()
        elif path == "/api/vpn":
            if not self.logged_in():
                return self.send_json(401, {"error": "log in on /admin first"})
            self.send_json(200, {
                "state": read_json(VPN_PATH, {"enabled": False, "apps": {}}),
                "status": read_json(VPN_STATUS_PATH, None),  # null: `homie setup vpn` never ran
                "applied": next((e for e in read_log(UPDATES_LOG_PATH, UPDATES_LOG_SHOWN) if e.get("action") == "vpn"), None),
                "tunnel": vpn_tunnel(),
                "direct": public_ip(),
            })
        elif path == "/api/stats":
            if not self.logged_in():
                return self.send_json(401, {"error": "log in on /admin first"})
            open(STATS_WANTED_PATH, "a").close()
            os.utime(STATS_WANTED_PATH)
            stats = read_json(STATS_PATH, None)
            fresh = stats and time.time() - stats.get("at", 0) < STATS_FRESH_S
            self.send_json(200, stats if fresh else {"waiting": True})
        elif path == "/api/vpn/status":
            self.send_json(200, vpn_summary())
        elif path == "/api/auth":
            self.send_json(200, {"passwordSet": auth.password_set(AUTH_PATH), "loggedIn": self.logged_in()})
        elif path == "/api/status":
            self.send_status_json()
        elif path == "/api/updates":
            self.send_json(200, {
                "status": read_json(UPDATES_PATH, {}),
                "auto": read_json(AUTOUPDATE_PATH, []),
                "log": read_log(UPDATES_LOG_PATH, UPDATES_LOG_SHOWN),
                "health": read_json(HEALTH_PATH, None),
                "backups": read_json(BACKUPS_PATH, None),
                "timeMachineRegistered": bool(read_json(TIMEMACHINE_PATH, {}).get("registered")),
            })
        elif path == "/api/icons":
            names = sorted(n for n in os.listdir(ICONS_DIR) if ICON_NAME.match(n)) if os.path.isdir(ICONS_DIR) else []
            self.send_json(200, [f"data/icons/{name}" for name in names])
        elif path == "/api/favicon":
            self.send_favicon()
        else:
            super().do_GET()

    def do_POST(self):
        # A custom header forces a CORS preflight (which we never answer), so other sites can't post here.
        if self.headers.get("X-Portal") != "1":
            return self.send_json(403, {"error": "missing X-Portal header"})
        if urlsplit(self.path).path.startswith("/api/auth/"):
            return self.handle_auth(urlsplit(self.path).path)
        if not self.logged_in():
            return self.send_json(401, {"error": "log in on /admin first"})
        if urlsplit(self.path).path.startswith("/api/chat"):
            return self.proxy_chat()
        if urlsplit(self.path).path == "/api/config":
            return self.save_config()
        if urlsplit(self.path).path == "/api/vpn":
            return self.save_vpn()
        if urlsplit(self.path).path == "/api/icon":
            return self.save_icon()
        match = re.fullmatch(r"/api/([a-z-]+)/([^/]+)", urlsplit(self.path).path)
        if not match or not APP_NAME.match(match[2]) or match[1] not in (*HOST_ACTIONS, *TOGGLES):
            return self.send_json(404, {"error": "unknown endpoint or app"})
        action, app = match.groups()
        if action not in TOGGLES:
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
        if action == "timemachine-register":
            write_json(TIMEMACHINE_PATH, {"registered": enabled})
            return self.send_json(200, {"registered": enabled})
        auto = set(read_json(AUTOUPDATE_PATH, []))
        auto.add(app) if enabled else auto.discard(app)
        write_json(AUTOUPDATE_PATH, sorted(auto))
        self.send_json(200, {"auto": sorted(auto)})

    def handle_auth(self, path):
        token = auth.cookie_token(self.headers.get("Cookie"))
        if path == "/api/auth/logout":
            auth.logout(AUTH_PATH, token)
            return self.send_json(200, {"loggedIn": False}, {"Set-Cookie": auth.set_cookie("")})
        try:
            password = json.loads(self.rfile.read(min(int(self.headers.get("Content-Length") or 0), 10_000)) or b"{}")["password"]
            if not isinstance(password, str):
                raise TypeError
        except (ValueError, KeyError, TypeError):
            return self.send_json(400, {"error": 'body must be {"password": "…"}'})
        if path == "/api/auth/setup":
            if len(password) < auth.MIN_LENGTH:
                return self.send_json(400, {"error": f"use at least {auth.MIN_LENGTH} characters"})
            token = auth.set_password(AUTH_PATH, password)
            if not token:
                return self.send_json(409, {"error": "a password is set already"})
        elif path == "/api/auth/login":
            token = auth.login(AUTH_PATH, password, self.client_address[0])
            if token == "wait":
                return self.send_json(429, {"error": "too many wrong passwords, try again in a few minutes"})
            if not token:
                return self.send_json(401, {"error": "wrong password"})
        else:
            return self.send_json(404, {"error": "unknown endpoint"})
        self.send_json(200, {"loggedIn": True}, {"Set-Cookie": auth.set_cookie(token)})

    def proxy_chat(self):
        """Forward to `homie chat-server` on the host and pass its answer back."""
        length = int(self.headers.get("Content-Length") or 0)
        if length > MAX_CHAT_BODY_BYTES:
            return self.send_json(413, {"error": "too large"})
        body = self.rfile.read(length) if self.command == "POST" else None
        try:
            with open(CHAT_SECRET_PATH, encoding="utf-8") as file:
                secret = file.read().strip()
            request = urllib.request.Request(CHAT_URL + self.path, data=body, method=self.command, headers={
                "X-Chat-Secret": secret, "Content-Type": self.headers.get("Content-Type", "application/json")})
            with urllib.request.urlopen(request, timeout=30) as response:
                status, data = response.status, response.read()
        except urllib.error.HTTPError as error:
            status, data = error.code, error.read()
        except OSError as error:  # no secret yet, connection refused, timeout
            return self.send_json(502, {"error": f"The chat server on the host is not reachable ({getattr(error, 'reason', error)}). "
                                                 "It runs with `homie daemon`; see ~/Library/Logs/chat-server.log."})
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def save_vpn(self):
        """Store vpn.json and have homie apply it: {"enabled": bool, "apps": {app: {"route": bool, "off": "direct"|"pause"}}}."""
        try:
            body = json.loads(self.rfile.read(min(int(self.headers.get("Content-Length") or 0), MAX_CONFIG_BYTES)) or b"{}")
            routes = body["apps"]
            if not isinstance(body["enabled"], bool) or not isinstance(routes, dict):
                raise TypeError
            state = {"enabled": body["enabled"], "apps": {
                app: {"route": route["route"] is True, "off": "pause" if route.get("off") == "pause" else "direct"}
                for app, route in routes.items() if APP_NAME.match(app)}}
        except (ValueError, KeyError, TypeError, AttributeError):
            return self.send_json(400, {"error": 'body must be {"enabled": bool, "apps": {"<app>": {"route": bool, "off": "direct"|"pause"}}}'})
        write_json(VPN_PATH, state)
        os.makedirs(REQUESTS_DIR, exist_ok=True)
        open(os.path.join(REQUESTS_DIR, "vpn@all"), "w").close()
        self.send_json(202, {**state, "at": int(time.time())})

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

    def save_icon(self):
        name = (parse_qs(urlsplit(self.path).query).get("name") or [""])[0]
        length = int(self.headers.get("Content-Length") or 0)
        if not ICON_NAME.match(name):
            return self.send_json(400, {"error": "name must be a file name ending in .png, .jpg, .svg, .webp, .gif, .ico or .avif"})
        if not 0 < length <= MAX_ICON_BYTES:
            return self.send_json(413, {"error": "icon must be at most 2 MB"})
        os.makedirs(ICONS_DIR, exist_ok=True)
        with open(os.path.join(ICONS_DIR, name), "wb") as file:
            file.write(self.rfile.read(length))
        self.send_json(200, {"icon": f"data/icons/{name}"})

    def send_favicon(self):
        """The service's own icon, fetched here so it works for any port or host the browser can't read."""
        try:
            with open(CONFIG_PATH, encoding="utf-8") as file:
                services = json.load(file).get("services", [])
            service = services[service_index((parse_qs(urlsplit(self.path).query).get("i") or [""])[0])]
            request_host = urlsplit("//" + self.headers.get("Host", "localhost")).hostname or "localhost"
            found = fetch_favicon(service_url(service, STATUS_HOST or request_host, self.headers.get("X-Forwarded-Proto", "http")))
        except (OSError, ValueError, IndexError):
            found = None
        if not found:
            return self.send_json(404, {"error": "no favicon"})
        data, content_type = found
        self.cache_control = "max-age=86400"
        self.send_response(200)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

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

    def send_json(self, status, body, headers=None):
        data = json.dumps(body, indent=2).encode("utf-8")
        self.send_response(status)
        for name, value in (headers or {}).items():
            self.send_header(name, value)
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


def data_name(url_path: str) -> str:
    """"/data/x/../auth.json" -> "auth.json": the file a /data/ URL ends up at, relative to DATA_DIR."""
    return os.path.normpath("/" + unquote(url_path[len(DATA_URL_PREFIX):])).lstrip("/")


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


def fetch(url: str, limit: int):
    request = urllib.request.Request(url, headers={"User-Agent": "portal"})
    with urllib.request.urlopen(request, timeout=STATUS_TIMEOUT_S, context=INSECURE_SSL) as response:
        return response.read(limit), response.headers.get_content_type(), response.url


def icon_links(html: str, base: str) -> list:
    """Icon URLs a page declares, apple-touch-icon (bigger) first."""
    links = []
    for tag in ICON_LINK.findall(html):
        rel = re.search(r"""rel\s*=\s*["']?([^"'>]+)""", tag, re.I)
        href = re.search(r"""href\s*=\s*["']?([^"' >]+)""", tag, re.I)
        if rel and href and {"icon", "apple-touch-icon"} & set(rel[1].lower().split()):
            links.append((0 if "apple-touch-icon" in rel[1].lower() else 1, urljoin(base, href[1])))
    return [url for _, url in sorted(links, key=lambda link: link[0])]


def fetch_favicon(page_url: str):
    """(bytes, content type) of the first icon that loads: declared ones, then /favicon.ico; None if none."""
    try:
        html, _, final_url = fetch(page_url, 512_000)
        candidates = icon_links(html.decode("utf-8", "replace"), final_url)
    except Exception:
        final_url, candidates = page_url, []
    for url in [*candidates, urljoin(final_url, "/favicon.ico")]:
        try:
            data, content_type, _ = fetch(url, MAX_ICON_BYTES)
        except Exception:
            continue
        if data and (content_type.startswith("image/") or url.endswith(".ico")):
            return data, content_type if content_type.startswith("image/") else "image/x-icon"
    return None


def vpn_tunnel() -> dict:
    """gluetun's view: {"status": "running"|"stopped", "ip", "country", "city"}, or {"error"} when it doesn't answer."""
    try:
        status = json.loads(fetch(f"{VPN_CONTROL_URL}/v1/vpn/status", 10_000)[0])
        public = json.loads(fetch(f"{VPN_CONTROL_URL}/v1/publicip/ip", 10_000)[0])
    except Exception as error:  # gluetun stopped or not set up
        return {"error": str(getattr(error, "reason", error))}
    return {"status": status.get("status"), "ip": public.get("public_ip"), "country": public.get("country"), "city": public.get("city")}


def vpn_summary() -> dict:
    """GET /api/vpn/status, open like /api/updates (read-only, for scripts and Home Assistant)."""
    state = read_json(VPN_PATH, {"enabled": False, "apps": {}})
    status = read_json(VPN_STATUS_PATH, None)
    tunnel = vpn_tunnel() if status else {"error": "not set up"}
    return {
        "installed": status is not None,
        "enabled": bool(state.get("enabled")),
        "connected": bool(state.get("enabled") and tunnel.get("status") == "running" and tunnel.get("ip")),
        "tunnel": tunnel,
        "direct": public_ip(),
        "routed": sorted(app for app, route in state.get("apps", {}).items() if route.get("route")),
        "paused_when_off": sorted(app for app, route in state.get("apps", {}).items() if route.get("route") and route.get("off") == "pause"),
        "traffic": (status or {}).get("traffic"),
    }


_public_ip = {"at": 0, "value": None}


def public_ip() -> dict:
    """This server's own public IP and country (the portal's traffic doesn't use the VPN), cached a while."""
    if time.time() - _public_ip["at"] > PUBLIC_IP_CACHE_S:
        try:
            info = json.loads(fetch(PUBLIC_IP_URL, 10_000)[0])
            _public_ip["value"] = {"ip": info.get("ip"), "country": info.get("country"), "city": info.get("city")}
        except Exception as error:
            _public_ip["value"] = {"error": str(getattr(error, "reason", error))}
        _public_ip["at"] = time.time()
    return _public_ip["value"]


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
