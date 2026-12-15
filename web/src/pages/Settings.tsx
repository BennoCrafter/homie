// Settings in sections (a sidebar, like magpie), the ones changed most first and Advanced last. Every change saves by
// itself. Typing anywhere (or ⌘F) searches every section and shows the matching cards in place.
import { createSignal, createStore, For, onCleanup, onSettled, Show, snapshot } from "solid-js";
import type { JSX } from "@solidjs/web";
import { PluginForm, type Values } from "../components/settings/PluginForm";
import { Button } from "../components/ui/Button";
import { Field, inputClass } from "../components/ui/Field";
import { Icon, type IconName } from "../components/ui/Icon";
import { Select } from "../components/ui/Select";
import { Switch } from "../components/ui/Switch";
import { confirm } from "../components/ui/confirm";
import { toast } from "../components/ui/toast";
import { api, type Channel, type DashboardLink, type PluginInfo, type User } from "../lib/api";
import { typeToSearch } from "../lib/typeahead";
import { applyTheme, theme, type Theme } from "../state/appearance";
import { askHidden, setAskHidden } from "../state/chat";
import { me } from "../state/me";
import { loadSettings, pluginsOf, setSettings, settings } from "../state/settings";

type Card = { id: string; words: string; render: () => JSX.Element };
type Section = { id: string; label: string; icon: IconName; cards: () => Card[] };

const plugin = (name: string): Card[] => {
  const p = pluginsOf("section").find((x) => x.name === name);
  return p ? [{ id: name, words: [p.label, p.description, ...p.options.flatMap((o) => [o.label, o.hint])].join(" "), render: () => <SectionCard plugin={p} /> }] : [];
};

const SECTIONS: Section[] = [
  { id: "notifications", label: "Notifications", icon: "bell", cards: () => [{ id: "channels", words: "notification channels pigeon discord home assistant push phone", render: () => <Channels /> }] },
  { id: "dashboard", label: "Dashboard", icon: "grid", cards: () => [{ id: "dashboard", words: "dashboard title subtitle logo links tiles", render: () => <DashboardCard /> }] },
  { id: "users", label: "Users", icon: "user", cards: () => [{ id: "users", words: "users accounts admin password login", render: () => <Users /> }] },
  { id: "backups", label: "Backups & health", icon: "archive", cards: () => [...plugin("backups"), ...plugin("health")] },
  { id: "integrations", label: "Integrations", icon: "external", cards: () => [...plugin("caddy"), ...plugin("docs"), ...plugin("git")] },
  { id: "chat", label: "Chat", icon: "message", cards: () => plugin("chat") },
  { id: "appearance", label: "Appearance", icon: "palette", cards: () => [{ id: "appearance", words: "appearance theme dark light ask button", render: () => <Appearance /> }] },
  {
    id: "advanced",
    label: "Advanced",
    icon: "sliders",
    cards: () => [...plugin("server"), { id: "restart", words: "restart reboot mac minibob server", render: () => <Restart /> }],
  },
];

export function SettingsPage() {
  const [query, setQuery] = createSignal("");
  const [section, setSection] = createSignal(location.hash.slice(1) || "notifications");
  let box: HTMLInputElement | undefined;
  typeToSearch(() => box, setQuery);
  onSettled(() => {
    loadSettings().catch((e) => toast(e.message, "error"));
    const hash = () => setSection(location.hash.slice(1) || "notifications");
    window.addEventListener("hashchange", hash);
    onCleanup(() => window.removeEventListener("hashchange", hash));
  });
  const found = () => SECTIONS.flatMap((s) => s.cards().filter((c) => c.words.toLowerCase().includes(query().toLowerCase())));
  const current = () => SECTIONS.find((s) => s.id === section()) ?? SECTIONS[0];

  return (
    <div class="flex flex-col gap-5">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <h1 class="text-2xl font-extrabold tracking-tight">Settings</h1>
        <label class="relative w-full sm:w-72">
          <Icon name="search" class="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted" />
          <input ref={box} class={`${inputClass} pl-9`} placeholder="Type to search settings…" value={query()} onInput={(e) => setQuery(e.currentTarget.value)} />
        </label>
      </div>
      <Show when={settings()} fallback={<div class="card h-40 pulse" />}>
        <div class="grid gap-6 md:grid-cols-[190px_1fr]">
          <nav class="flex gap-1 overflow-x-auto md:sticky md:top-6 md:flex-col md:self-start" aria-label="Sections">
            <For each={SECTIONS}>
              {(s) => (
                <a
                  href={`#${s.id}`}
                  class={`flex shrink-0 items-center gap-2 rounded-lg px-3 py-1.5 text-sm transition-colors ${
                    !query() && section() === s.id ? "bg-primary-soft font-semibold text-primary" : "text-muted hover:bg-hover hover:text-fg"
                  }`}
                  onClick={() => setQuery("")}
                >
                  <Icon name={s.icon} class="size-4" /> {s.label}
                </a>
              )}
            </For>
          </nav>
          <Show keyed when={query() ? `?${query()}` : section()}>
            <div class="page-in flex min-w-0 flex-col gap-5">
              <Show when={query()} fallback={<For each={current().cards()}>{(c) => c.render()}</For>}>
                <For each={found()} fallback={<p class="text-sm text-muted">No setting matches “{query()}”.</p>}>
                  {(c) => c.render()}
                </For>
              </Show>
            </div>
          </Show>
        </div>
      </Show>
    </div>
  );
}

