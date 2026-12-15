"""homie's own settings, one section each. Read them with settings.section("<name>")."""

from homie.plugins import Option, Plugin, register


class Section(Plugin):
    kind = "section"


@register
class Server(Section):
    name = "server"
    label = "Server"
    description = "This Mac as homie and your apps see it."
    options = (
        Option("name", "Name", "homeserver", "Shown in the portal's title and in notifications."),
        Option(
            "host",
            "Host for links",
            "",
            "Hostname the dashboard links to for apps without a route, e.g. minibob.local. Empty: the host you opened the portal with.",
        ),
        Option("timezone", "Time zone", "Europe/Berlin", "Passed to every app as TZ; schedules use it too."),
        Option(
            "port", "Portal port", 8000, "Where homie serve listens. Restart homie after changing it.", min=1, max=65535
        ),
    )


@register
class Caddy(Section):
    name = "caddy"
    label = "Caddy routes"
    description = (
        "Give apps a subdomain: stack new and route add write them into your Caddyfile, and dashboard links use them."
    )
    options = (
        Option(
            "file",
            "Caddyfile",
            "",
            "Path to the Caddyfile, e.g. ~/srv/apps/caddy/Caddyfile. Empty: no routes.",
            placeholder="~/srv/apps/caddy/Caddyfile",
        ),
        Option("domain", "Domain", "", "Apps get <name>.<domain>.", placeholder="minibob.example.com"),
    )


@register
class Git(Section):
    name = "git"
    label = "Git"
    description = "~/srv is a git repo; homie commits every change it makes to apps, automations and settings."
    options = (
        Option(
            "remote",
            "Push to",
            "",
            "A git remote URL to push every commit to. Empty: local only.",
            placeholder="git@github.com:you/srv.git",
        ),
    )


@register
class Docs(Section):
    name = "docs"
    label = "Docs site"
    description = "stack new adds a stub page per app to a docs repo (Starlight)."
    options = (
        Option("repo", "Repo", "", "Local clone of the docs site. Empty: no stub pages.", placeholder="~/srv/docs"),
        Option("url", "URL", "", "Where the docs are served, linked from the portal."),
    )


@register
class Health(Section):
    name = "health"
    label = "Health checks"
    description = "Limits for the built-in checks. When one fails, the matching trigger fires."
    options = (
        Option("disk_percent", "Disk warning at", 85, "Percent of the disk with ~/srv in use.", min=1, max=100),
        Option("backup_max_age_hours", "Backups too old after", 36, "Hours since the newest app backup.", min=1),
        Option("cpu_percent", "CPU warning at", 95, "Percent CPU, sustained for 10 minutes.", min=1, max=100),
        Option(
            "memory_percent",
            "Memory warning at",
            95,
            "Percent memory in use, sustained for 10 minutes.",
            min=1,
            max=100,
        ),
    )


@register
class Backups(Section):
    name = "backups"
    label = "Backups"
    description = "App backups (apps/<stack>/backup.sh) and the offsite copy with rclone."
    options = (
        Option("keep_days", "Keep app backups for", 14, "Days; older ones in ~/srv/backups are deleted.", min=1),
        Option(
            "offsite_remote",
            "Offsite remote",
            "",
            "rclone remote:path for the offsite copy. Empty: no offsite copy.",
            placeholder="b2crypt:minibob",
        ),
        Option(
            "offsite_data",
            "Offsite data folders",
            [],
            "data/<stack> folders to copy offsite as well, e.g. paperless-ngx/media.",
        ),
    )


@register
class Chat(Section):
    name = "chat"
    label = "Chat"
    description = "Claude in the portal, using this Mac's Claude Code login."
    options = (
        Option("model", "Model", "opus", choices=(("opus", "Opus"), ("sonnet", "Sonnet"), ("haiku", "Haiku"))),
        Option(
            "timeout_s", "Stop a tool after", 300, "Seconds a single tool call may run before it is cancelled.", min=10
        ),
    )


@register
class Mac(Section):
    name = "mac"
    label = "This Mac"
    description = "What `homie host setup` applies. Run it again after changing these."
    options = (
        Option("display_sleep_min", "Display sleep after", 15, "Minutes; the Mac itself never sleeps.", min=0),
        Option("casks", "Homebrew apps", ["orbstack"], "Casks to install, e.g. orbstack (Docker), tailscale."),
        Option("formulas", "Homebrew tools", ["rclone"], "Formulas to install, e.g. rclone for offsite backups."),
        Option(
            "homeassistant",
            "Home Assistant VM",
            False,
            "Start the HA OS VM in UTM at login and serve the Zigbee dongle to it.",
        ),
    )
