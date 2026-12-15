// The front page: a tile per stack (its web UIs as links) and per extra link, in groups; then the host at a glance.
// Start typing anywhere to find a tile (⌘F works too); Enter opens the first match.
import { createSignal, For, onSettled, Show } from "solid-js";
import { HostStrip } from "../components/HostStrip";
import { StackIcon } from "../components/stacks/StackIcon";
import { DOT, linkUrl, stackTone } from "../components/stacks/status";
import { Icon } from "../components/ui/Icon";
import { inputClass } from "../components/ui/Field";
import { api, type Dashboard as DashboardData, type Stack } from "../lib/api";
import { rank } from "../lib/fuzzy";
import { live } from "../lib/live";
import { typeToSearch } from "../lib/typeahead";
import { isUser } from "../state/me";

type Tile = { key: string; label: string; icon: string; name: string; description: string; url: string; group: string; stack?: Stack };

function tiles(info: DashboardData | null): Tile[] {
  const stacks: Tile[] = (live.stacks ?? [])
    .filter((s) => s.dashboard)
    .map((s) => ({ key: s.name, label: s.label, icon: s.icon, name: s.name, description: s.description, url: linkUrl(s.links[0]), group: s.group, stack: s }));
  const links: Tile[] = (info?.links ?? []).map((l) => ({
    key: `link:${l.name}`, label: l.name, icon: l.icon ?? "", name: l.name.toLowerCase().replace(/\s+/g, "-"), description: l.description ?? "",
    url: /^https?:\/\//.test(l.url) ? l.url : `http://${l.url}`, group: l.group ?? "",
  }));
  return [...stacks, ...links];
}

/** Groups in order of first appearance, the unnamed one first. */
function groups(list: Tile[]): [string, Tile[]][] {
  const out = new Map<string, Tile[]>([["", []]]);
  for (const t of list) out.set(t.group, [...(out.get(t.group) ?? []), t]);
  return [...out].filter(([, ts]) => ts.length);
}

export function Dashboard() {
  const [info, setInfo] = createSignal<DashboardData | null>(null);
  const [query, setQuery] = createSignal("");
  let box: HTMLInputElement | undefined;
  typeToSearch(() => box, setQuery);
  onSettled(() => {
    api.dashboard().then(setInfo);
  });

  const look = () => (info()?.appearance ?? {}) as { title?: string; subtitle?: string; logo?: string };
  const found = () => rank(query(), tiles(info()), (t) => `${t.label} ${t.name} ${t.description} ${t.stack?.links.map((l) => l.label).join(" ") ?? ""}`);

  return (
    <div class="flex flex-col gap-7">
      <header class="flex flex-wrap items-center justify-between gap-4">
        <div class="flex items-center gap-3">
          {look().logo && <img src={look().logo} alt="" class="size-11 rounded-xl object-contain" />}
          <div>
            <h1 class="text-2xl font-extrabold tracking-tight">{look().title || info()?.name || "Dashboard"}</h1>
            {look().subtitle && <p class="text-sm text-muted">{look().subtitle}</p>}
          </div>
        </div>
        <label class="relative w-full sm:w-72">
          <Icon name="search" class="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted" />
          <input
            ref={box}
            class={`${inputClass} pl-9`}
            placeholder="Type to find… (Enter opens)"
            value={query()}
            onInput={(e) => setQuery(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && found()[0]) window.open(found()[0].url, "_blank", "noopener");
            }}
          />
        </label>
      </header>
      <Show when={live.stacks} fallback={<div class="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3"><For each={Array(6)}>{() => <div class="card h-[76px] pulse" />}</For></div>}>
        <Show
          when={!query()}
          fallback={
            <div class="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <For each={found()} fallback={<p class="text-sm text-muted">Nothing called “{query()}”.</p>}>
                {(t, i) => <TileView tile={t} first={i() === 0} />}
              </For>
            </div>
          }
        >
          <For each={groups(tiles(info()))}>
            {([group, list]) => (
              <section>
                {group && <h2 class="mb-2 text-xs font-bold tracking-wide text-muted uppercase">{group}</h2>}
                <div class="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  <For each={list}>{(t) => <TileView tile={t} />}</For>
                </div>
              </section>
            )}
          </For>
        </Show>
      </Show>
      <Show when={isUser()}>
        <HostStrip />
      </Show>
    </div>
  );
}

function TileView(props: { tile: Tile; first?: boolean }) {
  const t = props.tile;
  return (
    <div class={`card tile group relative flex items-center gap-3 p-3.5 ${props.first ? "is-first" : ""}`}>
      <StackIcon icon={t.icon} name={t.name} label={t.label} />
      <div class="min-w-0 flex-1">
        <a href={t.url} target="_blank" rel="noopener" class="font-bold after:absolute after:inset-0 after:rounded-[14px] after:content-['']">
          {t.label}
        </a>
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
      </div>
      <Show when={t.stack}>
        {(s) => <span class={`size-2 shrink-0 rounded-full ${DOT[stackTone(s())]}`} title={`${s().running}/${s().services.length} running`} />}
      </Show>
      <Icon name="arrow" class="tile-arrow size-4 shrink-0 text-primary" />
    </div>
  );
}
