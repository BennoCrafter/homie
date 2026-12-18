// The dashboard's widgets: the host, updates, recent runs and one stack's status. Each fills its card at any size
// (small, wide, large) and shows more the bigger it is. Guests get them too, from summary-only live topics.
import { For, Show } from "solid-js";
import type { JSX } from "@solidjs/web";
import { bytes, ago, duration, percent } from "../../lib/format";
import { live } from "../../lib/live";
import { isUser } from "../../state/me";
import { StackIcon } from "../stacks/StackIcon";
import { DOT, linkUrl, stackTone } from "../stacks/status";

export type Size = "small" | "wide" | "large";

export const WIDGETS = [
  { ref: "host", label: "Host", hint: "CPU, memory, disk and network of the server", size: "large" },
  { ref: "updates", label: "Updates", hint: "How many updates are out, homie's own too", size: "small" },
  { ref: "runs", label: "Recent runs", hint: "The last updates and automations, ok or failed", size: "wide" },
  { ref: "stack", label: "Stack status", hint: "One stack: its containers, updates and web UIs", size: "wide" },
] as const;

/** Where a widget leads when clicked. */
export const widgetHref = (ref: string) => (ref === "host" ? "/host" : ref === "runs" ? "/automations" : ref.startsWith("stack:") ? `/stacks/${ref.slice(6)}` : "/stacks");

export function widgetLabel(ref: string) {
  if (ref.startsWith("stack:")) return live.stacks?.find((s) => s.name === ref.slice(6))?.label ?? ref.slice(6);
  return WIDGETS.find((w) => w.ref === ref)?.label ?? ref;
}

export function Widget(props: { widget: string; size: Size }) {
  return (
    <Show when={props.widget.startsWith("stack:")} fallback={
      <>
        {props.widget === "host" && <HostWidget size={props.size} />}
        {props.widget === "updates" && <UpdatesWidget size={props.size} />}
        {props.widget === "runs" && <RunsWidget size={props.size} />}
      </>
    }>
      <StackWidget name={props.widget.slice(6)} size={props.size} />
    </Show>
  );
}

function Title(props: { children: JSX.Element }) {
  return <div class="text-xs font-bold tracking-wide text-muted uppercase">{props.children}</div>;
}

function Bar(props: { label: string; value: number; detail?: string }) {
  const tone = () => (props.value >= 90 ? "bg-danger" : props.value >= 75 ? "bg-warn" : "bg-primary");
  return (
    <div>
      <div class="flex items-baseline justify-between text-xs">
        <span class="text-muted">{props.label}</span>
        <span class="font-mono font-semibold tabular-nums">{props.value}%</span>
      </div>
      <div class="mt-1 h-1.5 overflow-hidden rounded-full bg-line">
        <div class={`h-full rounded-full transition-[width] duration-700 ${tone()}`} style={{ width: `${props.value}%` }} />
      </div>
      {props.detail && <div class="mt-0.5 text-[11px] text-muted tabular-nums">{props.detail}</div>}
    </div>
  );
}

function HostWidget(props: { size: Size }) {
  const h = () => live.host;
  return (
    <Show when={h() && !h()!.error} fallback={<p class="text-xs text-muted">{h()?.error ?? "Waiting for stats…"}</p>}>
      <div class="flex h-full flex-col gap-2">
        <Show when={props.size !== "small"}>
          <div class="flex items-baseline justify-between">
            <Title>Host</Title>
            <Show when={props.size === "large"}>
              <span class="text-xs text-muted">up {duration(h()!.at - h()!.bootedAt)}</span>
            </Show>
          </div>
        </Show>
        <div class={`grid flex-1 content-center gap-2 ${props.size === "large" ? "gap-3" : ""}`}>
          <Bar label="CPU" value={Math.round(h()!.cpu)} detail={props.size === "large" ? `load ${h()!.load.join(" · ")}` : undefined} />
          <Bar label="Memory" value={percent(h()!.memory.used, h()!.memory.total)} detail={props.size === "large" ? `${bytes(h()!.memory.used)} of ${bytes(h()!.memory.total)}` : undefined} />
          <Show when={props.size !== "small"}>
            <Bar label="Disk" value={percent(h()!.disk.used, h()!.disk.total)} detail={props.size === "large" ? `${bytes(h()!.disk.total - h()!.disk.used)} free` : undefined} />
          </Show>
          <Show when={props.size === "large"}>
            <div class="flex flex-wrap justify-between gap-x-3 font-mono text-xs text-muted tabular-nums">
              <span>↓ {bytes(h()!.network.rx)}/s</span>
              <span>↑ {bytes(h()!.network.tx)}/s</span>
            </div>
          </Show>
        </div>
      </div>
    </Show>
  );
}