function CardBox(props: { title: string; description?: string; children: JSX.Element; status?: string }) {
  return (
    <section class="card p-5">
      <div class="mb-4 flex items-start justify-between gap-4">
        <div>
          <h2 class="font-bold">{props.title}</h2>
          {props.description && <p class="mt-0.5 text-sm text-muted">{props.description}</p>}
        </div>
        <span class={`shrink-0 text-xs transition-opacity ${props.status ? "opacity-100" : "opacity-0"} ${props.status === "Not saved" ? "text-danger" : "text-muted"}`}>
          {props.status || "Saved"}
        </span>
      </div>
      {props.children}
    </section>
  );
}

/** Saves `save()` 700 ms after the last change; `status` says how it went. */
function autosave(save: () => Promise<unknown>) {
  const [status, setStatus] = createSignal("");
  let timer: ReturnType<typeof setTimeout> | undefined;
  const changed = () => {
    setStatus("Saving…");
    clearTimeout(timer);
    timer = setTimeout(async () => {
      try {
        await save();
        setStatus("Saved");
        setTimeout(() => setStatus((s) => (s === "Saved" ? "" : s)), 1500);
      } catch (e) {
        setStatus("Not saved");
        toast((e as Error).message, "error");
      }
    }, 700);
  };
  return { status, changed };
}

function SectionCard(props: { plugin: PluginInfo }) {
  const [draft, setDraft] = createStore<Values>({ ...(settings()!.sections[props.plugin.name] ?? {}) });
  const { status, changed } = autosave(async () => setSettings(await api.saveSection(props.plugin.name, snapshot(draft))));
  return (
    <CardBox title={props.plugin.label} description={props.plugin.description} status={status()}>
      <PluginForm
        plugin={props.plugin}
        values={draft}
        onChange={(k, v) => {
          setDraft((d) => { d[k] = v; });
          changed();
        }}
      />
    </CardBox>
  );
}

