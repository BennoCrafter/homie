// The front page: a tile per stack (its web UIs as links) and per extra link, in groups; then the host at a glance.
// Typing anywhere finds a tile (no search box; a small pill shows what you typed), Enter opens the first.
// Admins can edit the layout: drag tiles (also into another group), hide them, edit them, rename groups, pick a size.
import { createEffect, createSignal, For, onSettled, Show, snapshot } from "solid-js";
import { HostStrip } from "../components/HostStrip";
import { StackIcon } from "../components/stacks/StackIcon";
import { DOT, linkUrl, stackTone } from "../components/stacks/status";
import { Button } from "../components/ui/Button";
import { Field } from "../components/ui/Field";
import { Icon } from "../components/ui/Icon";
import { Modal } from "../components/ui/Modal";
import { Select } from "../components/ui/Select";
import { toast } from "../components/ui/toast";
import { api, type Layout, type Stack } from "../lib/api";
import { rank } from "../lib/fuzzy";
import { live } from "../lib/live";
import { typeToSearch } from "../lib/typeahead";
import { dashboard, loadDashboard, look, setDashboard } from "../state/dashboard";
import { isAdmin, isUser } from "../state/me";

type Tile = { key: string; label: string; icon: string; name: string; description: string; url: string; group: string; stack?: Stack };

const SIZES = {
  compact: { grid: "grid-cols-2 sm:grid-cols-3 lg:grid-cols-4", icon: "size-8", pad: "p-2.5", text: false },
  normal: { grid: "grid-cols-1 sm:grid-cols-2 lg:grid-cols-3", icon: "size-10", pad: "p-3.5", text: true },
  large: { grid: "grid-cols-1 lg:grid-cols-2", icon: "size-14", pad: "p-5", text: true },
} as const;

const layout = (): Required<Layout> => {
  const l = dashboard()?.layout ?? {};
  return { order: l.order ?? [], hidden: l.hidden ?? [], groups: l.groups ?? [], size: l.size ?? "normal" };
};

/** Every tile, in the saved order (new ones at the end). */
function allTiles(): Tile[] {
  const stacks: Tile[] = (live.stacks ?? [])
    .filter((s) => s.links.length)
    .map((s) => ({ key: s.name, label: s.label, icon: s.icon, name: s.name, description: s.description, url: linkUrl(s.links[0]), group: s.group, stack: s }));
  const links: Tile[] = (dashboard()?.links ?? []).map((l) => ({
    key: `link:${l.name}`, label: l.name, icon: l.icon ?? "", name: l.name.toLowerCase().replace(/\s+/g, "-"), description: l.description ?? "",
    url: /^https?:\/\//.test(l.url) ? l.url : `http://${l.url}`, group: l.group ?? "",
  }));
  const order = layout().order;
  const at = (t: Tile) => (order.includes(t.key) ? order.indexOf(t.key) : order.length);
  return [...stacks, ...links].sort((a, b) => at(a) - at(b));
}

const isHidden = (t: Tile) => layout().hidden.includes(t.key) || (t.stack ? !t.stack.dashboard : false);

/** Groups in the saved order, then any others in order of first appearance; the unnamed one first. */
function groups(list: Tile[]): [string, Tile[]][] {
  const names = ["", ...layout().groups, ...list.map((t) => t.group)];
  const out = new Map<string, Tile[]>(names.map((n) => [n, []]));
  for (const t of list) out.get(t.group)!.push(t);
  return [...out].filter(([name, ts]) => ts.length || (name && layout().groups.includes(name)));
}

async function saveLayout(change: Layout) {
  const next = { ...layout(), ...change };
  setDashboard((d) => (d ? { ...d, layout: next } : d));
  await api.saveLayout(next).catch((e) => toast(e.message, "error"));
}

/** A tile's group: a stack's own setting, or the link's. */
async function setGroup(t: Tile, group: string) {
  if (t.group === group) return;
  if (t.stack) await api.saveStack(t.stack.name, { group });
  else {
    const links = snapshot(dashboard()!.links).map((l) => (`link:${l.name}` === t.key ? { ...l, group } : l));
    await api.saveLinks(links);
  }
  await loadDashboard();
}

