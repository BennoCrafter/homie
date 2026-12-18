// Every stack as a card in a grid; open one for its services. Type anywhere (or ⌘F) to filter.
import { createSignal, For, Show } from "solid-js";
import { act } from "../components/stacks/act";
import { confirm } from "../components/ui/confirm";
import { ago } from "../lib/format";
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
import { PROSE } from "../components/chat/ChatDrawer";
import { markdown } from "../lib/markdown";

export function StacksPage() {
  const [filter, setFilter] = createSignal("");
  const checking = (name?: string) => (name ? (live.checking ?? []).includes(name) : (live.checking ?? []).length > 0);
  let box: HTMLInputElement | undefined;
  typeToSearch(() => box, setFilter);
  const shown = () => rank(filter(), live.stacks ?? [], (s) => `${s.label} ${s.name} ${s.services.map((x) => `${x.name} ${x.image}`).join(" ")}`);
  const updates = () => (live.stacks ?? []).reduce((n, s) => n + s.updates, 0);
  const checkAll = () => api.checkAll().catch((e) => toast(e.message, "error"));
  const updateAll = async () => {
    if (await confirm({ title: `Update ${updates()} services?`, body: "Every stack with an update is pulled and recreated, one after the other.", action: "Update all" }))
      api.updateAll().catch((e) => toast(e.message, "error"));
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
              {checking() ? <span class="spinner" /> : <Icon name="refresh" class="size-3.5" />} {checking() ? "Checking…" : "Check all"}
            </Button>
            <Show when={updates()}>
              <Button variant="primary" onClick={updateAll} disabled={(live.runs ?? []).some((r) => r.state === "running" && r.kind === "update")}>
                <Icon name="download" class="size-3.5" /> Update all
              </Button>
            </Show>
          </Show>
        </div>
      </div>
      <Show when={live.homie?.update && live.homie}>
        {(h) => <HomieUpdate version={h().version} latest={h().latest!} notes={h().notes} />}
      </Show>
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
                <Show when={s.updates}>
                  <span class="rounded-full bg-primary-soft px-2 py-0.5 text-xs font-semibold text-primary">{s.updates} update{s.updates > 1 ? "s" : ""}</span>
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
              <div class="mt-auto flex items-center justify-between gap-2 border-t border-line pt-2 text-xs text-muted">
                <Show when={runningFor(s.name)} fallback={
                  <Show when={checking(s.name)} fallback={<span>{s.checked ? `checked ${ago(s.checked)}` : "not checked yet"}</span>}>
                    <span class="flex items-center gap-1.5 text-primary"><span class="spinner" /> checking for updates…</span>
                  </Show>
                }>
                  {(r) => <span class="flex items-center gap-1.5 text-primary"><span class="spinner" /> {r().kind}…</span>}
                </Show>
                <Show when={isAdmin()}>
                  <span class="flex gap-1">
                    <Show when={s.updates && !runningFor(s.name)}>
                      <button
                        type="button"
                        class="relative z-10 cursor-pointer rounded-md px-2 py-0.5 font-semibold text-primary hover:bg-primary-soft"
                        onClick={(e) => { e.preventDefault(); e.stopPropagation(); act(s.name, "update"); }}
                      >
                        Update
                      </button>
                    </Show>
                    <button
                      type="button"
                      class="relative z-10 cursor-pointer rounded-md px-2 py-0.5 hover:bg-hover hover:text-fg disabled:opacity-50"
                      disabled={checking(s.name)}
                      onClick={(e) => { e.preventDefault(); e.stopPropagation(); api.check(s.name).catch((err) => toast(err.message, "error")); }}
                    >
                      Check
                    </button>
                  </span>
                </Show>
              </div>
            </a>
          )}
        </For>
      </div>
    </div>
  );
}

/** homie itself has a new release: what's new, and (for admins) the update, which restarts homie. */
function HomieUpdate(props: { version: string; latest: string; notes: { title: string; url?: string; body?: string }[] }) {
  const [busy, setBusy] = createSignal(false);
  const update = async () => {
    if (!(await confirm({ title: `Update homie to ${props.latest}?`, body: "homie restarts; the portal is back by itself after a few seconds.", action: "Update" }))) return;
    setBusy(true);
    api.selfUpdate().catch((e) => { setBusy(false); toast(e.message, "error"); });
  };
  return (
    <section class="card flex flex-col gap-3 p-4 sm:flex-row sm:items-start">
      <img src="/favicon.svg" alt="" class="size-10 shrink-0 rounded-xl" />
      <div class="min-w-0 flex-1">
        <h2 class="font-bold">homie {props.latest} is out</h2>
        <p class="text-sm text-muted">You run {props.version}.</p>
        <Show when={props.notes.length}>
          <details class="mt-2 text-sm">
            <summary class="cursor-pointer text-muted hover:text-fg">What's new</summary>
            <div class="mt-2 flex flex-col gap-3">
              <For each={props.notes}>
                {(n) => (
                  <div>
                    <a href={n.url} target="_blank" rel="noopener" class="font-semibold hover:text-primary">{n.title}</a>
                    <div class={`${PROSE} text-muted`} innerHTML={markdown(n.body ?? "")} />
                  </div>
                )}
              </For>
            </div>
          </details>
        </Show>
      </div>
      <Show when={isAdmin()}>
        <Button variant="primary" onClick={update} disabled={busy()}>
          {busy() ? <span class="spinner" /> : <Icon name="download" class="size-3.5" />} {busy() ? "Updating…" : "Update homie"}
        </Button>
      </Show>
    </section>
  );
}
