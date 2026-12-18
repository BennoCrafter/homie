// The front page, laid out like a phone's home screen: named groups of cards. A card is a stack, one web UI of a
// stack, a link or a widget, in three sizes (small: icon and name; wide 2×1; large 2×2). New stacks appear at the end.
// Typing anywhere finds an app (no search box; a small pill shows what you typed), Enter opens the first.
// Admins edit by "Edit" or a long press: cards wiggle, a tap opens a card's editor, dragging moves it (mouse or finger).
import { createEffect, createSignal, flush, For, Show } from "solid-js";
import type { JSX } from "@solidjs/web";
import { Widget, WIDGETS, widgetHref, widgetLabel, type Size } from "../components/dashboard/Widgets";
import { StackIcon } from "../components/stacks/StackIcon";
import { DOT, linkUrl, stackTone } from "../components/stacks/status";
import { Button } from "../components/ui/Button";
import { confirm, prompt } from "../components/ui/confirm";
import { Field } from "../components/ui/Field";
import { Icon } from "../components/ui/Icon";
import { Menu } from "../components/ui/Menu";
import { Modal } from "../components/ui/Modal";
import { Select } from "../components/ui/Select";
import { toast } from "../components/ui/toast";
import { api, type Stack } from "../lib/api";
import { rank } from "../lib/fuzzy";
import { live } from "../lib/live";
import { link } from "../lib/router";
import { typeToSearch } from "../lib/typeahead";
import { addCard, type Card, dashboard, type Layout, layout, loadDashboard, look, newCard, newId, saveLayout } from "../state/dashboard";
import { isAdmin, isUser } from "../state/me";

/** What a card shows: its stack's or link's name, icon and address; null when its stack or port is gone. */
type View = { label: string; icon: string; name: string; description: string; url: string; stack?: Stack };

function view(c: Card): View | null {
  const stack = (name: string) => live.stacks?.find((s) => s.name === name);
  if (c.kind === "stack") {
    const s = stack(c.ref);
    return s && s.links.length ? { label: s.label, icon: s.icon, name: s.name, description: s.description, url: linkUrl(s.links[0]), stack: s } : null;
  }
  if (c.kind === "service") {
    const [name, port] = c.ref.split(":");
    const s = stack(name);
    const l = s?.links.find((x) => String(x.port) === port);
    return s && l ? { label: c.name || l.label, icon: c.icon || s.icon, name: s.name, description: c.description, url: linkUrl(l), stack: s } : null;
  }
  if (c.kind === "link") {
    const url = /^https?:\/\//.test(c.url) ? c.url : `http://${c.url}`;
    return { label: c.name || c.url, icon: c.icon, name: (c.name || c.url).toLowerCase().replace(/\s+/g, "-"), description: c.description, url };
  }
  return { label: widgetLabel(c.ref), icon: "", name: c.ref, description: "", url: widgetHref(c.ref) };
}

type Style = "apps" | "cards";
const SPAN: Record<Style, Record<string, string>> = {
  // like a phone's widgets: full width on a phone, half a row on a tablet, a quarter on a wide screen
  apps: { small: "", wide: "col-span-4 sm:col-span-3 lg:col-span-2", large: "col-span-4 row-span-2 sm:col-span-3 lg:col-span-2" },
  // the 1.x tiles: one row each; wide and large cards are taller, large ones two columns
  cards: { small: "", wide: "row-span-2", large: "row-span-3 sm:col-span-2" },
};

/** The layout with a card moved onto another (before it, or after it when moving forward) or to a group's end. */
function moved(l: Layout, id: string, target: string): Layout {
  const groups = l.groups.map((g) => ({ ...g, cards: [...g.cards] }));
  const from = groups.find((g) => g.cards.some((c) => c.id === id))!;
  const at = from.cards.findIndex((c) => c.id === id);
  const [card] = from.cards.splice(at, 1);
  if (target.startsWith("group:")) groups.find((g) => g.id === target.slice(6))!.cards.push(card);
  else {
    const to = groups.find((g) => g.cards.some((c) => c.id === target))!;
    const i = to.cards.findIndex((c) => c.id === target);
    to.cards.splice(to === from && i >= at ? i + 1 : i, 0, card);
  }
  return { ...l, groups };
}

