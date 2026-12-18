// One stack: its services, what's new in available updates, recent runs, and how the portal shows it.
import { createSignal, createStore, For, Show, snapshot } from "solid-js";
import { LogView } from "../components/stacks/LogView";
import { DOT, linkUrl, serviceTone } from "../components/stacks/status";
import { PROSE } from "../components/chat/ChatDrawer";
import { markdown } from "../lib/markdown";
import { isAdmin } from "../state/me";
import { ServiceRow } from "../components/stacks/ServiceRow";
import { StackIcon } from "../components/stacks/StackIcon";
import { act } from "../components/stacks/act";
import { Button, buttonClass } from "../components/ui/Button";
import { Field, inputClass } from "../components/ui/Field";
import { Icon } from "../components/ui/Icon";
import { Menu } from "../components/ui/Menu";
import { Switch } from "../components/ui/Switch";
import { toast } from "../components/ui/toast";
import { api, type Service, type Stack, type StackSettings } from "../lib/api";
import { ago } from "../lib/format";
import { live, runningFor } from "../lib/live";
import { link } from "../lib/router";
import { RunList } from "../components/RunList";
import { addCard, newCard } from "../state/dashboard";

export function StackPage(props: { name: string; service: string }) {
  const stack = () => live.stacks?.find((s) => s.name === props.name);
  const tab = () => stack()?.services.find((s) => s.name === props.service);
  return (
    <Show when={stack()} fallback={<p class="text-muted">{live.stacks ? `No stack called ${props.name}.` : "Loading…"}</p>}>
      {(s) => (
        <div class="flex flex-col gap-5">
          <a href="/stacks" onClick={link} class="text-sm text-muted hover:text-fg">← Stacks</a>
          <div class="flex flex-wrap items-center gap-4">
            <StackIcon icon={s().icon} name={s().name} label={s().label} size="size-14" />
            <div class="min-w-0 flex-1">
              <h1 class="text-2xl font-extrabold tracking-tight">{s().label}</h1>
              <p class="text-sm text-muted">
                apps/{s().name} · {s().running}/{s().services.length} running{s().checked ? ` · checked ${ago(s().checked!)}` : ""}
              </p>
            </div>
            <Show when={s().links.length}>
              <div class="flex items-center gap-1">
                <a href={linkUrl(s().links[0])} target="_blank" rel="noopener" class={buttonClass("primary")}>
                  <Icon name="arrow" class="size-3.5" /> Open
                </a>
                <Show when={s().links.length > 1}>
                  <Menu
                    label="Other web UIs"
                    items={s().links.slice(1).map((l) => ({ label: l.label, icon: "arrow" as const, onSelect: () => window.open(linkUrl(l), "_blank", "noopener") }))}
                  />
                </Show>
              </div>
            </Show>
            <Show when={isAdmin()}>
              <Show when={runningFor(s().name)} fallback={
                <div class="flex gap-2">
                  <Show when={s().updates}>
                    <Button variant="primary" onClick={() => act(s().name, "update")}>Update all</Button>
                  </Show>
                  <Button onClick={() => api.check(s().name).then(() => toast("Checking for updates…"))}>
                    <Icon name="refresh" class="size-3.5" /> Check
                  </Button>
                  <Menu
                    label="Stack actions"
                    items={[
                      { label: "Restart all", icon: "refresh", onSelect: () => act(s().name, "restart") },
                      { label: "Start all", icon: "play", onSelect: () => act(s().name, "start") },
                      { label: "Stop all", icon: "stop", onSelect: () => act(s().name, "stop") },
                      { label: "Pull and recreate all", icon: "download", onSelect: () => act(s().name, "update") },
                      { label: "Take down", icon: "trash", onSelect: () => act(s().name, "down"), danger: true },
                    ]}
                  />
                </div>
              }>
                <span class="flex items-center gap-2 text-sm text-muted"><span class="spinner" /> {runningFor(s().name)!.kind}…</span>
              </Show>
            </Show>
          </div>

          <nav class="flex gap-1 overflow-x-auto border-b border-line" aria-label="Containers">
            <For each={[{ name: "", label: "Overview" }, ...s().services.map((x) => ({ name: x.name, label: x.name, svc: x }))]}>
              {(t) => (
                <a
                  href={`/stacks/${s().name}${t.name ? `/${t.name}` : ""}`}
                  onClick={link}
                  class={`-mb-px flex shrink-0 items-center gap-1.5 border-b-2 px-3 py-2 text-sm transition-colors ${
                    (props.service || "") === t.name ? "border-primary font-semibold text-primary" : "border-transparent text-muted hover:text-fg"
                  }`}
                >
                  {"svc" in t && t.svc && <span class={`size-1.5 rounded-full ${DOT[serviceTone(t.svc)]}`} />}
                  {t.label}
                  {"svc" in t && t.svc?.update && <span class="text-primary">↑</span>}
                </a>
              )}
            </For>
          </nav>

          <Show keyed when={props.service || "overview"}>
            <div class="page-in flex flex-col gap-5">
              <Show
                when={tab()}
                fallback={
                  <>
                    <section class="card divide-y divide-line overflow-hidden">
                      <For each={s().services}>{(svc) => <ServiceRow stack={s().name} service={svc} />}</For>
                    </section>
                    <section class="card p-5">
                      <h2 class="mb-3 font-bold">Recent runs</h2>
                      <RunList filter={(r) => r.target === s().name || r.target.startsWith(`${s().name}/`)} />
                    </section>
                    <LogView target={s().name} />
                    <Show when={isAdmin()}>
                      <StackSettingsCard stack={s()} />
                    </Show>
                  </>
                }
              >
                {(svc) => <ServiceTab stack={s().name} service={svc()} />}
              </Show>
            </div>
          </Show>
        </div>
      )}
    </Show>
  );
}

