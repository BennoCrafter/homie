// Claude in a side drawer on every page. What you're looking at is attached as context; tool calls show as cards.
import { createEffect, createSignal, For, Match, onSettled, Show, Switch as Case } from "solid-js";
import { api, type ChatInfo } from "../../lib/api";
import { ago } from "../../lib/format";
import { markdown } from "../../lib/markdown";
import { askAbout, askHidden, busy, chatId, chatOpen, chatWidth, context, entries, openChat, sendMessage, setAskHidden, setChatOpen, setChatWidth, setContext, setEntries, writing, type Entry } from "../../state/chat";
import { Button } from "../ui/Button";
import { Icon } from "../ui/Icon";
import { Modal } from "../ui/Modal";
import { toast } from "../ui/toast";

export const PROSE =
  "text-sm leading-relaxed [&_table]:my-2 [&_table]:block [&_table]:overflow-x-auto [&_table]:text-[13px] [&_th]:border-b [&_th]:border-line [&_th]:px-2 [&_th]:py-1 [&_th]:text-left [&_td]:border-b [&_td]:border-line [&_td]:px-2 [&_td]:py-1 [&_a]:text-primary [&_a]:underline [&_code]:rounded [&_code]:bg-hover [&_code]:px-1 [&_code]:font-mono [&_code]:text-[12px] [&_li]:ml-4 [&_ol]:list-decimal [&_p+p]:mt-2 [&_pre]:my-2 [&_pre]:overflow-x-auto [&_pre]:rounded-lg [&_pre]:bg-hover [&_pre]:p-2.5 [&_pre_code]:bg-transparent [&_pre_code]:p-0 [&_ul]:list-disc [&_h3]:mt-2 [&_h3]:font-bold [&_h4]:font-bold";

export { askAbout };

export function ChatDrawer() {
  const [text, setText] = createSignal("");
  const [history, setHistory] = createSignal<ChatInfo[] | null>(null);
  let scroller!: HTMLDivElement;
  let field: HTMLTextAreaElement | undefined;
  // opening the drawer (⌘K or the button) puts the cursor in the message field
  createEffect(chatOpen, (open) => {
    if (open) setTimeout(() => field?.focus(), 60);
  });
  const toEnd = () => queueMicrotask(() => scroller && (scroller.scrollTop = scroller.scrollHeight));

  onSettled(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "k") {
        e.preventDefault();
        setChatOpen(!chatOpen());
      }
    };
    window.addEventListener("keydown", key);
  });

  const send = async () => {
    const t = text().trim();
    if (!t || busy()) return;
    setText("");
    toEnd();
    try {
      await sendMessage(t);
      toEnd();
    } catch (e) {
      setEntries((list) => list.filter((x) => !x.pending));
      setText(t); // back in the box, to try again
      toast((e as Error).message, "error");
    }
  };

  const results = () => Object.fromEntries(entries.filter((e) => e.kind === "tool_result").map((e) => [(e as { id: string }).id, e]));

  return (
    <>
      <Show when={!askHidden()}>
      <button
        type="button"
        onClick={() => setChatOpen(true)}
        class="fixed right-[calc(1.25rem+env(safe-area-inset-right))] bottom-[calc(1.25rem+env(safe-area-inset-bottom))] z-30 transition-transform hover:-translate-y-0.5 active:scale-95 flex cursor-pointer items-center gap-2 rounded-full bg-primary px-4 py-2.5 text-sm font-semibold text-on-primary shadow-card hover:brightness-110"
        aria-label="Ask Claude (⌘K)"
      >
        <Icon name="sparkle" class="size-4" /> Ask
      </button>
      </Show>
      <Modal open={chatOpen()} onOpenChange={setChatOpen} title={history() ? "Chats" : "Claude"} side="right" width={chatWidth()} modal={false}>
        {/* drag the left edge to resize */}
        <div
          class="absolute inset-y-0 left-0 z-10 w-1.5 cursor-ew-resize transition-colors hover:bg-primary/40"
          onPointerDown={(e) => {
            e.preventDefault();
            const move = (m: PointerEvent) => setChatWidth(window.innerWidth - m.clientX);
            const up = () => {
              window.removeEventListener("pointermove", move);
              window.removeEventListener("pointerup", up);
            };
            window.addEventListener("pointermove", move);
            window.addEventListener("pointerup", up);
          }}
          aria-hidden="true"
        />
        <div class="flex items-center gap-1 border-b border-line px-4 pb-2">
          <Button size="sm" variant="ghost" onClick={() => { setHistory(null); openChat(null); }}>
            <Icon name="plus" class="size-3.5" /> New
          </Button>
          <Button size="sm" variant="ghost" onClick={async () => setHistory(history() ? null : await api.chats())}>
            <Icon name="list" class="size-3.5" /> {history() ? "Back" : "History"}
          </Button>
          <Button size="sm" variant="ghost" class="ml-auto" onClick={() => setAskHidden(!askHidden())} title="⌘K opens the chat either way">
            <Icon name="eye" class="size-3.5" /> {askHidden() ? "Show Ask button" : "Hide Ask button"}
          </Button>
        </div>

        <Show
          when={!history()}
          fallback={
            <div class="flex-1 overflow-y-auto p-2">
              <For each={history()} fallback={<p class="p-3 text-sm text-muted">No chats yet.</p>}>
                {(c) => (
                  <div class="flex items-center gap-2 rounded-lg px-2 py-1.5 hover:bg-hover">
                    <button type="button" class="min-w-0 flex-1 cursor-pointer text-left" onClick={() => { setHistory(null); openChat(c.id).then(toEnd); }}>
                      <div class="truncate text-sm font-semibold">{c.title}</div>
                      <div class="text-xs text-muted">{ago(c.updated)}</div>
                    </button>
                    <button type="button" class="cursor-pointer p-1 text-muted hover:text-danger" aria-label="Delete chat" onClick={async () => setHistory(await api.deleteChat(c.id))}>
                      <Icon name="trash" class="size-3.5" />
                    </button>
                  </div>
                )}
              </For>
            </div>
          }
        >
          <div ref={scroller} class="flex flex-1 flex-col gap-3 overflow-y-auto px-4 py-3">
            <Show when={!entries.length && !busy()}>
              <div class="mt-6 text-center text-sm text-muted">
                <p>Ask about your stacks, logs, backups or updates, or have Claude write an automation.</p>
                <div class="mt-4 flex flex-col gap-2">
                  <For each={["Why is something not running?", "What updates are waiting, and are they safe?", "Write an automation that restarts a container when it turns unhealthy"]}>
                    {(q) => (
                      <button type="button" class="cursor-pointer rounded-lg border border-line px-3 py-2 text-left hover:border-muted hover:text-fg" onClick={() => setText(q)}>
                        {q}
                      </button>
                    )}
                  </For>
                </div>
              </div>
            </Show>
            <For each={entries}>{(e) => <EntryView entry={e} results={results()} />}</For>
            <Show when={writing()}>
              <div class={PROSE} innerHTML={markdown(writing())} />
            </Show>
            <Show when={busy() && !writing()}>
              <div class="flex items-center gap-2 text-xs text-muted"><span class="spinner" /> working…</div>
            </Show>
          </div>
          <form class="border-t border-line p-3" onSubmit={(e) => { e.preventDefault(); send(); }}>
            <Show when={context().length}>
              <div class="mb-2 flex flex-wrap gap-1.5">
                <For each={context()}>
                  {(c) => (
                    <span class="flex items-center gap-1 rounded-md bg-primary-soft px-2 py-0.5 text-xs text-primary">
                      {c.kind}: {c.label}
                      <button type="button" class="cursor-pointer" aria-label={`Don't attach ${c.label}`} onClick={() => setContext(context().filter((x) => x !== c))}>
                        <Icon name="x" class="size-3" />
                      </button>
                    </span>
                  )}
                </For>
              </div>
            </Show>
            <div class="flex items-end gap-2">
              <textarea
                ref={field}
                class="max-h-40 min-h-10 flex-1 resize-none rounded-lg border border-line bg-panel px-3 py-2 text-sm outline-none focus:border-primary"
                rows={1}
                placeholder="Ask Claude…"
                value={text()}
                onInput={(e) => {
                  setText(e.currentTarget.value);
                  e.currentTarget.style.height = "auto";
                  e.currentTarget.style.height = `${e.currentTarget.scrollHeight}px`;
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    send();
                  }
                }}
              />
              <Show
                when={busy()}
                fallback={
                  <Button type="submit" variant="primary" disabled={!text().trim()} aria-label="Send">
                    <Icon name="send" class="size-4" />
                  </Button>
                }
              >
                <Button variant="danger" onClick={() => chatId() && api.stopChat(chatId()!)} aria-label="Stop">
                  <Icon name="stop" class="size-4" />
                </Button>
              </Show>
            </div>
          </form>
        </Show>
      </Modal>
    </>
  );
}