/** Run a change to the grid and let every card glide from where it was to where it is now. */
function glide(change: () => void) {
  const before = new Map([...document.querySelectorAll<HTMLElement>("[data-card]")].map((el) => [el.dataset.card, el.getBoundingClientRect()]));
  change();
  flush(); // the DOM has the new order now
  for (const el of document.querySelectorAll<HTMLElement>("[data-card]")) {
    const was = before.get(el.dataset.card);
    if (!was) continue;
    const now = el.getBoundingClientRect();
    const dx = was.left - now.left;
    const dy = was.top - now.top;
    if (dx || dy) el.animate([{ translate: `${dx}px ${dy}px` }, { translate: "0 0" }], { duration: 200, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)" });
  }
}

export function Dashboard() {
  const [query, setQuery] = createSignal("");
  const [editing, setEditing] = createSignal(false);
  const [dragged, setDragged] = createSignal<string | null>(null);
  const [over, setOver] = createSignal<string | null>(null); // the group a card is dragged into
  // while dragging: the layout as it would be dropped now, and the card under the pointer
  const [preview, setPreview] = createSignal<Layout | null>(null);
  const [ghost, setGhost] = createSignal<{ card: Card; x: number; y: number; w: number; h: number } | null>(null);
  const shown = () => preview() ?? layout();
  const style = () => (layout().style === "cards" ? "cards" : "apps") as Style;
  const [edit, setEdit] = createSignal<Card | null>(null);
  const [adding, setAdding] = createSignal(false);
  let box: HTMLInputElement | undefined;
  typeToSearch(() => box, setQuery);
  createEffect(isAdmin, (admin) => { if (!admin) setEditing(false); }); // logged out while editing

  // in view mode a card whose stack is gone just isn't there; while editing it shows, so it can be removed
  const groups = () =>
    shown()
      .groups.map((g) => ({ ...g, cards: g.cards.filter((c) => editing() || view(c)) }))
      .filter((g) => editing() || g.cards.length);
  const apps = () => layout().groups.flatMap((g) => g.cards).filter((c) => c.kind !== "widget" && view(c));
  const found = () => rank(query(), apps(), (c) => { const v = view(c)!; return `${v.label} ${v.name} ${v.description}`; });

  // one pointer handler for mouse and touch: a long press starts editing, a drag moves (live), a tap edits
  const press = (c: Card) => (e: PointerEvent) => {
    if (e.button !== 0) return;
    const start = { x: e.clientX, y: e.clientY };
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    let dragging = false;
    let last: string | null = null;
    const wasEditing = editing(); // a long press only starts editing; letting go then doesn't open the editor too
    const hold = !wasEditing && isAdmin() ? setTimeout(() => { setEditing(true); navigator.vibrate?.(10); }, 550) : undefined;
    const target = (x: number, y: number) => {
      const hit = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-card],[data-group]");
      return hit?.dataset.card ?? (hit?.dataset.group ? `group:${hit.dataset.group}` : null);
    };
    const onMove = (m: PointerEvent) => {
      if (!dragging && Math.hypot(m.clientX - start.x, m.clientY - start.y) < 8) return;
      clearTimeout(hold);
      if (!editing()) return;
      if (!dragging) {
        dragging = true;
        setDragged(c.id);
        setPreview(layout());
      }
      setGhost({ card: c, x: rect.left + m.clientX - start.x, y: rect.top + m.clientY - start.y, w: rect.width, h: rect.height });
      const t = target(m.clientX, m.clientY);
      setOver(t?.startsWith("group:") ? t.slice(6) : null);
      if (t === c.id || !t) return void (last = null); // over its own gap: wait for the next card
      // over a group's empty space: to its end, unless the card is already in it
      if (t.startsWith("group:") && preview()!.groups.find((g) => g.id === t.slice(6))!.cards.some((x) => x.id === c.id)) return;
      if (t === last) return;
      last = t;
      glide(() => setPreview(moved(preview()!, c.id, t)));
    };
    const onUp = () => {
      clearTimeout(hold);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      if (dragging) {
        const next = preview()!;
        if (JSON.stringify(next) !== JSON.stringify(layout())) saveLayout(next);
      } else if (wasEditing) setEdit(c);
      setPreview(null);
      setGhost(null);
      setDragged(null);
      setOver(null);
    };
    // on the window: the pointer leaves the card while dragging it
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  };

  const addGroup = async () => {
    const name = await prompt({ title: "New group", label: "Name", action: "Add group" });
    if (name === null) return;
    const l = layout();
    saveLayout({ ...l, groups: [...l.groups, { id: newId(), name: name.trim(), cards: [] }] });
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
                class="w-28"
                options={[{ value: "apps", label: "Apps" }, { value: "cards", label: "Cards" }]}
                value={style()}
                onChange={(v) => saveLayout({ ...layout(), style: v })}
              />
              <Button onClick={() => setAdding(true)}>
                <Icon name="plus" class="size-3.5" /> Add
              </Button>
              <Button onClick={addGroup}>
                <Icon name="layers" class="size-3.5" /> Group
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
        aria-label="Find an app"
        value={query()}
        onInput={(e) => setQuery(e.currentTarget.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && found()[0]) window.open(view(found()[0])!.url, "_blank", "noopener");
        }}
      />
      <Show when={query()}>
        <div class="page-in fixed top-5 left-1/2 z-40 flex -translate-x-1/2 items-center gap-2 rounded-full border border-line bg-panel px-4 py-2 text-sm shadow-card">
          <Icon name="search" class="size-4 text-muted" />
          <span class="font-semibold">{query()}</span>
          <span class="text-xs text-muted">Enter opens · Esc clears</span>
        </div>
      </Show>

      <Show when={live.stacks && dashboard()} fallback={<Grid style={style()}><For each={Array(8)}>{() => <div class="flex flex-col items-center gap-2"><div class="size-14 rounded-2xl bg-line pulse" /><div class="h-2.5 w-12 rounded bg-line pulse" /></div>}</For></Grid>}>
        <Show
          when={!query()}
          fallback={
            <Grid style={style()}>
              <For each={found()} fallback={<p class="col-span-full text-sm text-muted">Nothing called “{query()}”.</p>}>
                {(c, i) => <CardView card={c} style={style()} first={i() === 0} />}
              </For>
            </Grid>
          }
        >
          <For each={groups()}>
            {(g, gi) => (
              <section
                data-group={g.id}
                class={`rounded-2xl transition-colors ${editing() ? `border border-dashed p-3 ${over() === g.id ? "border-primary bg-primary-soft" : "border-line"}` : ""}`}
              >
                <Show when={g.name || editing()}>
                  <div class="mb-3 flex items-center gap-2">
                    <h2 class="text-xs font-bold tracking-wide text-muted uppercase">{g.name || (editing() ? "Untitled group" : "")}</h2>
                    <Show when={editing()}>
                      <Menu
                        label={`Group ${g.name || "untitled"}`}
                        items={[
                          {
                            label: "Rename", icon: "pencil",
                            onSelect: async () => {
                              const name = await prompt({ title: "Rename group", label: "Name", value: g.name, action: "Rename" });
                              if (name !== null) { const l = layout(); l.groups[gi()].name = name.trim(); saveLayout(l); }
                            },
                          },
                          { label: "Move up", icon: "chevron", disabled: gi() === 0, onSelect: () => { const l = layout(); l.groups.splice(gi() - 1, 0, l.groups.splice(gi(), 1)[0]); saveLayout(l); } },
                          {
                            label: "Delete", icon: "trash", danger: true, disabled: layout().groups.length === 1,
                            onSelect: async () => {
                              const into = gi() === 0 ? 1 : gi() - 1;
                              const l = layout();
                              const body = g.cards.length ? `Its ${g.cards.length} cards move to “${l.groups[into].name || "the untitled group"}”.` : "It's empty.";
                              if (!(await confirm({ title: `Delete ${g.name || "this group"}?`, body, action: "Delete", danger: true }))) return;
                              l.groups[into].cards.push(...l.groups[gi()].cards);
                              l.groups.splice(gi(), 1);
                              saveLayout(l);
                            },
                          },
                        ]}
                      />
                    </Show>
                  </div>
                </Show>
                <Grid style={style()}>
                  <For each={g.cards}>
                    {(c) => <CardView card={c} style={style()} editing={editing()} dragging={dragged() === c.id} onPointerDown={press(c)} />}
                  </For>
                </Grid>
                <Show when={editing() && !g.cards.length}>
                  <p class="py-6 text-center text-xs text-muted">Drag cards here, or Add.</p>
                </Show>
              </section>
            )}
          </For>
          <Show when={editing()}>
            <p class="text-center text-xs text-muted">Tap a card to edit it, drag it to move it.</p>
          </Show>
        </Show>
      </Show>
      {/* the dragged card, under the pointer; its place in the grid stays as a faint gap */}
      <Show when={ghost()}>
        {(g) => (
          <div
            class="pointer-events-none fixed z-50 scale-105 drop-shadow-xl"
            style={{ left: `${g().x}px`, top: `${g().y}px`, width: `${g().w}px`, height: `${g().h}px` }}
          >
            <CardView card={g().card} style={style()} editing ghost />
          </div>
        )}
      </Show>
      <CardEditor card={edit()} onClose={() => setEdit(null)} />
      <AddCards open={adding()} onClose={() => setAdding(false)} />
    </div>
  );
}

