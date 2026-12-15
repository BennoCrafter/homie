// Every setting on one searchable page: homie's sections, notification channels, appearance.
import { createSignal, createStore, For, onSettled, Show, snapshot } from "solid-js";
import { matches, PluginForm, type Values } from "../components/settings/PluginForm";
import { Button } from "../components/ui/Button";
import { inputClass } from "../components/ui/Field";
import { Icon } from "../components/ui/Icon";
import { Select } from "../components/ui/Select";
import { confirm } from "../components/ui/confirm";
import { toast } from "../components/ui/toast";
import { api, type Channel, type DashboardLink, type PluginInfo } from "../lib/api";
import { Field } from "../components/ui/Field";
import { applyTheme, theme, type Theme } from "../state/appearance";
import { loadSettings, pluginsOf, setSettings, settings } from "../state/settings";

export function SettingsPage() {
  const [search, setSearch] = createSignal("");
  onSettled(() => {
    loadSettings().catch((e) => toast(e.message, "error"));
  });
  const sections = () => pluginsOf("section").filter((p) => !search() || p.label.toLowerCase().includes(search().toLowerCase()) || p.options.some((o) => matches(o, search())));
  const channelsMatch = () => !search() || "channels notifications pigeon discord home assistant".includes(search().toLowerCase());
  const themeMatch = () => !search() || "appearance theme dark light dashboard title logo links".includes(search().toLowerCase());

  return (
    <div class="flex flex-col gap-6">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <h1 class="text-2xl font-extrabold tracking-tight">Settings</h1>
        <label class="relative w-full sm:w-72">
          <Icon name="search" class="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted" />
          <input class={`${inputClass} pl-9`} placeholder="Search settings" value={search()} onInput={(e) => setSearch(e.currentTarget.value)} />
        </label>
      </div>
      <Show when={settings()} fallback={<div class="card h-40 pulse" />}>
        <For each={sections()}>{(p) => <SectionCard plugin={p} search={p.label.toLowerCase().includes(search().toLowerCase()) ? "" : search()} />}</For>
        <Show when={channelsMatch()}>
          <Channels />
        </Show>
        <Show when={themeMatch()}>
          <DashboardCard />
          <Appearance />
        </Show>
        <Show when={!sections().length && !channelsMatch() && !themeMatch()}>
          <p class="text-sm text-muted">No setting matches “{search()}”.</p>
        </Show>
      </Show>
    </div>
  );
}

function Card(props: { title: string; description?: string; children: unknown; actions?: unknown }) {
  return (
    <section class="card p-5">
      <div class="mb-4 flex items-start justify-between gap-4">
        <div>
          <h2 class="font-bold">{props.title}</h2>
          {props.description && <p class="mt-0.5 text-sm text-muted">{props.description}</p>}
        </div>
        <div class="flex shrink-0 gap-2">{props.actions as never}</div>
      </div>
      {props.children as never}
    </section>
  );
}

function SectionCard(props: { plugin: PluginInfo; search: string }) {
  const saved = () => settings()!.sections[props.plugin.name] ?? {};
  const [draft, setDraft] = createStore<Values>({ ...saved() });
  const [dirty, setDirty] = createSignal(false);
  const save = async () => {
    try {
      setSettings(await api.saveSection(props.plugin.name, snapshot(draft)));
      setDirty(false);
      toast(`${props.plugin.label} saved`, "ok");
    } catch (e) {
      toast((e as Error).message, "error");
    }
  };
  return (
    <Card
      title={props.plugin.label}
      description={props.plugin.description}
      actions={
        <Show when={dirty()}>
          <Button variant="primary" size="sm" onClick={save}>
            Save
          </Button>
        </Show>
      }
    >
      <PluginForm
        plugin={props.plugin}
        values={draft}
        search={props.search}
        onChange={(k, v) => {
          setDraft((d) => { d[k] = v; });
          setDirty(true);
        }}
      />
    </Card>
  );
}

