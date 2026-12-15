// A small area chart of one series over time (no axes library: an SVG path).
import { createMemo, Show } from "solid-js";

export function Chart(props: { label: string; values: number[]; max?: number; format: (v: number) => string }) {
  const W = 300;
  const H = 64;
  const path = createMemo(() => {
    const v = props.values;
    if (v.length < 2) return "";
    const max = props.max ?? Math.max(...v, 1);
    const pts = v.map((y, i) => `${((i / (v.length - 1)) * W).toFixed(1)},${(H - (y / max) * (H - 4)).toFixed(1)}`);
    return `M0,${H} L${pts.join(" L")} L${W},${H} Z`;
  });
  const last = () => props.values.at(-1);
  return (
    <div class="card p-4">
      <div class="flex items-baseline justify-between text-[13px]">
        <span class="text-muted">{props.label}</span>
        <Show when={last() !== undefined}>
          <span class="font-mono font-semibold tabular-nums">{props.format(last()!)}</span>
        </Show>
      </div>
      <Show when={path()} fallback={<div class="mt-2 flex h-16 items-center text-xs text-muted">Collecting samples (one a minute)…</div>}>
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" class="mt-2 h-16 w-full" role="img" aria-label={`${props.label} over time`}>
          <path d={path()} fill="var(--primary-soft)" stroke="var(--primary)" stroke-width="1.5" vector-effect="non-scaling-stroke" />
        </svg>
      </Show>
    </div>
  );
}
