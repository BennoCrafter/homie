// The chat drawer: which conversation is open, its entries, what Claude is writing right now, and the context chips.
import { createEffect, createSignal, createStore } from "solid-js";
import { api } from "../lib/api";
import { listen } from "../lib/live";
import { path } from "../lib/router";

export type Entry = { n?: number } & (
  | { kind: "user"; text: string; context?: string[] }
  | { kind: "assistant"; text: string }
  | { kind: "tool"; id: string; name: string; input: Record<string, unknown> }
  | { kind: "tool_result"; id: string; text: string; error: boolean }
  | { kind: "error"; text: string }
  | { kind: "done"; cost: number | null; stopped?: boolean }
);

export type Context = { kind: "stack" | "run" | "page"; id: string; label: string };

export const [chatOpen, setChatOpen] = createSignal(false);
export const [chatId, setChatId] = createSignal<string | null>(null);
export const [entries, setEntries] = createStore<Entry[]>([]);
export const [writing, setWriting] = createSignal(""); // text streaming in, until its entry arrives
export const [busy, setBusy] = createSignal(false);
export const [context, setContext] = createSignal<Context[]>([]);

/** What the current page is about: a stack page attaches the stack, any other page itself. */
function pageContext(p: string): Context[] {
  const stack = p.match(/^\/stacks\/([^/]+)/)?.[1];
  if (stack) return [{ kind: "stack", id: decodeURIComponent(stack), label: decodeURIComponent(stack) }];
  return [{ kind: "page", id: p, label: p === "/" ? "Dashboard" : p.slice(1) }];
}

createEffect(path, (p) => {
  setContext(pageContext(p));
});

/** Open the chat about something specific, e.g. a failed run. */
export function askAbout(item: Context) {
  setChatId(null);
  setEntries(() => []);
  setContext([item]);
  setChatOpen(true);
}

export async function openChat(id: string | null) {
  setChatId(id);
  setWriting("");
  if (!id) {
    setEntries(() => []);
    setBusy(false);
    return;
  }
  const view = await api.chat(id);
  setEntries(() => view.entries as Entry[]);
  setBusy(view.busy);
}

export async function sendMessage(text: string) {
  const ctx = context();
  setBusy(true);
  const view = chatId() ? await api.sendChat(chatId()!, text, ctx) : await api.newChat(text, ctx);
  if (!chatId()) {
    setChatId(view.id);
    setEntries(() => view.entries as Entry[]);
  }
  setContext([]); // attached once; the conversation remembers it
}

listen((topic, data) => {
  if (topic !== `chat:${chatId()}`) return;
  const e = data as Entry | { kind: "delta"; text: string } | { kind: "idle" };
  if (e.kind === "delta") setWriting((w) => w + e.text);
  else if (e.kind === "idle") {
    setBusy(false);
    setWriting("");
  } else {
    if (e.kind === "assistant") setWriting("");
    setEntries((list) => {
      if (!list.some((x) => x.n === (e as Entry).n)) list.push(e as Entry);
    });
  }
});