/** Apps: the home-screen grid, 4 columns on a phone up to 8 on a wide screen. Cards: 1 to 3 columns of tiles. */
function Grid(props: { style: Style; children: JSX.Element }) {
  return (
    <div
      class={`grid grid-flow-row-dense ${
        props.style === "apps" ? "auto-rows-[108px] grid-cols-4 gap-x-3 gap-y-4 sm:grid-cols-6 lg:grid-cols-8" : "auto-rows-[minmax(76px,auto)] grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3"
      }`}
    >
      {props.children}
    </div>
  );
}

function CardView(props: { card: Card; style: Style; first?: boolean; editing?: boolean; dragging?: boolean; ghost?: boolean; onPointerDown?: (e: PointerEvent) => void }) {
  const c = () => props.card;
  const v = () => view(c());
  const size = () => c().size as Size;
  const widget = () => c().kind === "widget";
  const updates = () => (isUser() && c().kind === "stack" ? v()?.stack?.updates ?? 0 : 0);
  const tone = () => (v()?.stack ? stackTone(v()!.stack!) : "ok");
  // a long press or drag mustn't also open the link
  const guard = (e: MouseEvent) => props.editing && e.preventDefault();
  const frame = () =>
    `relative no-callout ${props.ghost ? "h-full" : SPAN[props.style][size()]} ${props.editing && !props.dragging && !props.ghost ? "wiggle touch-none cursor-grab" : ""} ${
      props.dragging ? "opacity-25" : ""
    }`;
  return (
    <div data-card={props.ghost ? undefined : c().id} class={frame()} onPointerDown={props.onPointerDown} onDragStart={(e) => e.preventDefault()} onContextMenu={(e) => props.editing && e.preventDefault()}>
      <Show
        when={v()}
        fallback={
          <div class="card flex h-full flex-col items-center justify-center gap-1 p-2 text-center text-xs text-muted opacity-60">
            <Icon name="alert" class="size-4" /> {c().ref} is gone
          </div>
        }
      >
        {(view) => (
          <Show
            when={!widget() && size() === "small" && props.style === "apps"}
            fallback={
              <a
                href={view().url}
                target={widget() ? undefined : "_blank"}
                rel="noopener"
                draggable={false}
                onClick={(e) => {
                  if (props.editing) return e.preventDefault();
                  if (widget()) link(e);
                }}
                class={`card flex h-full flex-col overflow-hidden p-3.5 ${props.editing ? "" : "tile"} ${props.first ? "is-first" : ""}`}
              >
                <Show when={widget()} fallback={<WideApp view={view()} size={props.style === "cards" && size() === "small" ? "tile" : size()} tone={tone()} updates={updates()} />}>
                  <Widget widget={c().ref} size={size()} />
                </Show>
              </a>
            }
          >
            <a
              href={view().url}
              target="_blank"
              rel="noopener"
              draggable={false}
              onClick={guard}
              class={`group flex h-full flex-col items-center gap-1.5 rounded-2xl pt-1 outline-offset-4 ${props.first ? "is-first bg-primary-soft" : ""}`}
              title={view().description || view().label}
            >
              <span class="relative transition-transform duration-150 group-hover:-translate-y-0.5 group-active:scale-95">
                <span class="card flex size-16 items-center justify-center rounded-[18px] p-2">
                  <StackIcon icon={view().icon} name={view().name} label={view().label} size="size-11" />
                </span>
                <Show when={updates()}>
                  <span class="absolute -top-1.5 -right-1.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-primary px-1 text-[11px] font-bold text-on-primary tabular-nums">
                    {updates()}
                  </span>
                </Show>
                <Show when={view().stack && tone() !== "ok" && !updates()}>
                  <span class={`absolute -top-0.5 -right-0.5 size-3 rounded-full border-2 border-bg ${DOT[tone()]}`} title={`${view().stack!.running}/${view().stack!.services.length} running`} />
                </Show>
              </span>
              <span class="w-full truncate px-0.5 text-center text-xs font-semibold">{view().label}</span>
            </a>
          </Show>
        )}
      </Show>
    </div>
  );
}