function EntryView(props: { entry: Entry; results: Record<string, Entry> }) {
  const e = props.entry;
  return (
    <Case>
      <Match when={e.kind === "user" && e}>
        {(u) => (
          <div class={`page-in ml-8 self-end rounded-2xl rounded-br-md bg-primary-soft px-3 py-2 text-sm whitespace-pre-wrap ${u().pending ? "opacity-70" : ""}`}>
            {u().text}
            <Show when={u().context?.length}>
              <div class="mt-1 text-[11px] text-muted">with {u().context!.join(", ")}</div>
            </Show>
          </div>
        )}
      </Match>
      <Match when={e.kind === "assistant" && e}>{(a) => <div class={PROSE} innerHTML={markdown(a().text)} />}</Match>
      <Match when={e.kind === "tool" && e}>
        {(t) => {
          const result = () => props.results[t().id] as { text: string; error: boolean } | undefined;
          return (
            <details class="rounded-lg border border-line text-xs">
              <summary class="flex cursor-pointer items-center gap-2 px-2.5 py-1.5">
                <Icon name={result() ? (result()!.error ? "alert" : "check") : "refresh"} class={`size-3.5 ${result()?.error ? "text-danger" : result() ? "text-ok" : "text-muted"}`} />
                <span class="font-mono font-semibold">{t().name}</span>
                <span class="truncate text-muted">{Object.values(t().input).map(String).join(" ").slice(0, 60)}</span>
              </summary>
              <pre class="max-h-60 overflow-auto border-t border-line px-2.5 py-2 font-mono text-[11px] whitespace-pre-wrap">
                {JSON.stringify(t().input, null, 1)}
                {result() ? `\n→ ${result()!.text}` : ""}
              </pre>
            </details>
          );
        }}
      </Match>
      <Match when={e.kind === "error" && e}>{(x) => <div class="rounded-lg bg-danger-soft px-3 py-2 text-xs text-danger">{x().text}</div>}</Match>
      <Match when={e.kind === "done" && (e as { stopped?: boolean }).stopped}>
        <div class="text-center text-xs text-muted">stopped</div>
      </Match>
    </Case>
  );
}
