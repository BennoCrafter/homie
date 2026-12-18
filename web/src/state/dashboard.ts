// The dashboard's heading and layout (open to guests): groups of cards. The sidebar shows its logo too.
import { createSignal } from "solid-js";
import { toast } from "../components/ui/toast";
import { api, type Dashboard, type Stack } from "../lib/api";
import type * as S from "../lib/schema";
import { live } from "../lib/live";

// the server always sends every field; the schema marks the ones with defaults optional
export type Card = Required<S.Card>;
export type Group = { id: string; name: string; cards: Card[] };
export type Layout = { groups: Group[]; removed: string[]; style?: string };

export const [dashboard, setDashboard] = createSignal<Dashboard | null>(null);
export const loadDashboard = async () => setDashboard(await api.dashboard());
export const look = () => (dashboard()?.appearance ?? {}) as { title?: string; subtitle?: string; logo?: string };

export const newId = () => Math.random().toString(16).slice(2, 10);
export const newCard = (kind: string, ref = "", size = "small", extra: Partial<Card> = {}): Card => ({
  id: newId(), kind, ref, size, name: "", icon: "", description: "", url: "", ...extra,
});

/** Stacks with a web UI that no card shows and that weren't removed: placed at the end, like a new app on a phone. */
const unplaced = (l: Layout, stacks: Stack[]) => {
  const shown = new Set(l.groups.flatMap((g) => g.cards.filter((c) => c.kind === "stack").map((c) => c.ref)));
  return stacks.filter((s) => s.links.length && !shown.has(s.name) && !l.removed.includes(s.name));
};

/** The layout as shown: the saved one plus the new stacks, so saving any change places them for good. */
export function layout(): Layout {
  const l = (dashboard()?.layout ?? { groups: [], removed: [] }) as Layout;
  const groups: Group[] = l.groups.length ? l.groups.map((g) => ({ ...g, cards: [...g.cards] })) : [{ id: "main", name: "", cards: [] }];
  const extra = unplaced(l, live.stacks ?? []).map((s) => ({ ...newCard("stack", s.name), id: `new:${s.name}` }));
  groups[groups.length - 1].cards.push(...extra);
  return { groups, removed: l.removed, style: l.style ?? "apps" };
}

export async function saveLayout(next: Layout) {
  // the new stacks' placeholder ids become real ones
  const fixed = { ...next, groups: next.groups.map((g) => ({ ...g, cards: g.cards.map((c) => (c.id.startsWith("new:") ? { ...c, id: newId() } : c)) })) };
  setDashboard((d) => (d ? { ...d, layout: fixed } : d));
  try {
    await api.saveLayout(fixed);
  } catch (e) {
    toast((e as Error).message, "error");
    await loadDashboard();
  }
}

/** Put a card at the end of a group (default: the last one). */
export async function addCard(card: Card, groupId?: string) {
  const l = layout();
  const g = l.groups.find((x) => x.id === groupId) ?? l.groups[l.groups.length - 1];
  g.cards.push(card);
  await saveLayout({ ...l, removed: card.kind === "stack" ? l.removed.filter((r) => r !== card.ref) : l.removed });
}
