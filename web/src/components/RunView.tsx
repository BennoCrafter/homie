// A run's output, live while it runs, with Stop.
import { createEffect, createSignal, For, onCleanup, Show } from "solid-js";
import { api, type Run } from "../lib/api";
import { listen, live } from "../lib/live";
import { askAbout } from "../state/chat";
import { Button } from "./ui/Button";
import { Icon } from "./ui/Icon";
import { Modal } from "./ui/Modal";
import { toast } from "./ui/toast";

export function RunView(props: { runId: number | null; title: string; onClose: () => void }) {
  const [run, setRun] = createSignal<Run | null>(null);
  const [lines, setLines] = createSignal<string[]>([]);
  let box!: HTMLPreElement;
  const state = () => live.runs?.find((r) => r.id === props.runId)?.state ?? run()?.state;

  createEffect(
    () => props.runId,
    (id) => {
      setRun(null);
      setLines([]);
      if (!id) return;
      const stop = listen((topic, data) => {
        if (topic !== `run:${id}`) return;
        if (data === null) api.run(id).then(setRun);
        else setLines((l) => [...l, data as string]);
        queueMicrotask(() => box && (box.scrollTop = box.scrollHeight));
      });
      api.run(id).then((r) => {
        setRun(r);
        if (r.output) setLines((l) => [...r.output!.split("\n"), ...l]);
      });
      onCleanup(stop);
    },
  );

  return (
    <Modal open={!!props.runId} onOpenChange={(o) => !o && props.onClose()} title={props.title} class="w-[min(820px,100%)]">
      <div class="flex flex-col gap-3 px-5 pb-5">
        <div class="flex items-center justify-between gap-3 text-sm">
          <span class="flex items-center gap-2">
            <Show when={state() === "running"} fallback={<span class={state() === "ok" ? "text-ok" : "text-danger"}>{state()}</span>}>
              <span class="spinner text-primary" /> running
            </Show>
            <span class="text-muted">{run()?.summary}</span>
          </span>
          <Show when={state() === "failed"}>
            <Button size="sm" variant="soft" onClick={() => { const id = props.runId!; props.onClose(); askAbout({ kind: "run", id: String(id), label: `run ${id}` }); }}>
              <Icon name="sparkle" class="size-3.5" /> Ask Claude why
            </Button>
          </Show>
          <Show when={state() === "running"}>
            <Button variant="danger" size="sm" onClick={() => api.stopRun(props.runId!).catch((e) => toast(e.message, "error"))}>
              <Icon name="stop" class="size-3.5" /> Stop
            </Button>
          </Show>
        </div>
        <pre ref={box} class="max-h-[60vh] min-h-40 overflow-auto rounded-lg bg-bg p-3 font-mono text-[12px] whitespace-pre-wrap">
          <For each={lines()}>{(l) => <div>{l}</div>}</For>
          {!lines().length && <span class="text-muted">No output yet.</span>}
        </pre>
      </div>
    </Modal>
  );
}