function Channels() {
  const [list, setList] = createStore<Channel[]>(structuredClone(snapshot(settings()!.channels)));
  const notifiers = () => pluginsOf("notifier");
  const plugin = (type: string) => notifiers().find((p) => p.name === type)!;
  const { status, changed } = autosave(async () => {
    const s = await api.saveChannels(snapshot(list));
    setSettings(s);
    setList((l) => { s.channels.forEach((c, i) => { if (l[i] && !l[i].id) l[i].id = c.id; }); }); // new ones got an id
  });
  const change = (fn: (l: Channel[]) => void) => {
    setList(fn);
    changed();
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
    <CardBox title="Notification channels" description="Where automations send their messages. Every automation picks one or more channels." status={status()}>
      <div class="flex flex-col gap-3">
        <For each={list}>
          {(c, i) => (
            <div class="rounded-xl border border-line p-4">
              <div class="mb-3 flex items-center gap-2">
                <input class={`${inputClass} font-semibold`} value={c.name} onInput={(e) => change((l) => { l[i()].name = e.currentTarget.value; })} />
                <span class="shrink-0 rounded-md bg-hover px-2 py-1 text-xs text-muted">{plugin(c.type)?.label}</span>
                <Button size="sm" onClick={() => test(c)}>Test</Button>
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
    </CardBox>
  );
}

function DashboardCard() {
  const look = settings()!.appearance as { title?: string; subtitle?: string; logo?: string };
  const [draft, setDraft] = createStore({ title: look.title ?? "", subtitle: look.subtitle ?? "", logo: look.logo ?? "" });
  const [links, setLinks] = createStore<DashboardLink[]>(structuredClone(snapshot(settings()!.links)));
  const { status, changed } = autosave(async () => {
    await api.saveAppearance({ ...settings()!.appearance, ...snapshot(draft) });
    setSettings(await api.saveLinks(snapshot(links).filter((l) => l.name && l.url)));
  });
  const edit = (fn: () => void) => {
    fn();
    changed();
  };
  const FIELDS = [["name", "Name"], ["url", "URL"], ["icon", "Icon"], ["group", "Group"]] as const;
  return (
    <CardBox title="Dashboard" description="Its heading, and tiles for things that aren't stacks (Home Assistant on another machine, a router…)." status={status()}>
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
          <Button onClick={() => setLinks((ls) => { ls.push({ name: "", url: "", icon: "", description: "", group: "" }); })}>
            <Icon name="plus" class="size-3.5" /> Add link
          </Button>
        </div>
      </div>
    </CardBox>
  );
}

function Users() {
  const [list, setList] = createSignal<User[]>([]);
  const [name, setName] = createSignal("");
  const [password, setPassword] = createSignal("");
  const [role, setRole] = createSignal("user");
  onSettled(() => {
    api.users().then(setList);
  });
  const run = async (fn: () => Promise<User[]>, ok: string) => {
    try {
      setList(await fn());
      toast(ok, "ok");
    } catch (e) {
      toast((e as Error).message, "error");
    }
  };
  return (
    <CardBox title="Users" description="Without a login you see the dashboard and can ask the chat (it can only look). Users also see stacks, logs and stats. Admins can change everything.">
      <div class="flex flex-col divide-y divide-line">
        <For each={list()}>
          {(u) => (
            <div class="flex items-center gap-3 py-2 text-sm">
              <Icon name="user" class="size-4 text-muted" />
              <span class="flex-1 font-semibold">
                {u.name} {u.name === me().name && <span class="font-normal text-muted">(you)</span>}
              </span>
              <Select
                class="w-32"
                options={[{ value: "user", label: "User" }, { value: "admin", label: "Admin" }]}
                value={u.role}
                onChange={(r) => run(() => api.saveUser({ name: u.name, role: r }), `${u.name} is ${r === "admin" ? "an admin" : "a user"} now`)}
              />
              <Button
                size="sm"
                variant="ghost"
                onClick={async () => {
                  const pw = prompt(`New password for ${u.name} (at least 8 characters)`);
                  if (pw) run(() => api.saveUser({ name: u.name, role: u.role, password: pw }), "Password changed");
                }}
              >
                Password
              </Button>
              <Button
                size="sm"
                variant="danger"
                aria-label={`Delete ${u.name}`}
                onClick={async () => {
                  if (await confirm({ title: `Delete ${u.name}?`, body: "They can't log in any more.", action: "Delete", danger: true }))
                    run(() => api.deleteUser(u.name), `${u.name} deleted`);
                }}
              >
                <Icon name="trash" class="size-3.5" />
              </Button>
            </div>
          )}
        </For>
      </div>
      <form
        class="mt-4 grid items-end gap-2 sm:grid-cols-[1fr_1fr_auto_auto]"
        onSubmit={(e) => {
          e.preventDefault();
          run(() => api.saveUser({ name: name(), role: role(), password: password() }), `${name()} added`).then(() => {
            setName("");
            setPassword("");
          });
        }}
      >
        <Field label="Name" value={name()} onInput={(e) => setName(e.currentTarget.value)} autocomplete="off" />
        <Field label="Password" type="password" value={password()} onInput={(e) => setPassword(e.currentTarget.value)} autocomplete="new-password" />
        <Select class="w-28" options={[{ value: "user", label: "User" }, { value: "admin", label: "Admin" }]} value={role()} onChange={setRole} />
        <Button type="submit" disabled={!name() || !password()}>
          <Icon name="plus" class="size-3.5" /> Add
        </Button>
      </form>
    </CardBox>
  );
}

function Appearance() {
  const [t, setT] = createSignal<Theme>(theme());
  return (
    <CardBox title="Appearance" description="Per browser.">
      <div class="flex flex-col gap-3">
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
        <Switch checked={!askHidden()} onChange={(on) => setAskHidden(!on)} hint="⌘K opens the chat either way.">
          Show the Ask button
        </Switch>
      </div>
    </CardBox>
  );
}

function Restart() {
  return (
    <CardBox title={`Restart ${settings()?.sections.server?.name ?? "the server"}`} description="Restarts the Mac. Apps are asked to quit first; homie and the stacks come back by themselves after login.">
      <Button
        variant="danger"
        onClick={async () => {
          if (await confirm({ title: "Restart the Mac now?", body: "Everything on it is down for a few minutes.", action: "Restart", danger: true }))
            api.restartMac().then(() => toast("Restarting… back in a few minutes", "info")).catch((e) => toast(e.message, "error"));
        }}
      >
        <Icon name="power" class="size-3.5" /> Restart now
      </Button>
    </CardBox>
  );
}

