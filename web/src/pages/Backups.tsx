// The three kinds of backup: app backups (backup.sh), the offsite copy, and Time Machine.
import { For, Show } from "solid-js";
import { Button } from "../components/ui/Button";
import { Icon } from "../components/ui/Icon";
import { toast } from "../components/ui/toast";
import { api } from "../lib/api";
import { ago, bytes } from "../lib/format";
import { load } from "../lib/load";
import { link } from "../lib/router";
import { isAdmin } from "../state/me";

type Destination = { name: string; mounted: boolean; lastBackup: number | null; bytesUsed?: number; bytesAvailable?: number };

/** Run the automation whose action is `type` (e.g. the built-in "Back up apps"). */
async function runAction(type: string) {
  const a = (await api.automations()).find((x) => x.action.type === type);
  if (!a) return toast("No automation does this; make one on the Automations page.", "error");
  await api.runAutomation(a.id!).then(() => toast(`${a.name} started`, "ok")).catch((e) => toast(e.message, "error"));
}

export function BackupsPage() {
  const b = load(api.backups);
  const tm = () => b()?.timemachine as { destinations: Destination[]; schedule: string; running: boolean; percent: number | null } | undefined;
  const old = (at: number | null) => !at || Date.now() / 1000 - at > (b()?.max_age_hours ?? 36) * 3600;
  return (
    <div class="flex flex-col gap-5">
      <div>
        <h1 class="text-2xl font-extrabold tracking-tight">Backups</h1>
        <p class="text-sm text-muted">
          When they run is set on the <a href="/automations" onClick={link} class="text-primary">Automations</a> page.
        </p>
      </div>
      <Show when={b()} fallback={<div class="card h-40 pulse" />}>
        <section class="card p-5">
          <div class="mb-3 flex items-center justify-between">
            <div>
              <h2 class="font-bold">App backups</h2>
              <p class="text-sm text-muted">apps/&lt;stack&gt;/backup.sh into ~/srv/backups, kept {b()!.keep_days} days.</p>
            </div>
            <Button class={isAdmin() ? "" : "hidden"} onClick={() => runAction("backup")}><Icon name="play" class="size-3" /> Run now</Button>
          </div>
          <Show when={b()!.stacks.length} fallback={<p class="text-sm text-muted">No stack has a backup.sh yet.</p>}>
            <div class="divide-y divide-line">
              <For each={b()!.stacks}>
                {(s) => (
                  <div class="flex items-center justify-between py-2 text-sm">
                    <span class="font-semibold">{s.stack}</span>
                    <span class={old(s.at ?? null) ? "text-danger" : "text-muted"}>
                      {s.at ? ago(s.at) : "never"} · {s.files} files · {bytes(s.bytes)}
                    </span>
                  </div>
                )}
              </For>
            </div>
          </Show>
        </section>
        <section class="card flex items-center justify-between gap-4 p-5">
          <div>
            <h2 class="font-bold">Offsite copy</h2>
            <p class="text-sm text-muted">
              {b()!.offsite_remote ? `${b()!.offsite_remote} · ${b()!.offsite_at ? `synced ${ago(b()!.offsite_at!)}` : "never synced"}` : "Off: set a remote in Settings → Backups."}
            </p>
          </div>
          <Show when={b()!.offsite_remote && isAdmin()}>
            <Button onClick={() => runAction("offsite")}><Icon name="play" class="size-3" /> Run now</Button>
          </Show>
        </section>
        <section class="card p-5">
          <div class="mb-3 flex items-center justify-between">
            <div>
              <h2 class="font-bold">Time Machine</h2>
              <p class="text-sm text-muted">
                {tm()?.destinations.length ? `The whole Mac, ${tm()!.schedule}${tm()!.running ? ` · backing up${tm()!.percent != null ? ` ${tm()!.percent}%` : ""}` : ""}` : "No disk set: homie host timemachine"}
              </p>
            </div>
            <Show when={tm()?.destinations.length && !tm()?.running && isAdmin()}>
              <Button onClick={() => runAction("timemachine")}><Icon name="play" class="size-3" /> Back up now</Button>
            </Show>
          </div>
          <For each={tm()?.destinations ?? []}>
            {(d) => (
              <div class="flex items-center justify-between py-1 text-sm">
                <span class="font-semibold">{d.name}</span>
                <span class={!d.mounted ? "text-danger" : "text-muted"}>
                  {d.mounted ? "connected" : "not connected"} · {d.lastBackup ? `last ${ago(d.lastBackup)}` : "no backup yet"}
                </span>
              </div>
            )}
          </For>
        </section>
      </Show>
    </div>
  );
}
