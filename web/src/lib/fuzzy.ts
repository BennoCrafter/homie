// Finder-style matching: the letters of the query in order, anywhere in the text. Higher score = better.
export function fuzzy(query: string, text: string): number {
  const q = query.toLowerCase().replace(/\s+/g, "");
  const t = text.toLowerCase();
  if (!q) return 1;
  if (t.startsWith(q)) return 100 - t.length / 100;
  if (t.includes(q)) return 50 - t.indexOf(q);
  let at = -1;
  let gaps = 0;
  for (const c of q) {
    const next = t.indexOf(c, at + 1);
    if (next < 0) return 0;
    gaps += next - at - 1;
    at = next;
  }
  return Math.max(1, 25 - gaps);
}

/** The items that match, best first. */
export function rank<T>(query: string, items: T[], text: (item: T) => string): T[] {
  if (!query.trim()) return items;
  return items
    .map((item) => [fuzzy(query, text(item)), item] as const)
    .filter(([score]) => score > 0)
    .sort((a, b) => b[0] - a[0])
    .map(([, item]) => item);
}
