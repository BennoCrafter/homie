"""pigeon: Discord notifications, one private channel per sender (github.com/BennoCrafter/pigeon).

Messages go out as Discord layout messages (components v2): a colored box with a heading, the text, and a
section per part (one per updated service), like a changelog."""

import json
import urllib.parse
import urllib.request

from homie.core import settings
from homie.notifiers import Notifier
from homie.plugins import Option, register

# when the server has no logo: homie's icon (pigeon fetches the picture itself and gives it to Discord)
AVATAR = "https://raw.githubusercontent.com/BennoCrafter/homie/main/web/public/icon.png"
LAYOUT = 1 << 15  # Discord's IS_COMPONENTS_V2 message flag
TEXT, SEPARATOR, CONTAINER = 10, 14, 17
MAX_TEXT = 3800  # Discord allows 4000 characters of text in one layout message
COLORS = {"ok": 0x57F287, "failed": 0xED4245, "problem": 0xFEE75C, "update": 0x5865F2, "info": 0x99AAB5}
ICONS = {"ok": "✅", "failed": "❌", "problem": "⚠️", "update": "⬆️", "info": "🔔"}


def layout(card: dict) -> dict:
    """A webhook message for the card: one box colored by status, the title, the text, then each section."""
    status = card.get("status", "info")
    parts = [f"## {ICONS.get(status, '')} {card['title']}".replace("##  ", "## ")]
    if card.get("text"):
        parts.append(card["text"])
    blocks = [{"type": TEXT, "content": "\n".join(parts)}]
    if card.get("sections"):
        blocks.append({"type": SEPARATOR, "divider": True, "spacing": 1})
    for section in card.get("sections") or []:
        blocks.append({"type": TEXT, "content": f"### {section['heading']}\n{section.get('text', '')}".strip()})
    if card.get("footer"):
        blocks += [
            {"type": SEPARATOR, "divider": False, "spacing": 1},
            {"type": TEXT, "content": f"-# {card['footer']}"},
        ]
    # keep under Discord's limit: shorten the longest blocks first
    while sum(len(b.get("content", "")) for b in blocks) > MAX_TEXT:
        longest = max((b for b in blocks if "content" in b), key=lambda b: len(b["content"]))
        longest["content"] = longest["content"][: max(len(longest["content"]) // 2, 40)].rstrip() + " …"
    container = {"type": CONTAINER, "accent_color": COLORS.get(status, COLORS["info"]), "components": blocks}
    return {"flags": LAYOUT, "components": [container]}


@register
class Pigeon(Notifier):
    name = "pigeon"
    label = "pigeon (Discord)"
    description = "Posts to Discord through pigeon. Each automation gets its own Discord channel, named after it."
    options = (
        Option("url", "pigeon URL", "http://localhost:8015", "Where pigeon listens; homie posts to <url>/notify."),
        Option(
            "prefix",
            "Channel prefix",
            "homie-",
            "Put before the automation's name to make the Discord channel, e.g. homie-backup.",
        ),
        Option(
            "avatar",
            "Picture",
            "",
            "The sender's picture, a URL pigeon can open. Empty: the dashboard's logo (Settings → Dashboard).",
        ),
    )

    def avatar(self) -> str:
        if self.values["avatar"]:
            return self.values["avatar"]
        logo = settings.load()["appearance"].get("logo") or ""
        if logo.startswith(("http://", "https://")):
            return logo
        host = urllib.parse.urlparse(self.values["url"]).hostname or ""
        if logo.startswith("/") and host in ("localhost", "127.0.0.1", "host.docker.internal"):
            # pigeon runs in a container on this Mac: it reaches homie's portal through the host
            return f"http://host.docker.internal:{settings.section('server')['port']}{logo}"
        return AVATAR

    def send(self, title: str, message: str, source: str, card: dict | None = None) -> None:
        body = {
            "id_name": f"{self.values['prefix']}{source}"[:90],
            "display_name": settings.section("server")["name"] or "homie",
            "avatar_url": self.avatar(),
            "content": layout(card or {"title": title, "text": message}),
        }
        request = urllib.request.Request(
            f"{self.values['url'].rstrip('/')}/notify",
            data=json.dumps(body).encode(),
            headers={"Content-Type": "application/json"},
        )
        urllib.request.urlopen(request, timeout=10).close()
