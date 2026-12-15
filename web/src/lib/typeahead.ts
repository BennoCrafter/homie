// Start typing anywhere on a page to search it (like Finder), ⌘F / Ctrl+F to jump to the box, Escape to clear.
import { onCleanup, onSettled } from "solid-js";

export function typeToSearch(input: () => HTMLInputElement | undefined, set: (q: string) => void) {
  onSettled(() => {
    const key = (e: KeyboardEvent) => {
      const box = input();
      if (!box) return;
      const typing = e.target instanceof HTMLElement && (e.target.closest("input, textarea, [contenteditable], [role=dialog]") !== null);
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "f") {
        e.preventDefault();
        box.focus();
        box.select();
      } else if (!typing && !e.metaKey && !e.ctrlKey && !e.altKey && e.key.length === 1 && e.key !== " ") {
        box.focus(); // the key lands in the box
      } else if (e.key === "Escape" && document.activeElement === box) {
        set("");
        box.blur();
      }
    };
    window.addEventListener("keydown", key);
    onCleanup(() => window.removeEventListener("keydown", key));
  });
}