function WideApp(props: { view: View; size: Size | "tile"; tone: string; updates: number }) {
  const s = () => props.view.stack;
  return (
    <Show when={props.size !== "tile"} fallback={<TileApp view={props.view} tone={props.tone} />}>
    <div class="flex h-full flex-col gap-2">
      <div class="flex items-center gap-3">
        <StackIcon icon={props.view.icon} name={props.view.name} label={props.view.label} size={props.size === "large" ? "size-14" : "size-10"} />
        <div class="min-w-0 flex-1">
          <div class="truncate font-bold">{props.view.label}</div>
          <Show when={s()} fallback={<div class="truncate text-xs text-muted">{props.view.description}</div>}>
            <div class="flex items-center gap-1.5 truncate text-xs whitespace-nowrap text-muted">
              <span class={`size-2 shrink-0 rounded-full ${DOT[props.tone as keyof typeof DOT]}`} />
              {s()!.running}/{s()!.services.length} running
              <Show when={props.updates}>
                <span class="font-semibold text-primary">· {props.updates} ↑</span>
              </Show>
            </div>
          </Show>
        </div>
        <Icon name="arrow" class="tile-arrow size-4 shrink-0 text-primary" />
      </div>
      <Show when={props.size === "large" && props.view.description && s()}>
        <p class="line-clamp-3 text-sm text-muted">{props.view.description}</p>
      </Show>
      <Show when={(s()?.links.length ?? 0) > 1}>
        <div class="mt-auto flex flex-wrap gap-1.5 overflow-hidden text-xs">
          <For each={s()!.links}>
            {(l) => (
              <a
                href={linkUrl(l)}
                target="_blank"
                rel="noopener"
                class="relative z-10 rounded-md bg-hover px-1.5 py-0.5 text-muted transition-colors hover:bg-primary-soft hover:text-primary"
                onClick={(e) => e.stopPropagation()}
              >
                {l.label}
              </a>
            )}
          </For>
        </div>
      </Show>
    </div>
    </Show>
  );
}

