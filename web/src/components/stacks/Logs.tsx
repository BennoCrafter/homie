// Live logs of a stack or service in a side sheet; the stream closes with the sheet.
import { createEffect, createSignal, For, onCleanup } from "solid-js";
import { api } from "../../lib/api";
import { Modal } from "../ui/Modal";

const MAX = 2000;

export function Logs(props: { target: string | null; onClose: () => void }) {
  const [lines, setLines] = createSignal<string[]>([]);
  let box!: HTMLDivElement;
  createEffect(
    () => props.target,
    (target) => {
      setLines([]);
      if (!target) return;
      const source = new EventSource(api.logsUrl(target));
      source.onmessage = (e) => {
        const stick = box && box.scrollHeight - box.scrollTop - box.clientHeight < 40;
        setLines((l) => [...l.slice(-MAX), e.data]);
        if (stick) queueMicrotask(() => (box.scrollTop = box.scrollHeight));
      };
      onCleanup(() => source.close());
    },
  );
  return (
    <Modal open={!!props.target} onOpenChange={(o) => !o && props.onClose()} title={`Logs: ${props.target ?? ""}`} side="right" width={760}>
      <div ref={box} class="flex-1 overflow-auto bg-bg px-4 py-3 font-mono text-[12px] leading-relaxed">
        <For each={lines()}>
          {(line) => {
            const [time, ...rest] = line.split(" ");
            const ts = /^\d{4}-\d\d-\d\dT/.test(time);
            return (
              <div class="whitespace-pre-wrap [overflow-wrap:anywhere]">
                {ts && <span class="mr-2 text-muted">{time.slice(11, 19)}</span>}
                {ts ? rest.join(" ") : line}
              </div>
            );
          }}
        </For>
        {!lines().length && <p class="text-muted">Waiting for log lines…</p>}
      </div>
    </Modal>
  );
}