function ServiceTab(props: { stack: string; service: Service }) {
  const s = () => props.service;
  const target = () => `${props.stack}/${s().name}`;
  const busy = () => runningFor(target()) ?? runningFor(props.stack);
  const facts = () => [
    ["State", `${s().stopped && s().state !== "running" ? "stopped on purpose" : s().state}${s().health ? ` · ${s().health}` : ""}`],
    ["Status", s().status],
    ["Image", s().image],
    ["Version", s().version ?? "?"],
    ["Newest", s().update ? (s().latest ?? "a newer image") : "this one"],
  ];
  return (
    <>
      <section class="card p-5">
        <div class="flex flex-wrap items-start justify-between gap-3">
          <dl class="grid flex-1 grid-cols-[auto_1fr] gap-x-6 gap-y-1.5 text-sm">
            <For each={facts()}>
              {([k, v]) => (
                <>
                  <dt class="text-muted">{k}</dt>
                  <dd class="font-mono text-[13px] [overflow-wrap:anywhere]">{v}</dd>
                </>
              )}
            </For>
            <Show when={s().source}>
              <dt class="text-muted">Source</dt>
              <dd><a href={s().source!} target="_blank" rel="noopener" class="text-primary hover:underline">{s().source}</a></dd>
            </Show>
          </dl>
          <Show when={isAdmin()}>
            <Show when={busy()} fallback={
              <div class="flex flex-wrap gap-2">
                <Show when={s().update}>
                  <Button variant="primary" onClick={() => act(target(), "update")}>Update to {s().latest ?? "the newer image"}</Button>
                </Show>
                <Button onClick={() => act(target(), "restart")}><Icon name="refresh" class="size-3.5" /> Restart</Button>
                <Show when={s().state === "running"} fallback={<Button onClick={() => act(target(), "start")}><Icon name="play" class="size-3.5" /> Start</Button>}>
                  <Button variant="danger" onClick={() => act(target(), "stop")}><Icon name="stop" class="size-3.5" /> Stop</Button>
                </Show>
              </div>
            }>
              <span class="flex items-center gap-2 text-sm text-muted"><span class="spinner" /> {busy()!.kind}…</span>
            </Show>
          </Show>
        </div>
      </section>
      <Show when={s().update && s().notes.length}>
        <section class="card p-5">
          <h2 class="mb-3 font-bold">
            What's new <span class="font-mono text-sm font-normal text-muted">{s().version} → {s().latest ?? "new build"}</span>
          </h2>
          <div class="flex flex-col gap-2">
            <For each={s().notes}>
              {(n, i) => (
                <details class="rounded-lg border border-line px-3 py-2" open={i() === 0}>
                  <summary class="cursor-pointer text-sm font-semibold">{n.title}</summary>
                  <div class={`mt-2 max-h-96 overflow-auto ${PROSE}`} innerHTML={markdown(n.body ?? "")} />
                  {n.url && <a href={n.url} target="_blank" rel="noopener" class="text-xs text-primary">Open on GitHub</a>}
                </details>
              )}
            </For>
          </div>
        </section>
      </Show>
      <LogView target={target()} />
    </>
  );
}