export function Dashboard() {
  const [query, setQuery] = createSignal("");
  const [editing, setEditing] = createSignal(false);
  const [dragged, setDragged] = createSignal<string | null>(null);
  const [edit, setEdit] = createSignal<Tile | null>(null);
  let box: HTMLInputElement | undefined;
  typeToSearch(() => box, setQuery);
  onSettled(() => {
    loadDashboard();
  });

  const visible = () => allTiles().filter((t) => editing() || !isHidden(t));
  const found = () => rank(query(), visible(), (t) => `${t.label} ${t.name} ${t.description} ${t.stack?.links.map((l) => l.label).join(" ") ?? ""}`);
  const size = () => SIZES[(layout().size as keyof typeof SIZES) ?? "normal"] ?? SIZES.normal;

  const drop = async (target: Tile | null, group: string) => {
    const key = dragged();
    setDragged(null);
    const moving = allTiles().find((t) => t.key === key);
    if (!moving || moving.key === target?.key) return;
    const order = allTiles().map((t) => t.key).filter((k) => k !== moving.key);
    order.splice(target ? order.indexOf(target.key) : order.length, 0, moving.key);
    await saveLayout({ order });
    await setGroup(moving, group);
  };

  return (
    <div class="flex flex-col gap-7">
      <header class="flex flex-wrap items-center justify-between gap-4">
        <div class="flex items-center gap-3">
          {look().logo && <img src={look().logo} alt="" class="size-11 rounded-xl object-contain" />}
          <div>
            <h1 class="text-2xl font-extrabold tracking-tight">{look().title || dashboard()?.name || "Dashboard"}</h1>
            {look().subtitle && <p class="text-sm text-muted">{look().subtitle}</p>}
          </div>
        </div>
        <Show when={isAdmin()}>
          <div class="flex items-center gap-2">
            <Show when={editing()}>
              <Select
                class="w-32"
                options={[{ value: "compact", label: "Compact" }, { value: "normal", label: "Normal" }, { value: "large", label: "Large" }]}
                value={layout().size}
                onChange={(v) => saveLayout({ size: v })}
              />
              <Button
                onClick={() => {
                  const name = prompt("Name of the new group");
                  if (name?.trim()) saveLayout({ groups: [...layout().groups, name.trim()] });
                }}
              >
                <Icon name="plus" class="size-3.5" /> Group
              </Button>
            </Show>
            <Button variant={editing() ? "primary" : "default"} onClick={() => setEditing(!editing())}>
              <Icon name={editing() ? "check" : "pencil"} class="size-3.5" /> {editing() ? "Done" : "Edit"}
            </Button>
          </div>
        </Show>
      </header>

      {/* the search box is there for the keyboard only; what you typed shows as a pill */}
      <input
        ref={box}
        class="sr-only"
        aria-label="Find a tile"
        value={query()}
        onInput={(e) => setQuery(e.currentTarget.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && found()[0]) window.open(found()[0].url, "_blank", "noopener");
        }}
      />
      <Show when={query()}>
        <div class="page-in fixed top-5 left-1/2 z-40 flex -translate-x-1/2 items-center gap-2 rounded-full border border-line bg-panel px-4 py-2 text-sm shadow-card">
          <Icon name="search" class="size-4 text-muted" />
          <span class="font-semibold">{query()}</span>
          <span class="text-xs text-muted">Enter opens · Esc clears</span>
        </div>
      </Show>

      <Show when={live.stacks} fallback={<div class={`grid gap-3 ${size().grid}`}><For each={Array(6)}>{() => <div class="card h-[76px] pulse" />}</For></div>}>
        <Show
          when={!query()}
          fallback={
            <div class={`grid gap-3 ${size().grid}`}>
              <For each={found()} fallback={<p class="text-sm text-muted">Nothing called “{query()}”.</p>}>
                {(t, i) => <TileView tile={t} size={size()} first={i() === 0} />}
              </For>
            </div>
          }
        >
          <For each={groups(visible())}>
            {([group, list]) => (
              <section
                onDragOver={(e) => editing() && e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  drop(null, group);
                }}
                class={editing() ? "rounded-2xl border border-dashed border-line p-3" : ""}
              >
                <Show when={group || editing()}>
                  <Show
                    when={editing() && group}
                    fallback={<h2 class="mb-2 text-xs font-bold tracking-wide text-muted uppercase">{group || "Ungrouped"}</h2>}
                  >
                    <input
                      class="mb-2 w-full rounded-md bg-transparent px-1 text-xs font-bold tracking-wide text-muted uppercase outline-none focus:bg-hover"
                      value={group}
                      aria-label="Group name"
                      onChange={async (e) => {
                        const name = e.currentTarget.value.trim();
                        await saveLayout({ groups: layout().groups.map((g) => (g === group ? name : g)) });
                        for (const t of list) await setGroup(t, name);
                      }}
                    />
                  </Show>
                </Show>
                <div class={`grid gap-3 ${size().grid}`}>
                  <For each={list}>
                    {(t) => (
                      <TileView
                        tile={t}
                        size={size()}
                        editing={editing()}
                        dragging={dragged() === t.key}
                        onDragStart={() => setDragged(t.key)}
                        onDrop={() => drop(t, group)}
                        onHide={() => saveLayout({ hidden: isHidden(t) ? layout().hidden.filter((k) => k !== t.key) : [...layout().hidden, t.key] })}
                        onEdit={() => setEdit(t)}
                      />
                    )}
                  </For>
                </div>
                <Show when={editing() && !list.length}>
                  <p class="py-4 text-center text-xs text-muted">Drag tiles here</p>
                </Show>
              </section>
            )}
          </For>
        </Show>
      </Show>
      <Show when={isUser()}>
        <HostStrip />
      </Show>
      <TileEditor tile={edit()} onClose={() => setEdit(null)} />
    </div>
  );
}

