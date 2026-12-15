// The front page: a tile per stack (its web UIs as links), then the host at a glance.
import { For, Show } from "solid-js";
import { HostStrip } from "../components/HostStrip";
import { StackIcon } from "../components/stacks/StackIcon";
import { DOT, linkUrl, stackTone } from "../components/stacks/status";
import { live } from "../lib/live";

export function Dashboard() {
  const tiles = () => (live.stacks ?? []).filter((s) => s.dashboard);
  return (
    <div class="flex flex-col gap-8">
      <Show when={live.stacks} fallback={<div class="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3"><For each={Array(6)}>{() => <div class="card h-[76px] pulse" />}</For></div>}>
        <div class="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <For each={tiles()}>
            {(s) => (
              <div class="card group relative flex items-center gap-3 p-3.5 transition-colors hover:border-muted">
                <StackIcon icon={s.icon} name={s.name} label={s.label} />
                <div class="min-w-0 flex-1">
                  <a href={linkUrl(s.links[0])} target="_blank" rel="noopener" class="font-bold after:absolute after:inset-0 after:content-['']">
                    {s.label}
                  </a>
                  <div class="flex flex-wrap items-center gap-1.5 text-xs text-muted">
                    <Show when={s.links.length > 1} fallback={<span class="truncate">{s.description}</span>}>
                      <For each={s.links}>
                        {(l) => (
                          <a href={linkUrl(l)} target="_blank" rel="noopener" class="relative z-10 rounded-md bg-hover px-1.5 py-0.5 hover:bg-primary-soft hover:text-primary">
                            {l.label}
                          </a>
                        )}
                      </For>
                    </Show>
                  </div>
                </div>
                <span class={`size-2 shrink-0 rounded-full ${DOT[stackTone(s)]}`} title={`${s.running}/${s.services.length} running`} />
              </div>
            )}
          </For>
        </div>
      </Show>
      <HostStrip />
    </div>
  );
}