function StackSettingsCard(props: { stack: Stack }) {
  const allPorts = () => props.stack.links;
  const [draft, setDraft] = createStore<StackSettings>({
    label: props.stack.label === props.stack.name ? "" : props.stack.label,
    icon: props.stack.icon,
    description: props.stack.description,
    auto_update: props.stack.auto_update,
    links: Object.fromEntries(props.stack.links.map((l) => [String(l.port), { label: l.label === l.service ? "" : l.label, hidden: false }])),
  });
  const [dirty, setDirty] = createSignal(false);
  const set = (fn: (d: StackSettings) => void) => {
    setDraft(fn);
    setDirty(true);
  };
  const save = async () => {
    try {
      await api.saveStack(props.stack.name, snapshot(draft));
      setDirty(false);
      toast("Saved", "ok");
    } catch (e) {
      toast((e as Error).message, "error");
    }
  };
  return (
    <section class="card p-5">
      <div class="mb-4 flex items-start justify-between">
        <div>
          <h2 class="font-bold">In the portal</h2>
          <p class="text-sm text-muted">Its name, icon and web UIs, on the dashboard and here. Where it sits is arranged on the dashboard.</p>
        </div>
        <Show when={dirty()}>
          <Button variant="primary" size="sm" onClick={save}>Save</Button>
        </Show>
      </div>
      <div class="grid gap-4 sm:grid-cols-2">
        <Field label="Name" placeholder={props.stack.name} value={draft.label} onInput={(e) => set((d) => { d.label = e.currentTarget.value; })} />
        <Field
          label="Icon"
          hint="Empty: the dashboard-icons logo named like the stack. Or lucide:<name>, a dashboard-icons name, or an image URL."
          placeholder={props.stack.name}
          value={draft.icon}
          onInput={(e) => set((d) => { d.icon = e.currentTarget.value; })}
        />
        <Field label="Description" value={draft.description} onInput={(e) => set((d) => { d.description = e.currentTarget.value; })} />
      </div>
      <div class="mt-4 flex flex-col">
        <Switch checked={draft.auto_update ?? false} onChange={(v) => set((d) => { d.auto_update = v; })} hint="The nightly auto-update automation updates it.">
          Update automatically
        </Switch>
      </div>
      <Show when={allPorts().length}>
        <h3 class="mt-5 mb-2 text-sm font-semibold">Links</h3>
        <p class="mb-3 text-xs text-muted">One per published port. Name them after the web UI behind them, or hide ports that aren't one.</p>
        <div class="flex flex-col gap-2">
          <For each={allPorts()}>
            {(l) => (
              <div class="flex items-center gap-3">
                <span class="w-14 font-mono text-sm text-muted">:{l.port}</span>
                <input
                  class={inputClass}
                  placeholder={l.service}
                  value={draft.links?.[String(l.port)]?.label ?? ""}
                  onInput={(e) => set((d) => { (d.links ??= {})[String(l.port)] = { ...d.links![String(l.port)], label: e.currentTarget.value }; })}
                />
                <label class="flex shrink-0 items-center gap-1.5 text-sm text-muted">
                  <input
                    type="checkbox"
                    checked={draft.links?.[String(l.port)]?.hidden ?? false}
                    onChange={(e) => set((d) => { (d.links ??= {})[String(l.port)] = { ...d.links![String(l.port)], hidden: e.currentTarget.checked }; })}
                  />
                  hide
                </label>
                <Button
                  size="sm"
                  variant="ghost"
                  title="A card of its own on the dashboard"
                  onClick={async () => {
                    await addCard(newCard("service", `${props.stack.name}:${l.port}`));
                    toast(`${l.label} is on the dashboard`, "ok");
                  }}
                >
                  <Icon name="plus" class="size-3.5" /> Dashboard
                </Button>
              </div>
            )}
          </For>
        </div>
      </Show>
    </section>
  );
}
