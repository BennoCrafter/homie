// Every stack with its services. A stack is the compose file; its services are listed inside it.
import { createSignal, For, Show } from "solid-js";
import { Logs } from "../components/stacks/Logs";
import { ServiceRow } from "../components/stacks/ServiceRow";
import { StackIcon } from "../components/stacks/StackIcon";
import { act } from "../components/stacks/act";
import { DOT, stackTone } from "../components/stacks/status";
import { Button } from "../components/ui/Button";
import { inputClass } from "../components/ui/Field";
import { Icon } from "../components/ui/Icon";
import { toast } from "../components/ui/toast";
import { api, type Stack } from "../lib/api";
import { ago } from "../lib/format";
import { live, runningFor } from "../lib/live";
import { link } from "../lib/router";

export function StacksPage() {
  const [filter, setFilter] = createSignal("");
  const [logs, setLogs] = createSignal<string | null>(null);
  const [checking, setChecking] = createSignal(false);
  const shown = () =>
    (live.stacks ?? []).filter((s) => {
      const q = filter().toLowerCase();
      return !q || s.label.toLowerCase().includes(q) || s.services.some((svc) => svc.name.includes(q) || svc.image.includes(q));
    });
  const updates = () => (live.stacks ?? []).reduce((n, s) => n + s.updates, 0);
  const checkAll = async () => {
    setChecking(true);
    await api.checkAll().catch((e) => toast(e.message, "error"));
    setTimeout(() => setChecking(false), 4000); // results arrive on the live stream
  };

  return (
    <div class="flex flex-col gap-5">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 class="text-2xl font-extrabold tracking-tight">Stacks</h1>
          <p class="text-sm text-muted">
            {live.stacks?.length ?? 0} stacks · {updates() ? `${updates()} updates available` : "everything up to date"}
          </p>
        </div>
        <div class="flex w-full gap-2 sm:w-auto">
          <label class="relative flex-1 sm:w-60">
            <Icon name="search" class="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted" />
            <input class={`${inputClass} pl-9`} placeholder="Filter" value={filter()} onInput={(e) => setFilter(e.currentTarget.value)} />
          </label>
          <Button onClick={checkAll} disabled={checking()}>
            {checking() ? <span class="spinner" /> : <Icon name="refresh" class="size-3.5" />} Check
          </Button>
        </div>
      </div>
      <For each={shown()}>{(s) => <StackCard stack={s} onLogs={setLogs} />}</For>
      <Logs target={logs()} onClose={() => setLogs(null)} />
    </div>
  );
}

function StackCard(props: { stack: Stack; onLogs: (target: string) => void }) {
  const s = () => props.stack;
  const busy = () => runningFor(s().name);
  return (
    <section class="card overflow-hidden">
      <div class="flex items-center gap-3 border-b border-line px-4 py-3">
        <StackIcon icon={s().icon} name={s().name} label={s().label} size="size-8" />
        <a href={`/stacks/${s().name}`} onClick={link} class="min-w-0 flex-1">
          <div class="flex items-center gap-2 font-bold hover:text-primary">
            {s().label}
            <span class={`size-2 rounded-full ${DOT[stackTone(s())]}`} />
          </div>
          <div class="text-xs text-muted">
            {s().running}/{s().services.length} running
            {s().checked ? ` · checked ${ago(s().checked!)}` : ""}
          </div>
        </a>
        <Show when={s().updates && !busy()}>
          <Button size="sm" variant="soft" onClick={() => act(s().name, "update")}>
            Update {s().updates > 1 ? `all ${s().updates}` : ""}
          </Button>
        </Show>
        <Button size="sm" variant="ghost" onClick={() => props.onLogs(s().name)} aria-label="Logs of the whole stack">
          <Icon name="terminal" class="size-3.5" />
        </Button>
      </div>
      <div class="divide-y divide-line">
        <For each={s().services}>{(svc) => <ServiceRow stack={s().name} service={svc} onLogs={props.onLogs} />}</For>
      </div>
    </section>
  );
}