/** The 1.x tile: icon, name, description (or a chip per web UI), status dot and an arrow on hover. */
function TileApp(props: { view: View; tone: string }) {
  const s = () => props.view.stack;
  return (
    <div class="flex h-full items-center gap-3">
      <StackIcon icon={props.view.icon} name={props.view.name} label={props.view.label} size="size-10" />
      <div class="min-w-0 flex-1">
        <span class="block truncate font-bold">{props.view.label}</span>
        <div class="flex flex-wrap items-center gap-1.5 overflow-hidden text-xs text-muted">
          <Show when={(s()?.links.length ?? 0) > 1} fallback={<span class="truncate">{props.view.description}</span>}>
            <For each={s()!.links}>
              {(l) => (
                <a
                  href={linkUrl(l)}
                  target="_blank"
                  rel="noopener"
                  class="relative z-10 rounded-md bg-hover px-1.5 py-0.5 transition-colors hover:bg-primary-soft hover:text-primary"
                  onClick={(e) => e.stopPropagation()}
                >
                  {l.label}
                </a>
              )}
            </For>
          </Show>
        </div>
      </div>
      <Show when={s()}>
        <span class={`size-2 shrink-0 rounded-full ${DOT[props.tone as keyof typeof DOT]}`} title={`${s()!.running}/${s()!.services.length} running`} />
      </Show>
      <Icon name="arrow" class="tile-arrow size-4 shrink-0 text-primary" />
    </div>
  );
}

