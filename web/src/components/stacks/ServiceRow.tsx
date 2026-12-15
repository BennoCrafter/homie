// One service inside a stack: state, version, and what you can do with it.
import { Show } from "solid-js";
import type { Service } from "../../lib/api";
import { runningFor } from "../../lib/live";
import { Button } from "../ui/Button";
import { Menu } from "../ui/Menu";
import { act } from "./act";
import { DOT, serviceTone } from "./status";

export function ServiceRow(props: { stack: string; service: Service; onLogs: (target: string) => void }) {
  const target = () => `${props.stack}/${props.service.name}`;
  const busy = () => runningFor(target()) ?? runningFor(props.stack);
  const s = () => props.service;
  const running = () => s().state === "running";
  return (
    <div class="flex items-center gap-3 px-4 py-2.5">
      <span class={`size-2 shrink-0 rounded-full ${DOT[serviceTone(s())]}`} />
      <div class="min-w-0 flex-1">
        <div class="flex items-baseline gap-2">
          <span class="font-semibold">{s().name}</span>
          <span class="truncate text-xs text-muted">{s().image}</span>
        </div>
        <div class="text-xs text-muted">
          {s().stopped && !running() ? "stopped" : s().status || s().state}
          {s().health && s().health !== "healthy" ? ` · ${s().health}` : ""}
        </div>
      </div>
      <div class="hidden text-right font-mono text-xs sm:block">
        <div>{s().version}</div>
        <Show when={s().update}>
          <div class="text-primary">→ {s().latest ?? "newer image"}</div>
        </Show>
      </div>
      <Show when={busy()} fallback={
        <Show when={s().update}>
          <Button size="sm" variant="soft" onClick={() => act(target(), "update")}>
            Update
          </Button>
        </Show>
      }>
        <span class="flex items-center gap-1.5 text-xs text-muted"><span class="spinner" /> {busy()!.kind}</span>
      </Show>
      <Menu
        label={`Actions for ${s().name}`}
        items={[
          { label: "Logs", icon: "terminal", onSelect: () => props.onLogs(target()) },
          { label: "Restart", icon: "refresh", onSelect: () => act(target(), "restart"), disabled: !!busy() },
          running()
            ? { label: "Stop", icon: "stop", onSelect: () => act(target(), "stop"), disabled: !!busy() }
            : { label: "Start", icon: "play", onSelect: () => act(target(), "start"), disabled: !!busy() },
          { label: "Pull and recreate", icon: "download", onSelect: () => act(target(), "update"), disabled: !!busy() },
        ]}
      />
    </div>
  );
}
