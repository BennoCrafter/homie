"""pigeon: Discord notifications, one private channel per sender (github.com/BennoCrafter/pigeon)."""

import json
import urllib.request

from homie.notifiers import Notifier
from homie.plugins import Option, register

# Discord fetches the avatar itself, so it must be public: the icon in homie's repo
AVATAR = "https://raw.githubusercontent.com/BennoCrafter/homie/main/web/public/icon.png"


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
    )

    def send(self, title: str, message: str, source: str) -> None:
        body = {
            "id_name": f"{self.values['prefix']}{source}"[:90],
            "display_name": "homie",
            "avatar_url": AVATAR,
            "content": {"content": f"**{title}**\n{message}"[:1900]},
        }
        request = urllib.request.Request(
            f"{self.values['url'].rstrip('/')}/notify",
            data=json.dumps(body).encode(),
            headers={"Content-Type": "application/json"},
        )
        urllib.request.urlopen(request, timeout=10).close()
