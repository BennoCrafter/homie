// CPU, memory, disk and network of the Mac, live.
import { For, Show } from "solid-js";
import { bytes, duration, percent } from "../lib/format";
import { live } from "../lib/live";

function Meter(props: { label: string; value: number; detail: string }) {
  const tone = () => (props.value >= 90 ? "bg-danger" : props.value >= 75 ? "bg-warn" : "bg-primary");
  return (
    <div class="card p-4">
      <div class="flex items-baseline justify-between">
        <span class="text-[13px] text-muted">{props.label}</span>
        <span class="font-mono text-lg font-semibold tabular-nums">{props.value}%</span>
      </div>
      <div class="mt-2 h-1.5 overflow-hidden rounded-full bg-line">
        <div class={`h-full rounded-full transition-[width] duration-700 ${tone()}`} style={{ width: `${props.value}%` }} />
      </div>
      <div class="mt-2 text-xs text-muted tabular-nums">{props.detail}</div>
    </div>
  );
}

export function HostStrip() {
  const h = () => live.host;
  return (
    <Show when={h() && !h()!.error} fallback={<div class="card p-4 text-sm text-muted">{h()?.error ?? "Waiting for stats…"}</div>}>
      <div class="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Meter label="CPU" value={Math.round(h()!.cpu)} detail={`load ${h()!.load.join(" · ")} · ${h()!.cores} cores`} />
        <Meter
          label="Memory"
          value={percent(h()!.memory.used, h()!.memory.total)}
          detail={`${bytes(h()!.memory.used)} of ${bytes(h()!.memory.total)}`}
        />
        <Meter label="Disk" value={percent(h()!.disk.used, h()!.disk.total)} detail={`${bytes(h()!.disk.total - h()!.disk.used)} free`} />
        <div class="card p-4">
          <span class="text-[13px] text-muted">Network</span>
          <For each={[["↓", h()!.network.rx], ["↑", h()!.network.tx]] as const}>
            {(row) => (
              <div class="mt-1 flex justify-between font-mono text-sm tabular-nums">
                <span class="text-muted">{row[0]}</span>
                {bytes(row[1])}/s
              </div>
            )}
          </For>
          <div class="mt-1 text-xs text-muted">up {duration(h()!.at - h()!.bootedAt)}</div>
        </div>
      </div>
    </Show>
  );
}
