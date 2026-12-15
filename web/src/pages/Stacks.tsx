// Every stack as a card in a grid; open one for its services. Type anywhere (or ⌘F) to filter.
import { createSignal, For, Show } from "solid-js";
import { StackIcon } from "../components/stacks/StackIcon";
import { DOT, serviceTone, stackTone } from "../components/stacks/status";
import { Button } from "../components/ui/Button";
import { inputClass } from "../components/ui/Field";
import { Icon } from "../components/ui/Icon";
import { toast } from "../components/ui/toast";
import { api } from "../lib/api";
import { rank } from "../lib/fuzzy";
import { live, runningFor } from "../lib/live";
import { link, navigate } from "../lib/router";
import { typeToSearch } from "../lib/typeahead";
import { isAdmin } from "../state/me";

export function StacksPage() {
  const [filter, setFilter] = createSignal("");
  const [checking, setChecking] = createSignal(false);
  let box: HTMLInputElement | undefined;
  typeToSearch(() => box, setFilter);
  const shown = () => rank(filter(), live.stacks ?? [], (s) => `${s.label} ${s.name} ${s.services.map((x) => `${x.name} ${x.image}`).join(" ")}`);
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
            <input
              ref={box}
              class={`${inputClass} pl-9`}
              placeholder="Type to find…"
              value={filter()}
              onInput={(e) => setFilter(e.currentTarget.value)}
              onKeyDown={(e) => e.key === "Enter" && shown()[0] && navigate(`/stacks/${shown()[0].name}`)}
            />
          </label>
          <Show when={isAdmin()}>
            <Button onClick={checkAll} disabled={checking()}>
              {checking() ? <span class="spinner" /> : <Icon name="refresh" class="size-3.5" />} Check
            </Button>
          </Show>
        </div>
      </div>
      <div class="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
        <For each={shown()}>
          {(s, i) => (
            <a href={`/stacks/${s.name}`} onClick={link} class={`card tile flex flex-col gap-3 p-4 ${filter() && i() === 0 ? "is-first" : ""}`}>
              <div class="flex items-center gap-3">
                <StackIcon icon={s.icon} name={s.name} label={s.label} size="size-9" />
                <div class="min-w-0 flex-1">
                  <div class="truncate font-bold">{s.label}</div>
                  <div class="text-xs text-muted">
                    {s.running}/{s.services.length} running
                  </div>
                </div>
                <Show when={runningFor(s.name)} fallback={
                  <Show when={s.updates}>
                    <span class="rounded-full bg-primary-soft px-2 py-0.5 text-xs font-semibold text-primary">{s.updates} update{s.updates > 1 ? "s" : ""}</span>
                  </Show>
                }>
                  <span class="spinner text-primary" />
                </Show>
                <span class={`size-2 shrink-0 rounded-full ${DOT[stackTone(s)]}`} />
              </div>
              <div class="flex flex-wrap gap-1.5">
                <For each={s.services}>
                  {(svc) => (
                    <span class="flex items-center gap-1.5 rounded-md bg-hover px-2 py-0.5 text-xs">
                      <span class={`size-1.5 rounded-full ${DOT[serviceTone(svc)]}`} />
                      {svc.name}
                      {svc.update && <span class="text-primary">↑</span>}
                    </span>
                  )}
                </For>
              </div>
            </a>
          )}
        </For>
      </div>
    </div>
  );
}
