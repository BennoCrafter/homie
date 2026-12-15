// One stack: its services, what's new in available updates, recent runs, and how the portal shows it.
import { createSignal, createStore, For, Show, snapshot } from "solid-js";
import { Logs } from "../components/stacks/Logs";
import { ServiceRow } from "../components/stacks/ServiceRow";
import { StackIcon } from "../components/stacks/StackIcon";
import { act } from "../components/stacks/act";
import { Button } from "../components/ui/Button";
import { Field, inputClass } from "../components/ui/Field";
import { Icon } from "../components/ui/Icon";
import { Menu } from "../components/ui/Menu";
import { Switch } from "../components/ui/Switch";
import { toast } from "../components/ui/toast";
import { api, type Stack, type StackSettings } from "../lib/api";
import { ago } from "../lib/format";
import { live, runningFor } from "../lib/live";
import { link } from "../lib/router";
import { RunList } from "../components/RunList";

export function StackPage(props: { name: string }) {
  const stack = () => live.stacks?.find((s) => s.name === props.name);
  const [logs, setLogs] = createSignal<string | null>(null);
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
            <Show when={runningFor(s().name)} fallback={
              <div class="flex gap-2">
                <Show when={s().updates}>
                  <Button variant="primary" onClick={() => act(s().name, "update")}>Update</Button>
                </Show>
                <Button onClick={() => api.check(s().name).then(() => toast("Checking for updates…"))}>
                  <Icon name="refresh" class="size-3.5" /> Check
                </Button>
                <Menu
                  label="Stack actions"
                  items={[
                    { label: "Logs", icon: "terminal", onSelect: () => setLogs(s().name) },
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
          </div>

          <section class="card divide-y divide-line overflow-hidden">
            <For each={s().services}>{(svc) => <ServiceRow stack={s().name} service={svc} onLogs={setLogs} />}</For>
          </section>

          <For each={s().services.filter((svc) => svc.update && svc.notes.length)}>
            {(svc) => (
              <section class="card p-5">
                <h2 class="mb-3 font-bold">
                  What's new in {svc.name} <span class="font-mono text-sm font-normal text-muted">{svc.version} → {svc.latest}</span>
                </h2>
                <div class="flex flex-col gap-3">
                  <For each={svc.notes}>
                    {(n) => (
                      <details class="rounded-lg border border-line px-3 py-2">
                        <summary class="cursor-pointer text-sm font-semibold">{n.title}</summary>
                        <pre class="mt-2 max-h-80 overflow-auto font-sans text-[13px] whitespace-pre-wrap text-muted">{n.body}</pre>
                        {n.url && <a href={n.url} target="_blank" rel="noopener" class="text-xs text-primary">Open on GitHub</a>}
                      </details>
                    )}
                  </For>
                </div>
              </section>
            )}
          </For>

          <section class="card p-5">
            <h2 class="mb-3 font-bold">Recent runs</h2>
            <RunList filter={(r) => r.target === s().name || r.target.startsWith(`${s().name}/`)} />
          </section>

          <StackSettingsCard stack={s()} />
          <Logs target={logs()} onClose={() => setLogs(null)} />
        </div>
      )}
    </Show>
  );
}

function StackSettingsCard(props: { stack: Stack }) {
  const allPorts = () => props.stack.links;
  const [draft, setDraft] = createStore<StackSettings>({
    label: props.stack.label === props.stack.name ? "" : props.stack.label,
    icon: props.stack.icon,
    description: props.stack.description,
    group: props.stack.group,
    dashboard: props.stack.dashboard,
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
          <p class="text-sm text-muted">How this stack shows on the dashboard.</p>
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
        <Field label="Group" hint="A section on the dashboard; empty: the first one." value={draft.group ?? ""} onInput={(e) => set((d) => { d.group = e.currentTarget.value; })} />
        <Field label="Description" value={draft.description} onInput={(e) => set((d) => { d.description = e.currentTarget.value; })} />
      </div>
      <div class="mt-4 flex flex-col">
        <Switch checked={draft.dashboard ?? true} onChange={(v) => set((d) => { d.dashboard = v; })} hint="A tile on the dashboard (needs a published port).">
          On the dashboard
        </Switch>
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
              </div>
            )}
          </For>
        </div>
      </Show>
    </section>
  );
}
