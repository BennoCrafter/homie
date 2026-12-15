// A stack's icon: an image URL, "lucide:<name>", a dashboard-icons name (the server only sends ones that exist), or
// "" for its first letter on a tinted square.
import { createSignal, Show } from "solid-js";

const DASHBOARD_ICONS = "https://cdn.jsdelivr.net/gh/homarr-labs/dashboard-icons/svg";
const LUCIDE = "https://cdn.jsdelivr.net/npm/lucide-static@0.469.0/icons";

export function iconUrl(icon: string, name: string): string {
  if (icon.startsWith("http") || icon.startsWith("/")) return icon;
  if (icon.startsWith("lucide:")) return `${LUCIDE}/${icon.slice(7).trim()}.svg`;
  return `${DASHBOARD_ICONS}/${icon.toLowerCase()}.svg`;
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
      when={props.icon && !failed()}
      fallback={
        <div
          class={`${size()} flex shrink-0 items-center justify-center rounded-xl text-lg font-extrabold`}
          style={{
            // a soft tint with the letter in a deeper shade of it: calm next to real logos, in light and dark
            background: `color-mix(in oklab, oklch(0.75 0.09 ${hue(props.name)}) 28%, var(--panel))`,
            color: `oklch(0.55 0.11 ${hue(props.name)})`,
          }}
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
