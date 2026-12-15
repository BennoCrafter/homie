// The front page: a tile per stack (its web UIs as links) and per extra link, in groups; then the host at a glance.
import { For, onSettled, Show } from "solid-js";
import { HostStrip } from "../components/HostStrip";
import { StackIcon } from "../components/stacks/StackIcon";
import { DOT, linkUrl, stackTone } from "../components/stacks/status";
import type { DashboardLink, Stack } from "../lib/api";
import { live } from "../lib/live";
import { loadSettings, settings } from "../state/settings";

type Tile = { key: string; label: string; icon: string; name: string; description: string; url: string; group: string; stack?: Stack };

function tiles(): Tile[] {
  const stacks: Tile[] = (live.stacks ?? [])
    .filter((s) => s.dashboard)
    .map((s) => ({ key: s.name, label: s.label, icon: s.icon, name: s.name, description: s.description, url: linkUrl(s.links[0]), group: s.group, stack: s }));
  const links: Tile[] = (settings()?.links ?? []).map((l: DashboardLink, i) => ({
    key: `link-${i}`, label: l.name, icon: l.icon ?? "", name: l.name.toLowerCase().replace(/\s+/g, "-"), description: l.description ?? "",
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
  onSettled(() => {
    loadSettings();
  });
  const look = () => (settings()?.appearance ?? {}) as { title?: string; subtitle?: string; logo?: string };
  return (
    <div class="flex flex-col gap-8">
      <Show when={look().title || look().logo}>
        <header class="flex items-center gap-3">
          {look().logo && <img src={look().logo} alt="" class="size-10 rounded-xl object-contain" />}
          <div>
            <h1 class="text-2xl font-extrabold tracking-tight">{look().title}</h1>
            {look().subtitle && <p class="text-sm text-muted">{look().subtitle}</p>}
          </div>
        </header>
      </Show>
      <Show when={live.stacks} fallback={<div class="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3"><For each={Array(6)}>{() => <div class="card h-[76px] pulse" />}</For></div>}>
        <For each={groups(tiles())}>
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
      <HostStrip />
    </div>
  );
}

function TileView(props: { tile: Tile }) {
  const t = props.tile;
  return (
    <div class="card group relative flex items-center gap-3 p-3.5 transition-colors hover:border-muted">
      <StackIcon icon={t.icon} name={t.name} label={t.label} />
      <div class="min-w-0 flex-1">
        <a href={t.url} target="_blank" rel="noopener" class="font-bold after:absolute after:inset-0 after:content-['']">
          {t.label}
        </a>
        <div class="flex flex-wrap items-center gap-1.5 text-xs text-muted">
          <Show when={(t.stack?.links.length ?? 0) > 1} fallback={<span class="truncate">{t.description}</span>}>
            <For each={t.stack!.links}>
              {(l) => (
                <a href={linkUrl(l)} target="_blank" rel="noopener" class="relative z-10 rounded-md bg-hover px-1.5 py-0.5 hover:bg-primary-soft hover:text-primary">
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
    </div>
  );
}
