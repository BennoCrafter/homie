import type { Service, Stack } from "../../lib/api";

export type Tone = "ok" | "warn" | "danger" | "muted";

/** How a service is doing, for its dot: stopped on purpose is muted, not an alarm. */
export function serviceTone(s: Service): Tone {
  if (s.state === "running") return s.health === "unhealthy" ? "danger" : s.health === "starting" ? "warn" : "ok";
  if (s.stopped) return "muted";
  return s.state === "restarting" ? "warn" : "danger";
}

export function stackTone(s: Stack): Tone {
  const tones = s.services.map(serviceTone);
  return tones.includes("danger") ? "danger" : tones.includes("warn") ? "warn" : tones.every((t) => t === "muted") ? "muted" : "ok";
}

export const DOT: Record<Tone, string> = { ok: "bg-ok", warn: "bg-warn", danger: "bg-danger", muted: "bg-line" };

/** Where a link goes: the Caddy route, else this host on the published port. */
export const linkUrl = (l: { url?: string | null; port: number }) => l.url ?? `${location.protocol}//${location.hostname}:${l.port}`;