function Channels() {
  const [list, setList] = createStore<Channel[]>(structuredClone(snapshot(settings()!.channels)));
  const [dirty, setDirty] = createSignal(false);
  const notifiers = () => pluginsOf("notifier");
  const plugin = (type: string) => notifiers().find((p) => p.name === type)!;
  const change = (fn: (l: Channel[]) => void) => {
    setList(fn);
    setDirty(true);
  };
  const save = async () => {
    try {
      const s = await api.saveChannels(snapshot(list));
      setSettings(s);
      setList(() => structuredClone(snapshot(s.channels)));
      setDirty(false);
      toast("Channels saved", "ok");
    } catch (e) {
      toast((e as Error).message, "error");
    }
  };
  const test = async (c: Channel) => {
    try {
      toast((await api.test({ kind: "notifier", name: c.type, values: snapshot(c.options ?? {}), scope: c.id ? `channel.${c.id}` : "" })).message, "ok");
    } catch (e) {
      toast((e as Error).message, "error", { title: "Test failed" });
    }
  };
  const [adding, setAdding] = createSignal("pigeon");

  return (
    <Card
      title="Notification channels"
      description="Where automations send their messages. Every automation picks one or more channels."
      actions={
        <Show when={dirty()}>
          <Button variant="primary" size="sm" onClick={save}>
            Save
          </Button>
        </Show>
      }
    >
      <div class="flex flex-col gap-3">
        <For each={list}>
          {(c, i) => (
            <div class="rounded-xl border border-line p-4">
              <div class="mb-3 flex items-center gap-2">
                <input
                  class={`${inputClass} font-semibold`}
                  value={c.name}
                  onInput={(e) => change((l) => { l[i()].name = e.currentTarget.value; })}
                />
                <span class="shrink-0 rounded-md bg-hover px-2 py-1 text-xs text-muted">{plugin(c.type)?.label}</span>
                <Button size="sm" onClick={() => test(c)}>
                  Test
                </Button>
                <Button
                  size="sm"
                  variant="danger"
                  aria-label="Delete channel"
                  onClick={async () => {
                    if (await confirm({ title: `Delete ${c.name}?`, body: "Automations that send to it stop doing so.", action: "Delete", danger: true }))
                      change((l) => { l.splice(i(), 1); });
                  }}
                >
                  <Icon name="trash" class="size-3.5" />
                </Button>
              </div>
              <PluginForm plugin={plugin(c.type)} values={c.options ?? {}} onChange={(k, v) => change((l) => { (l[i()].options ??= {})[k] = v; })} />
            </div>
          )}
        </For>
        <div class="flex items-center gap-2">
          <Select class="w-56" options={notifiers().map((p) => ({ value: p.name, label: p.label }))} value={adding()} onChange={setAdding} />
          <Button onClick={() => change((l) => { l.push({ id: "", type: adding(), name: plugin(adding()).label, options: {} }); })}>
            <Icon name="plus" class="size-3.5" /> Add channel
          </Button>
        </div>
      </div>
    </Card>
  );
}

function Appearance() {
  const [t, setT] = createSignal<Theme>(theme());
  return (
    <Card title="Appearance" description="Per browser.">
      <Select
        class="w-56"
        label="Theme"
        options={[
          { value: "system", label: "Like the system" },
          { value: "light", label: "Light" },
          { value: "dark", label: "Dark" },
        ]}
        value={t()}
        onChange={(v) => {
          setT(v as Theme);
          applyTheme(v as Theme);
        }}
      />
    </Card>
  );
}

function DashboardCard() {
  const look = settings()!.appearance as { title?: string; subtitle?: string; logo?: string };
  const [draft, setDraft] = createStore({ title: look.title ?? "", subtitle: look.subtitle ?? "", logo: look.logo ?? "" });
  const [links, setLinks] = createStore<DashboardLink[]>(structuredClone(snapshot(settings()!.links)));
  const [dirty, setDirty] = createSignal(false);
  const save = async () => {
    try {
      await api.saveAppearance({ ...settings()!.appearance, ...snapshot(draft) });
      setSettings(await api.saveLinks(snapshot(links).filter((l) => l.name && l.url)));
      setDirty(false);
      toast("Dashboard saved", "ok");
    } catch (e) {
      toast((e as Error).message, "error");
    }
  };
  const edit = (fn: () => void) => {
    fn();
    setDirty(true);
  };
  const FIELDS = [["name", "Name"], ["url", "URL"], ["icon", "Icon"], ["group", "Group"]] as const;
  return (
    <Card
      title="Dashboard"
      description="Its heading, and tiles for things that aren't stacks (Home Assistant on another machine, a router…)."
      actions={<Show when={dirty()}><Button variant="primary" size="sm" onClick={save}>Save</Button></Show>}
    >
      <div class="grid gap-4 sm:grid-cols-3">
        <Field label="Title" value={draft.title} onInput={(e) => edit(() => setDraft((d) => { d.title = e.currentTarget.value; }))} />
        <Field label="Subtitle" value={draft.subtitle} onInput={(e) => edit(() => setDraft((d) => { d.subtitle = e.currentTarget.value; }))} />
        <Field label="Logo" hint="An image URL, or /icons/<file>" value={draft.logo} onInput={(e) => edit(() => setDraft((d) => { d.logo = e.currentTarget.value; }))} />
      </div>
      <h3 class="mt-5 mb-2 text-sm font-semibold">Links</h3>
      <div class="flex flex-col gap-2">
        <For each={links}>
          {(l, i) => (
            <div class="grid grid-cols-2 gap-2 rounded-lg border border-line p-2 sm:grid-cols-[1fr_1.5fr_1fr_1fr_auto]">
              <For each={FIELDS}>
                {([key, label]) => (
                  <input
                    class={inputClass}
                    placeholder={label}
                    aria-label={label}
                    value={(l[key] as string) ?? ""}
                    onInput={(e) => edit(() => setLinks((ls) => { ls[i()][key] = e.currentTarget.value; }))}
                  />
                )}
              </For>
              <Button variant="danger" aria-label="Remove link" onClick={() => edit(() => setLinks((ls) => { ls.splice(i(), 1); }))}>
                <Icon name="trash" class="size-3.5" />
              </Button>
            </div>
          )}
        </For>
        <div>
          <Button onClick={() => edit(() => setLinks((ls) => { ls.push({ name: "", url: "", icon: "", description: "", group: "" }); }))}>
            <Icon name="plus" class="size-3.5" /> Add link
          </Button>
        </div>
      </div>
    </Card>
  );
}