const SIZE_OPTIONS = [{ value: "small", label: "Small" }, { value: "wide", label: "Wide" }, { value: "large", label: "Large" }];

/** A card's settings. A stack's name, icon and description are the stack's own (the Stacks page shows them too). */
function CardEditor(props: { card: Card | null; onClose: () => void }) {
  const [label, setLabel] = createSignal("");
  const [icon, setIcon] = createSignal("");
  const [description, setDescription] = createSignal("");
  const [url, setUrl] = createSignal("");
  const [size, setSize] = createSignal("small");
  const [group, setGroup] = createSignal("");
  const [stack, setStack] = createSignal("");
  const groupOf = (c: Card) => layout().groups.find((g) => g.cards.some((x) => x.id === c.id))?.id ?? "";
  createEffect(
    () => props.card,
    (c) => {
      if (!c) return;
      const s = c.kind === "stack" ? live.stacks?.find((x) => x.name === c.ref) : undefined;
      setLabel(s ? (s.label === s.name ? "" : s.label) : c.name);
      setIcon(s ? s.icon : c.icon);
      setDescription(s ? s.description : c.description);
      setUrl(c.url);
      setSize(c.size);
      setGroup(groupOf(c));
      setStack(c.ref.startsWith("stack:") ? c.ref.slice(6) : "");
    },
  );
  const kind = () => props.card?.kind ?? "";
  const update = (l: Layout, changed: Card) => {
    for (const g of l.groups) g.cards = g.cards.filter((x) => x.id !== changed.id);
    l.groups.find((g) => g.id === group())!.cards.push(changed);
  };
  const save = async () => {
    const c = props.card!;
    try {
      if (c.kind === "stack") await api.saveStack(c.ref, { label: label(), icon: icon(), description: description() });
      const changed: Card = {
        ...c, size: size(),
        ...(c.kind === "service" || c.kind === "link" ? { name: label(), icon: icon(), description: description(), url: url() } : {}),
        ...(c.ref.startsWith("stack:") ? { ref: `stack:${stack()}` } : {}),
      };
      const l = layout();
      if (group() === groupOf(c)) l.groups = l.groups.map((g) => ({ ...g, cards: g.cards.map((x) => (x.id === c.id ? changed : x)) }));
      else update(l, changed);
      await saveLayout(l);
      if (c.kind === "link") await loadDashboard(); // the server resolves its icon
      props.onClose();
    } catch (e) {
      toast((e as Error).message, "error");
    }
  };
  const remove = async () => {
    const c = props.card!;
    const l = layout();
    for (const g of l.groups) g.cards = g.cards.filter((x) => x.id !== c.id);
    await saveLayout({ ...l, removed: c.kind === "stack" ? [...l.removed, c.ref] : l.removed });
    props.onClose();
  };
  return (
    <Modal open={!!props.card} onOpenChange={(o) => !o && props.onClose()} title={props.card ? `Edit ${view(props.card)?.label ?? "card"}` : "Edit card"}>
      <form class="flex flex-col gap-3 overflow-y-auto px-5 pb-5" onSubmit={(e) => { e.preventDefault(); save(); }}>
        <Show when={kind() !== "widget"}>
          <Field label="Name" placeholder={props.card ? view(props.card)?.label : ""} value={label()} onInput={(e) => setLabel(e.currentTarget.value)} />
          <Field label="Icon" hint="A dashboard-icons name, lucide:<name>, or an image URL. Empty: guessed from the name." value={icon()} onInput={(e) => setIcon(e.currentTarget.value)} />
          <Field label="Description" value={description()} onInput={(e) => setDescription(e.currentTarget.value)} />
        </Show>
        <Show when={kind() === "link"}>
          <Field label="URL" value={url()} onInput={(e) => setUrl(e.currentTarget.value)} />
        </Show>
        <Show when={props.card?.ref.startsWith("stack:")}>
          <Select label="Stack" options={(live.stacks ?? []).map((s) => ({ value: s.name, label: s.label }))} value={stack()} onChange={setStack} />
        </Show>
        <div class="grid grid-cols-2 gap-3">
          <Select label="Size" options={SIZE_OPTIONS} value={size()} onChange={setSize} />
          <Select label="Group" options={layout().groups.map((g) => ({ value: g.id, label: g.name || "Untitled group" }))} value={group()} onChange={setGroup} />
        </div>
        <Show when={kind() === "stack"}>
          <p class="text-xs text-muted">Name, icon and description belong to the stack: they show on the Stacks page too.</p>
        </Show>
        <div class="mt-2 flex items-center justify-between gap-2">
          <Button variant="danger" onClick={remove}>
            <Icon name="trash" class="size-3.5" /> Remove
          </Button>
          <div class="flex gap-2">
            <Button onClick={props.onClose}>Cancel</Button>
            <Button type="submit" variant="primary">Save</Button>
          </div>
        </div>
      </form>
    </Modal>
  );
}

