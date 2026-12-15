// The Mac itself: live stats, the last day as charts, and the health checks.
import { createSignal, For, Show } from "solid-js";
import { Chart } from "../components/Chart";
import { HostStrip } from "../components/HostStrip";
import { Select } from "../components/ui/Select";
import { api } from "../lib/api";
import { bytes } from "../lib/format";
import { load } from "../lib/load";

export function HostPage() {
  const [hours, setHours] = createSignal(24);
  const history = load(api.history, hours);
  const checks = load(api.checks);
  const series = (key: "cpu" | "memory" | "disk" | "rx" | "tx") => history()?.map((s) => s[key]) ?? [];
  return (
    <div class="flex flex-col gap-6">
      <h1 class="text-2xl font-extrabold tracking-tight">Host</h1>
      <HostStrip />
      <section class="card p-5">
        <h2 class="mb-3 font-bold">Health</h2>
        <Show when={checks()} fallback={<div class="h-24 pulse" />}>
          <div class="flex flex-col gap-2">
            <For each={checks()}>
              {(c) => (
                <div class="flex items-start gap-3 text-sm">
                  <span class={`mt-0.5 font-bold ${c.ok ? "text-ok" : "text-danger"}`}>{c.ok ? "✓" : "✗"}</span>
                  <div>
                    <span class="font-semibold">{c.name}</span> <span class="text-muted">{c.detail}</span>
                    {c.hint && <div class="text-xs text-muted">→ {c.hint}</div>}
                  </div>
                </div>
              )}
            </For>
          </div>
        </Show>
      </section>
      <div class="flex items-center justify-between">
        <h2 class="font-bold">History</h2>
        <Select
          class="w-40"
          options={[
            { value: "6", label: "6 hours" },
            { value: "24", label: "24 hours" },
            { value: "168", label: "7 days" },
            { value: "720", label: "30 days" },
          ]}
          value={String(hours())}
          onChange={(v) => setHours(Number(v))}
        />
      </div>
      <div class="grid gap-3 sm:grid-cols-2">
        <Chart label="CPU" values={series("cpu")} max={100} format={(v) => `${Math.round(v)}%`} />
        <Chart label="Memory" values={series("memory")} max={100} format={(v) => `${Math.round(v)}%`} />
        <Chart label="Download" values={series("rx")} format={(v) => `${bytes(v)}/s`} />
        <Chart label="Upload" values={series("tx")} format={(v) => `${bytes(v)}/s`} />
      </div>
    </div>
  );
}