function UpdatesWidget(props: { size: Size }) {
  const stacks = () => (live.stacks ?? []).filter((s) => s.updates);
  const homie = () => live.homie?.update;
  const count = () => stacks().reduce((n, s) => n + s.updates, 0) + (homie() ? 1 : 0);
  return (
    <div class="flex h-full flex-col">
      <Title>Updates</Title>
      <div class={`flex items-baseline gap-2 ${props.size === "small" ? "mt-auto" : "mt-1"}`}>
        <span class={`text-3xl font-extrabold tabular-nums ${count() ? "text-primary" : ""}`}>{count()}</span>
        <Show when={props.size !== "small"}>
          <span class="text-sm text-muted">{count() === 1 ? "update" : "updates"} available</span>
        </Show>
      </div>
      <Show when={props.size !== "small"}>
        <ul class="mt-2 flex min-h-0 flex-col gap-1 overflow-hidden text-sm">
          <Show when={homie()}>
            <li class="truncate font-semibold">homie {live.homie!.latest}</li>
          </Show>
          <For each={stacks().slice(0, props.size === "large" ? 8 : 2)}>
            {(s) => (
              <li class="flex items-center gap-2 truncate">
                <StackIcon icon={s.icon} name={s.name} label={s.label} size="size-4" />
                <span class="truncate">{s.label}</span>
                <span class="ml-auto text-xs text-muted tabular-nums">{s.updates}</span>
              </li>
            )}
          </For>
        </ul>
      </Show>
      <Show when={props.size === "small"}>
        <span class="text-xs text-muted">{count() ? "available" : "all up to date"}</span>
      </Show>
    </div>
  );
}

const RUN_DOT: Record<string, string> = { ok: "bg-ok", failed: "bg-danger", running: "bg-warn" };

function RunsWidget(props: { size: Size }) {
  const runs = () => live.runs_brief ?? [];
  const shown = () => runs().slice(0, props.size === "large" ? 9 : props.size === "wide" ? 3 : 1);
  return (
    <div class="flex h-full flex-col">
      <Title>Recent runs</Title>
      <ul class={`flex min-h-0 flex-col gap-1.5 overflow-hidden ${props.size === "small" ? "mt-auto" : "mt-2"}`}>
        <For each={shown()} fallback={<li class="text-xs text-muted">Nothing ran yet.</li>}>
          {(r) => (
            <li class="flex items-center gap-2 text-sm">
              <span class={`size-2 shrink-0 rounded-full ${RUN_DOT[r.state] ?? "bg-line"}`} title={r.state} />
              <span class="min-w-0 truncate">
                {r.kind} <span class="font-semibold">{r.target}</span>
              </span>
              <Show when={props.size !== "small" && r.ended}>
                <span class="ml-auto shrink-0 text-xs text-muted">{ago(r.ended!)}</span>
              </Show>
            </li>
          )}
        </For>
      </ul>
    </div>
  );
}

function StackWidget(props: { name: string; size: Size }) {
  const s = () => live.stacks?.find((x) => x.name === props.name);
  return (
    <Show when={s()} fallback={<p class="text-xs text-muted">No stack called {props.name}.</p>}>
      {(st) => (
        <div class="flex h-full flex-col gap-2">
          <div class="flex items-center gap-2.5">
            <StackIcon icon={st().icon} name={st().name} label={st().label} size={props.size === "small" ? "size-8" : "size-10"} />
            <div class="min-w-0">
              <div class="truncate font-bold">{st().label}</div>
              <div class="flex items-center gap-1.5 text-xs text-muted">
                <span class={`size-2 rounded-full ${DOT[stackTone(st())]}`} />
                {st().running}/{st().services.length} running
              </div>
            </div>
          </div>
          <Show when={props.size !== "small"}>
            <Show when={st().updates}>
              <div class="text-xs font-semibold text-primary">
                {st().updates} {st().updates === 1 ? "update" : "updates"} available
              </div>
            </Show>
            <Show when={props.size === "large" && isUser()}>
              <ul class="flex flex-col gap-1 text-sm">
                <For each={st().services}>
                  {(svc) => (
                    <li class="flex items-center gap-2">
                      <span class={`size-1.5 rounded-full ${svc.state === "running" ? "bg-ok" : svc.stopped ? "bg-line" : "bg-danger"}`} />
                      <span class="truncate">{svc.name}</span>
                    </li>
                  )}
                </For>
              </ul>
            </Show>
            <div class="mt-auto flex flex-wrap gap-1.5 text-xs">
              <For each={st().links}>
                {(l) => (
                  <a
                    href={linkUrl(l)}
                    target="_blank"
                    rel="noopener"
                    class="relative z-10 rounded-md bg-hover px-1.5 py-0.5 text-muted transition-colors hover:bg-primary-soft hover:text-primary"
                    onClick={(e) => e.stopPropagation()}
                  >
                    {l.label}
                  </a>
                )}
              </For>
            </div>
          </Show>
        </div>
      )}
    </Show>
  );
}