const TABS = [["apps", "Apps"], ["services", "Services"], ["link", "Link"], ["widgets", "Widgets"]] as const;

/** Everything that can go on the dashboard, in one place. */
function AddCards(props: { open: boolean; onClose: () => void }) {
  const [tab, setTab] = createSignal<(typeof TABS)[number][0]>("apps");
  const [filter, setFilter] = createSignal("");
  const [group, setGroup] = createSignal("");
  const [name, setName] = createSignal("");
  const [url, setUrl] = createSignal("");
  const [icon, setIcon] = createSignal("");
  const [stack, setStack] = createSignal("");
  createEffect(
    () => props.open,
    (open) => {
      if (!open) return;
      const gs = layout().groups;
      setGroup(gs[gs.length - 1].id);
      setFilter("");
    },
  );
  const shown = () => new Set(layout().groups.flatMap((g) => g.cards.filter((c) => c.kind === "stack").map((c) => c.ref)));
  const stacks = () => (live.stacks ?? []).filter((s) => s.links.length);
  const apps = () => rank(filter(), stacks().filter((s) => !shown().has(s.name)), (s) => `${s.label} ${s.name}`);
  const services = () => rank(filter(), stacks().flatMap((s) => s.links.map((l) => ({ s, l }))), ({ s, l }) => `${l.label} ${s.label}`);
  const add = async (c: Card, what: string) => {
    await addCard(c, group());
    toast(`${what} added`, "ok");
  };
  const row = (left: JSX.Element, onAdd: () => void) => (
    <li class="flex items-center gap-3 py-2">
      {left}
      <Button size="sm" class="ml-auto shrink-0" onClick={onAdd}>
        <Icon name="plus" class="size-3.5" /> Add
      </Button>
    </li>
  );
  return (
    <Modal open={props.open} onOpenChange={(o) => !o && props.onClose()} title="Add to the dashboard">
      <div class="flex min-h-0 flex-col gap-3 px-5 pb-5">
        <div class="flex gap-1 rounded-lg bg-hover p-1" role="tablist">
          <For each={TABS}>
            {([key, label]) => (
              <button
                type="button"
                role="tab"
                aria-selected={tab() === key ? "true" : "false"}
                class={`flex-1 cursor-pointer rounded-md px-2 py-1.5 text-sm transition-colors ${tab() === key ? "bg-panel font-semibold shadow-card" : "text-muted hover:text-fg"}`}
                onClick={() => { setTab(key); }}
              >
                {label}
              </button>
            )}
          </For>
        </div>
        <div class="grid grid-cols-2 gap-3">
          <Show when={tab() === "apps" || tab() === "services"} fallback={<div />}>
            <Field label="Find" value={filter()} onInput={(e) => setFilter(e.currentTarget.value)} />
          </Show>
          <Select label="Into group" options={layout().groups.map((g) => ({ value: g.id, label: g.name || "Untitled group" }))} value={group()} onChange={setGroup} />
        </div>
        <div class="max-h-[50vh] overflow-y-auto">
          <Show when={tab() === "apps"}>
            <ul class="divide-y divide-line">
              <For each={apps()} fallback={<li class="py-6 text-center text-sm text-muted">Every stack with a web UI is on the dashboard. Its single web UIs are under Services.</li>}>
                {(s) =>
                  row(
                    <>
                      <StackIcon icon={s.icon} name={s.name} label={s.label} size="size-8" />
                      <span class="truncate font-semibold">{s.label}</span>
                    </>,
                    () => add(newCard("stack", s.name), s.label),
                  )
                }
              </For>
            </ul>
          </Show>
          <Show when={tab() === "services"}>
            <ul class="divide-y divide-line">
              <For each={services()} fallback={<li class="py-6 text-center text-sm text-muted">No web UIs found.</li>}>
                {({ s, l }) =>
                  row(
                    <>
                      <StackIcon icon={s.icon} name={s.name} label={s.label} size="size-8" />
                      <span class="min-w-0">
                        <span class="block truncate font-semibold">{l.label}</span>
                        <span class="block truncate text-xs text-muted">{s.label} · :{l.port}</span>
                      </span>
                    </>,
                    () => add(newCard("service", `${s.name}:${l.port}`), l.label),
                  )
                }
              </For>
            </ul>
          </Show>
          <Show when={tab() === "link"}>
            <form
              class="flex flex-col gap-3"
              onSubmit={async (e) => {
                e.preventDefault();
                if (!url().trim()) return toast("A link needs a URL", "error");
                await add(newCard("link", "", "small", { name: name().trim(), url: url().trim(), icon: icon().trim() }), name() || url());
                await loadDashboard();
                setName("");
                setUrl("");
                setIcon("");
              }}
            >
              <Field label="Name" placeholder="Router" value={name()} onInput={(e) => setName(e.currentTarget.value)} />
              <Field label="URL" placeholder="http://192.168.178.1" value={url()} onInput={(e) => setUrl(e.currentTarget.value)} />
              <Field label="Icon" hint="A dashboard-icons name, lucide:<name>, or an image URL. Empty: guessed from the name." value={icon()} onInput={(e) => setIcon(e.currentTarget.value)} />
              <div class="flex justify-end">
                <Button type="submit" variant="primary"><Icon name="plus" class="size-3.5" /> Add link</Button>
              </div>
            </form>
          </Show>
          <Show when={tab() === "widgets"}>
            <ul class="divide-y divide-line">
              <For each={WIDGETS}>
                {(w) =>
                  row(
                    <span class="min-w-0">
                      <span class="block font-semibold">{w.label}</span>
                      <span class="block text-xs text-muted">{w.hint}</span>
                      <Show when={w.ref === "stack"}>
                        <Select
                          class="mt-2 w-48"
                          options={stacks().map((s) => ({ value: s.name, label: s.label }))}
                          value={stack() || stacks()[0]?.name || ""}
                          onChange={setStack}
                        />
                      </Show>
                    </span>,
                    () => add(newCard("widget", w.ref === "stack" ? `stack:${stack() || stacks()[0]?.name}` : w.ref, w.size), w.label),
                  )
                }
              </For>
            </ul>
          </Show>
        </div>
      </div>
    </Modal>
  );
}

