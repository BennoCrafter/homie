// Automations: what runs when, how it last went, and buttons to run, watch or stop it.
import { createEffect, createSignal, For, onSettled, Show } from "solid-js";
import { Editor } from "../components/automations/Editor";
import { RunView } from "../components/RunView";
import { Button } from "../components/ui/Button";
import { Icon } from "../components/ui/Icon";
import { Menu } from "../components/ui/Menu";
import { Switch } from "../components/ui/Switch";
import { confirm } from "../components/ui/confirm";
import { toast } from "../components/ui/toast";
import { api, type Automation } from "../lib/api";
import { ago } from "../lib/format";
import { live } from "../lib/live";
import { loadSettings, pluginsOf } from "../state/settings";

export function AutomationsPage() {
  const [list, setList] = createSignal<Automation[] | null>(null);
  const [editing, setEditing] = createSignal<Automation | "new" | null>(null);
  const [watching, setWatching] = createSignal<{ id: number; title: string } | null>(null);
  const load = () => api.automations().then(setList).catch((e) => toast(e.message, "error"));

  onSettled(() => {
    loadSettings();
    load();
  });
  // runs start and end on the live stream: refresh "running" and the last results
  createEffect(
    () => live.runs?.[0]?.id + ":" + live.runs?.[0]?.state,
    () => void load(),
  );

  const lastRun = (a: Automation) => live.runs?.find((r) => r.kind === "automation" && r.target === a.id);
  const actionLabel = (type: string) => pluginsOf("action").find((p) => p.name === type)?.label ?? type;

  const run = async (a: Automation, dry = false) => {
    try {
      await api.runAutomation(a.id!, dry);
      setTimeout(() => {
        const r = lastRun(a);
        if (r?.state === "running") setWatching({ id: r.id, title: a.name });
      }, 400);
    } catch (e) {
      toast((e as Error).message, "error");
    }
  };

  return (
    <div class="flex flex-col gap-5">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 class="text-2xl font-extrabold tracking-tight">Automations</h1>
          <p class="text-sm text-muted">When something should happen, what it does, and who hears about it.</p>
        </div>
        <Button variant="primary" onClick={() => setEditing("new")}>
          <Icon name="plus" class="size-3.5" /> New automation
        </Button>
      </div>
      <Show when={list()} fallback={<div class="card h-40 pulse" />}>
        <div class="card divide-y divide-line overflow-hidden">
          <For each={list()}>
            {(a) => {
              const r = () => lastRun(a);
              return (
                <div class={`flex items-center gap-3 px-4 py-3 ${a.enabled ? "" : "opacity-60"}`}>
                  <Switch
                    checked={a.enabled ?? true}
                    onChange={async (on) => setList(await api.saveAutomation({ ...a, enabled: on }))}
                    aria-label={`${a.name} on`}
                  >
                    <span class="sr-only">{a.name} on</span>
                  </Switch>
                  <button type="button" class="min-w-0 flex-1 cursor-pointer text-left" onClick={() => setEditing(a)}>
                    <div class="font-semibold">{a.name}</div>
                    <div class="truncate text-xs text-muted">
                      {a.when} · {actionLabel(a.action.type)}
                    </div>
                  </button>
                  <Show when={r()}>
                    {(run) => (
                      <button
                        type="button"
                        class="hidden max-w-64 cursor-pointer truncate text-right text-xs sm:block"
                        onClick={() => setWatching({ id: run().id, title: a.name })}
                        title="Show the output"
                      >
                        <span class={run().state === "ok" ? "text-ok" : run().state === "running" ? "text-primary" : "text-danger"}>
                          {run().state === "running" ? "running" : run().state}
                        </span>
                        <span class="text-muted"> · {run().summary || ago(run().started)}</span>
                      </button>
                    )}
                  </Show>
                  <Show
                    when={a.running}
                    fallback={
                      <Button size="sm" onClick={() => run(a)} aria-label={`Run ${a.name} now`}>
                        <Icon name="play" class="size-3" /> Run
                      </Button>
                    }
                  >
                    <Button size="sm" variant="soft" onClick={() => setWatching({ id: a.running!, title: a.name })}>
                      <span class="spinner" /> Watch
                    </Button>
                  </Show>
                  <Menu
                    label={`More for ${a.name}`}
                    items={[
                      { label: "Edit", icon: "pencil", onSelect: () => setEditing(a) },
                      { label: "Dry run", icon: "eraser", onSelect: () => run(a, true) },
                      {
                        label: "Delete",
                        icon: "trash",
                        danger: true,
                        onSelect: async () => {
                          if (await confirm({ title: `Delete ${a.name}?`, body: "It won't run any more. Its past runs stay in the list.", action: "Delete", danger: true }))
                            setList(await api.deleteAutomation(a.id!));
                        },
                      },
                    ]}
                  />
                </div>
              );
            }}
          </For>
        </div>
      </Show>
      <Editor automation={editing()} onClose={() => setEditing(null)} onSaved={setList} />
      <RunView runId={watching()?.id ?? null} title={watching()?.title ?? ""} onClose={() => setWatching(null)} />
    </div>
  );
}
