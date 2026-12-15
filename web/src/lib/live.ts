// The one live stream (/api/live): the latest data per topic, kept in a store the whole UI reads from.
import { createSignal, createStore, reconcile } from "solid-js";
import type { Run, Stack } from "./schema";

export type HostStats = {
  cpu: number;
  cores: number;
  load: number[];
  memory: { used: number; total: number };
  disk: { used: number; total: number };
  network: { rx: number; tx: number };
  bootedAt: number;
  at: number;
  error?: string;
};

export const [live, setLive] = createStore<{ host?: HostStats; stacks?: Stack[]; checking?: string[]; runs?: Omit<Run, "output">[]; [topic: string]: unknown }>({});

/** The run going on for a target right now (an update, a restart…), if any. */
export const runningFor = (target: string) => live.runs?.find((r) => r.state === "running" && (r.target === target || r.target.startsWith(`${target}/`)));
export const [connected, setConnected] = createSignal(false);

type Listener = (topic: string, data: unknown) => void;
const listeners = new Set<Listener>();

/** Get every message, including transient ones (a run's output, chat tokens). Returns the unsubscribe. */
export function listen(fn: Listener): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

let source: EventSource | null = null;

export function connect() {
  source?.close();
  source = new EventSource("/api/live");
  source.onopen = () => setConnected(true);
  source.onerror = () => setConnected(false); // EventSource reconnects by itself
  source.onmessage = (e) => {
    const { topic, data } = JSON.parse(e.data) as { topic: string; data: unknown };
    // reconcile: unchanged stacks stay the same objects, so their tiles (and icons) aren't rebuilt on every update
    if (!topic.includes(":"))
      setLive((s) => {
        if (Array.isArray(data) && Array.isArray(s[topic])) reconcile(data, topic === "stacks" ? "name" : "id")(s[topic] as object);
        else s[topic] = data;
      });
    for (const fn of listeners) fn(topic, data);
  };
}
