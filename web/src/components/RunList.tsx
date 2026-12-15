// Runs (stack actions and automations), newest first; click one to see its output.
import { createSignal, For, Show } from "solid-js";
import { api, type Run } from "../lib/api";
import { ago } from "../lib/format";
import { live } from "../lib/live";
import { Modal } from "./ui/Modal";

type RunRow = Omit<Run, "output">;

const STATE: Record<string, string> = { ok: "text-ok", failed: "text-danger", running: "text-primary", stopped: "text-warn" };

export function RunList(props: { filter: (r: RunRow) => boolean; limit?: number }) {
  const [open, setOpen] = createSignal<Run | null>(null);
  const rows = () => (live.runs ?? []).filter(props.filter).slice(0, props.limit ?? 10);
  return (
    <>
      <Show when={rows().length} fallback={<p class="text-sm text-muted">Nothing yet.</p>}>
        <div class="flex flex-col">
          <For each={rows()}>
            {(r) => (
              <button
                type="button"
                class="flex cursor-pointer items-center gap-3 rounded-lg px-2 py-1.5 text-left text-sm hover:bg-hover"
                onClick={async () => setOpen(await api.run(r.id))}
              >
                <span class={`w-14 shrink-0 text-xs font-semibold ${STATE[r.state] ?? ""}`}>{r.state}</span>
                <span class="w-20 shrink-0 font-semibold">{r.kind}</span>
                <span class="min-w-0 flex-1 truncate text-muted">{r.summary || r.target}</span>
                <span class="shrink-0 text-xs text-muted">{ago(r.started)} · {r.source}</span>
              </button>
            )}
          </For>
        </div>
      </Show>
      <Modal open={!!open()} onOpenChange={(o) => !o && setOpen(null)} title={`${open()?.kind ?? ""} ${open()?.target ?? ""}`} class="w-[min(760px,100%)]">
        <div class="px-5 pb-5">
          <p class="mb-2 text-sm text-muted">{open()?.summary}</p>
          <pre class="max-h-[60vh] overflow-auto rounded-lg bg-bg p-3 font-mono text-[12px] whitespace-pre-wrap">{open()?.output || "No output."}</pre>
        </div>
      </Modal>
    </>
  );
}
