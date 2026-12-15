// The one live stream (/api/live): the latest data per topic, kept in a store the whole UI reads from.
import { createSignal, createStore } from "solid-js";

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

export const [live, setLive] = createStore<{ host?: HostStats; [topic: string]: unknown }>({});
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
    if (!topic.includes(":")) setLive((s) => { s[topic] = data; });
    for (const fn of listeners) fn(topic, data);
  };
}
