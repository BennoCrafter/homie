"""Notification channels. A channel is an instance of a notifier plugin, made in Settings → Channels.

Besides title and text, a message can carry a card for channels that lay messages out (pigeon → Discord):
  {"status": "ok" | "failed" | "problem" | "update" | "info", "title": "…", "text": "markdown",
   "sections": [{"heading": "…", "text": "markdown"}], "footer": "…"}
Channels that don't lay out (Home Assistant) send the title and text.
"""

import inspect
import logging
import re

from homie import plugins
from homie.core import settings

log = logging.getLogger("homie.notifiers")


class Notifier(plugins.Plugin):
    kind = "notifier"

    def send(self, title: str, message: str, source: str, card: dict | None = None) -> None:
        """Deliver one message; raise with what went wrong. `source` is who sent it (an automation's name).
        `card` is the same message laid out (see above), for channels that can show it."""
        raise NotImplementedError

    def test(self) -> str:
        self.send("homie", "Test message from homie", "homie-test")
        return "Sent a test message"


def channel(channel_id: str) -> Notifier:
    for c in settings.load()["channels"]:
        if c["id"] == channel_id:
            cls = plugins.get("notifier", c["type"])
            return cls(settings.values(cls, c.get("options", {}), f"channel.{channel_id}"))
    raise ValueError(f"no channel {channel_id!r}")


def send(
    channel_ids: list[str], title: str, message: str, source: str = "homie", card: dict | None = None
) -> list[str]:
    """Send to every channel; a broken channel never breaks the sender. Returns the errors."""
    errors = []
    for cid in channel_ids:
        try:
            n = channel(cid)
            if card and "card" in inspect.signature(n.send).parameters:  # notifiers written before cards
                n.send(title, message, slug(source), card=card)
            else:
                n.send(title, message, slug(source))
        except Exception as error:
            log.warning("channel %s: %s", cid, error)
            errors.append(f"{cid}: {error}")
    return errors


def slug(text: str) -> str:
    return re.sub(r"[^a-z0-9_-]+", "-", text.lower()).strip("-") or "homie"