function TileView(props: {
  tile: Tile;
  size: (typeof SIZES)[keyof typeof SIZES];
  first?: boolean;
  editing?: boolean;
  dragging?: boolean;
  onDragStart?: () => void;
  onDrop?: () => void;
  onHide?: () => void;
  onEdit?: () => void;
}) {
  const t = props.tile;
  const hidden = () => isHidden(t);
  return (
    <div
      class={`card group relative flex items-center gap-3 ${props.size.pad} ${props.editing ? "cursor-grab" : "tile"} ${props.first ? "is-first" : ""} ${
        props.dragging ? "opacity-40" : ""
      } ${props.editing && hidden() ? "opacity-50" : ""}`}
      draggable={props.editing ? "true" : "false"}
      onDragStart={(e) => {
        e.dataTransfer?.setData("text/plain", t.key);
        props.onDragStart?.();
      }}
      onDragOver={(e) => props.editing && e.preventDefault()}
      onDrop={(e) => {
        if (!props.editing) return;
        e.preventDefault();
        e.stopPropagation();
        props.onDrop?.();
      }}
    >
      <StackIcon icon={t.icon} name={t.name} label={t.label} size={props.size.icon} />
      <div class="min-w-0 flex-1">
        <Show when={!props.editing} fallback={<span class="font-bold">{t.label}</span>}>
          <a href={t.url} target="_blank" rel="noopener" class="font-bold after:absolute after:inset-0 after:rounded-[14px] after:content-['']">
            {t.label}
          </a>
        </Show>
        <Show when={props.size.text}>
          <div class="flex flex-wrap items-center gap-1.5 text-xs text-muted">
            <Show when={(t.stack?.links.length ?? 0) > 1} fallback={<span class="truncate">{t.description}</span>}>
              <For each={t.stack!.links}>
                {(l) => (
                  <a href={linkUrl(l)} target="_blank" rel="noopener" class="relative z-10 rounded-md bg-hover px-1.5 py-0.5 transition-colors hover:bg-primary-soft hover:text-primary">
                    {l.label}
                  </a>
                )}
              </For>
            </Show>
          </div>
        </Show>
      </div>
      <Show
        when={props.editing}
        fallback={
          <>
            <Show when={t.stack}>
              {(s) => <span class={`size-2 shrink-0 rounded-full ${DOT[stackTone(s())]}`} title={`${s().running}/${s().services.length} running`} />}
            </Show>
            <Icon name="arrow" class="tile-arrow size-4 shrink-0 text-primary" />
          </>
        }
      >
        <button type="button" class="cursor-pointer rounded-md p-1 text-muted hover:bg-hover hover:text-fg" aria-label={hidden() ? "Show" : "Hide"} title={hidden() ? "Show" : "Hide"} onClick={props.onHide}>
          <Icon name={hidden() ? "eye" : "x"} class="size-4" />
        </button>
        <button type="button" class="cursor-pointer rounded-md p-1 text-muted hover:bg-hover hover:text-fg" aria-label="Edit tile" onClick={props.onEdit}>
          <Icon name="pencil" class="size-4" />
        </button>
      </Show>
    </div>
  );
}

/** Name, icon and description of a tile: a stack's portal settings, or the link itself. */
function TileEditor(props: { tile: Tile | null; onClose: () => void }) {
  const [label, setLabel] = createSignal("");
  const [icon, setIcon] = createSignal("");
  const [description, setDescription] = createSignal("");
  const [url, setUrl] = createSignal("");
  createEffect(
    () => props.tile,
    (t) => {
      if (!t) return;
      setLabel(t.label);
      setIcon(t.icon);
      setDescription(t.description);
      setUrl(t.url);
    },
  );
  const save = async () => {
    const t = props.tile!;
    try {
      if (t.stack) await api.saveStack(t.stack.name, { label: label() === t.stack.name ? "" : label(), icon: icon(), description: description() });
      else
        await api.saveLinks(
          snapshot(dashboard()!.links).map((l) => (`link:${l.name}` === t.key ? { ...l, name: label(), icon: icon(), description: description(), url: url() } : l)),
        );
      await loadDashboard();
      props.onClose();
    } catch (e) {
      toast((e as Error).message, "error");
    }
  };
  return (
    <Modal open={!!props.tile} onOpenChange={(o) => !o && props.onClose()} title="Edit tile">
      <form class="flex flex-col gap-3 px-5 pb-5" onSubmit={(e) => { e.preventDefault(); save(); }}>
        <Field label="Name" value={label()} onInput={(e) => setLabel(e.currentTarget.value)} />
        <Field label="Icon" hint="A dashboard-icons name, lucide:<name>, or an image URL. Empty: guessed from the name." value={icon()} onInput={(e) => setIcon(e.currentTarget.value)} />
        <Field label="Description" value={description()} onInput={(e) => setDescription(e.currentTarget.value)} />
        <Show when={!props.tile?.stack}>
          <Field label="URL" value={url()} onInput={(e) => setUrl(e.currentTarget.value)} />
        </Show>
        <div class="flex justify-end gap-2">
          <Button onClick={props.onClose}>Cancel</Button>
          <Button type="submit" variant="primary">Save</Button>
        </div>
      </form>
    </Modal>
  );
}
