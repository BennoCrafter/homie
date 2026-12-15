// Paths without a router library: /, /stacks, /stacks/<name>, /automations, /backups, /host, /settings
import { createSignal } from "solid-js";

export const [path, setPath] = createSignal(location.pathname);

export function navigate(to: string) {
  if (to === location.pathname) return;
  history.pushState(null, "", to);
  setPath(to);
  window.scrollTo(0, 0);
}

window.addEventListener("popstate", () => setPath(location.pathname));

/** A click handler for <a href>: in-app navigation unless a modifier key asks for a new tab. */
export function link(e: MouseEvent) {
  const a = e.currentTarget as HTMLAnchorElement;
  if (e.metaKey || e.ctrlKey || e.shiftKey || a.target === "_blank") return;
  e.preventDefault();
  navigate(a.pathname);
}
