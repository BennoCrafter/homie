// A stack's icon: an image URL, "lucide:<name>", or by default the dashboard-icons logo named like the stack,
// falling back to its first letter on a tinted square.
import { createSignal, Show } from "solid-js";

const DASHBOARD_ICONS = "https://cdn.jsdelivr.net/gh/homarr-labs/dashboard-icons/svg";
const LUCIDE = "https://cdn.jsdelivr.net/npm/lucide-static@0.469.0/icons";

export function iconUrl(icon: string, name: string): string {
  if (icon.startsWith("http") || icon.startsWith("/")) return icon;
  if (icon.startsWith("lucide:")) return `${LUCIDE}/${icon.slice(7).trim()}.svg`;
  return `${DASHBOARD_ICONS}/${(icon || name).toLowerCase()}.svg`;
}

function hue(text: string) {
  let h = 0;
  for (const c of text) h = (h * 31 + c.charCodeAt(0)) % 360;
  return h;
}

export function StackIcon(props: { icon: string; name: string; label: string; size?: string }) {
  const [failed, setFailed] = createSignal(false);
  const size = () => props.size ?? "size-10";
  return (
    <Show
      when={!failed()}
      fallback={
        <div
          class={`${size()} flex shrink-0 items-center justify-center rounded-xl text-lg font-extrabold text-white`}
          style={{ background: `oklch(0.62 0.13 ${hue(props.name)})` }}
          aria-hidden="true"
        >
          {props.label[0]?.toUpperCase()}
        </div>
      }
    >
      <img
        src={iconUrl(props.icon, props.name)}
        alt=""
        class={`${size()} shrink-0 rounded-xl object-contain ${props.icon.startsWith("lucide:") ? "dark:invert" : ""}`}
        onError={() => setFailed(true)}
      />
    </Show>
  );
}
