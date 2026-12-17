"""Home Assistant: a push to the phone app, or a notification in HA's panel."""

import json
import urllib.request

from homie.notifiers import Notifier
from homie.plugins import Option, register


@register
class HomeAssistant(Notifier):
    name = "homeassistant"
    label = "Home Assistant"
    description = "Sends through a Home Assistant notify service, e.g. your phone's companion app."
    options = (
        Option("url", "Home Assistant URL", "", placeholder="http://192.168.178.64:8123"),
        Option("token", "Access token", "", "A long-lived access token (your HA profile → Security).", secret=True),
        Option(
            "service",
            "Notify service",
            "persistent_notification",
            "e.g. mobile_app_iphone for a push; persistent_notification shows it in HA only.",
        ),
    )

    def send(self, title: str, message: str, source: str, card: dict | None = None) -> None:
        if not self.values["url"] or not self.values["token"]:
            raise ValueError("URL and access token are needed")
        request = urllib.request.Request(
            f"{self.values['url'].rstrip('/')}/api/services/notify/{self.values['service']}",
            data=json.dumps({"title": title, "message": message}).encode(),
            headers={"Authorization": f"Bearer {self.values['token']}", "Content-Type": "application/json"},
        )
        urllib.request.urlopen(request, timeout=10).close()
