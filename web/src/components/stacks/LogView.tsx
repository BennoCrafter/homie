// Live logs of a stack or one service, inline. ⌘F (or just typing) filters the lines.
import { createEffect, createSignal, For, onCleanup } from "solid-js";
import { api } from "../../lib/api";
import { typeToSearch } from "../../lib/typeahead";
import { inputClass } from "../ui/Field";
import { Icon } from "../ui/Icon";

const MAX = 3000;

export function LogView(props: { target: string }) {
  const [lines, setLines] = createSignal<string[]>([]);
  const [filter, setFilter] = createSignal("");
  let box!: HTMLDivElement;
  let input: HTMLInputElement | undefined;
  typeToSearch(() => input, setFilter);

  createEffect(
    () => props.target,
    (target) => {
      setLines([]);
      const source = new EventSource(api.logsUrl(target));
      source.onmessage = (e) => {
        const stick = box.scrollHeight - box.scrollTop - box.clientHeight < 40;
        setLines((l) => [...l.slice(-MAX), e.data]);
        if (stick) queueMicrotask(() => (box.scrollTop = box.scrollHeight));
      };
      onCleanup(() => source.close());
    },
  );
  const shown = () => (filter() ? lines().filter((l) => l.toLowerCase().includes(filter().toLowerCase())) : lines());

  return (
    <section class="card overflow-hidden">
      <div class="flex items-center gap-3 border-b border-line px-4 py-2.5">
        <h2 class="font-bold">Logs</h2>
        <label class="relative ml-auto w-56">
          <Icon name="search" class="absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted" />
          <input ref={input} class={`${inputClass} py-1 pl-8 text-sm`} placeholder="Filter (⌘F)" value={filter()} onInput={(e) => setFilter(e.currentTarget.value)} />
        </label>
      </div>
      <div ref={box} class="h-[420px] overflow-auto bg-bg px-4 py-3 font-mono text-[12px] leading-relaxed">
        <For each={shown()}>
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
        {!shown().length && <p class="text-muted">{filter() ? "No line matches." : "Waiting for log lines…"}</p>}
      </div>
    </section>
  );
}
