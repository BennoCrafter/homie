// Automations: what runs when, how it last went, and buttons to run, watch or stop it.
import { createEffect, createSignal, For, onSettled, Show } from "solid-js";
import { CodeEditor } from "../components/automations/CodeEditor";
import { Editor } from "../components/automations/Editor";
import { Field } from "../components/ui/Field";
import { RunView } from "../components/RunView";
import { Button } from "../components/ui/Button";
import { Icon } from "../components/ui/Icon";
import { Menu } from "../components/ui/Menu";
import { Switch } from "../components/ui/Switch";
import { confirm } from "../components/ui/confirm";
import { toast } from "../components/ui/toast";
import { api, type Automation, type CodeFile } from "../lib/api";
import { ago } from "../lib/format";
import { live } from "../lib/live";
import { isAdmin } from "../state/me";
import { loadSettings, pluginsOf } from "../state/settings";

export function AutomationsPage() {
  const [list, setList] = createSignal<Automation[] | null>(null);
  const [editing, setEditing] = createSignal<Automation | "new" | null>(null);
  const [watching, setWatching] = createSignal<{ id: number; title: string } | null>(null);
  const [code, setCode] = createSignal<CodeFile[]>([]);
  const [editingCode, setEditingCode] = createSignal<string | null>(null);
  const [newName, setNewName] = createSignal("");
  const load = () => api.automations().then(setList).catch((e) => toast(e.message, "error"));
  const loadCode = () => api.codeFiles().then(setCode);

  onSettled(() => {
    loadSettings();
    load();
    loadCode();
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
        <Show when={isAdmin()}>
          <Button variant="primary" onClick={() => setEditing("new")}>
            <Icon name="plus" class="size-3.5" /> New automation
          </Button>
        </Show>
      </div>
      <Show when={list()} fallback={<div class="card h-40 pulse" />}>
        <div class="card divide-y divide-line overflow-hidden">
          <For each={list()}>
            {(a) => {
              const r = () => lastRun(a);
              return (
                <div class={`flex items-center gap-3 px-4 py-3 ${a.enabled ? "" : "opacity-60"}`}>
                  <Switch
                    disabled={!isAdmin()}
                    checked={a.enabled ?? true}
                    onChange={async (on) => setList(await api.saveAutomation({ ...a, enabled: on }))}
                    aria-label={`${a.name} on`}
                  >
                    <span class="sr-only">{a.name} on</span>
                  </Switch>
                  <button type="button" class="min-w-0 flex-1 cursor-pointer text-left disabled:cursor-default" disabled={!isAdmin()} onClick={() => setEditing(a)}>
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
                      <Button size="sm" class={isAdmin() ? "" : "hidden"} onClick={() => run(a)} aria-label={`Run ${a.name} now`}>
                        <Icon name="play" class="size-3" /> Run
                      </Button>
                    }
                  >
                    <Button size="sm" variant="soft" onClick={() => setWatching({ id: a.running!, title: a.name })}>
                      <span class="spinner" /> Watch
                    </Button>
                  </Show>
                  <Show when={isAdmin()}>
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
                  </Show>
                </div>
              );
            }}
          </For>
        </div>
      </Show>
      <Show when={isAdmin()}>
      <section class="card p-5">
        <div class="mb-3">
          <h2 class="font-bold">Your own actions</h2>
          <p class="text-sm text-muted">Python in ~/srv/automations, using homie's stacks, host and notify. Each one shows up as an action above.</p>
        </div>
        <div class="flex flex-col gap-1">
          <For each={code()}>
            {(f) => (
              <div class="flex items-center gap-3 rounded-lg px-2 py-1.5 hover:bg-hover">
                <Icon name="code" class="size-4 text-muted" />
                <button type="button" class="min-w-0 flex-1 cursor-pointer text-left" onClick={() => setEditingCode(f.name)}>
                  <span class="font-semibold">{f.label}</span> <span class="font-mono text-xs text-muted">{f.name}.py</span>
                  {f.error && <div class="text-xs text-danger">{f.error}</div>}
                </button>
                <Menu
                  label={`More for ${f.name}`}
                  items={[
                    { label: "Edit", icon: "pencil", onSelect: () => setEditingCode(f.name) },
                    {
                      label: "Delete",
                      icon: "trash",
                      danger: true,
                      onSelect: async () => {
                        if (await confirm({ title: `Delete ${f.name}.py?`, body: "The file is removed (it stays in git history).", action: "Delete", danger: true }))
                          api.deleteCode(f.name).then(setCode).catch((e) => toast(e.message, "error"));
                      },
                    },
                  ]}
                />
              </div>
            )}
          </For>
        </div>
        <form
          class="mt-3 flex items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (!/^[a-z][a-z0-9_]*$/.test(newName())) return toast("Lowercase letters, digits and _, starting with a letter", "error");
            setEditingCode(newName());
            setNewName("");
          }}
        >
          <Field class="flex-1" label="New action" placeholder="restart_when_slow" value={newName()} onInput={(e) => setNewName(e.currentTarget.value)} />
          <Button type="submit">
            <Icon name="plus" class="size-3.5" /> Write it
          </Button>
        </form>
      </section>
      </Show>
      <Editor automation={editing()} onClose={() => setEditing(null)} onSaved={setList} />
      <CodeEditor
        name={editingCode()}
        onClose={() => setEditingCode(null)}
        onSaved={() => {
          loadCode();
          loadSettings(); // the action list in the editor
        }}
      />
      <RunView runId={watching()?.id ?? null} title={watching()?.title ?? ""} onClose={() => setWatching(null)} />
    </div>
  );
}
