// Sidebar (top bar on phones) around the current page.
import { createSignal, For, Show } from "solid-js";
import type { JSX } from "@solidjs/web";
import { api } from "../lib/api";
import { connected } from "../lib/live";
import { link, path } from "../lib/router";
import { ChatDrawer } from "./chat/ChatDrawer";
import { Icon, type IconName } from "./ui/Icon";

const NAV: { href: string; label: string; icon: IconName }[] = [
  { href: "/", label: "Dashboard", icon: "grid" },
  { href: "/stacks", label: "Stacks", icon: "layers" },
  { href: "/automations", label: "Automations", icon: "zap" },
  { href: "/backups", label: "Backups", icon: "archive" },
  { href: "/host", label: "Host", icon: "server" },
  { href: "/settings", label: "Settings", icon: "settings" },
];

export function Shell(props: { children: JSX.Element }) {
  const [menu, setMenu] = createSignal(false);
  const active = (href: string) => (href === "/" ? path() === "/" : path().startsWith(href));
  const nav = () => (
    <nav class="flex flex-col gap-0.5">
      <For each={NAV}>
        {(item) => (
          <a
            href={item.href}
            onClick={(e) => {
              setMenu(false);
              link(e);
            }}
            class={`flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm transition-colors ${
              active(item.href) ? "bg-primary-soft font-semibold text-primary" : "text-muted hover:bg-hover hover:text-fg"
            }`}
          >
            <Icon name={item.icon} class="size-[18px]" />
            {item.label}
          </a>
        )}
      </For>
    </nav>
  );
  const footer = () => (
    <div class="flex items-center justify-between px-3 text-xs text-muted">
      <span class="flex items-center gap-1.5">
        <span class={`size-2 rounded-full ${connected() ? "bg-ok" : "pulse bg-warn"}`} />
        {connected() ? "live" : "reconnecting"}
      </span>
      <button
        type="button"
        class="flex cursor-pointer items-center gap-1 rounded-md p-1 hover:bg-hover hover:text-fg"
        onClick={() => api.logout().then(() => location.reload())}
      >
        <Icon name="logout" class="size-3.5" /> Log out
      </button>
    </div>
  );

  return (
    <div class="min-h-dvh md:grid md:grid-cols-[220px_1fr]">
      <aside class="sticky top-0 hidden h-dvh flex-col justify-between border-r border-line p-3 md:flex">
        <div>
          <div class="mb-5 flex items-center gap-2 px-3 pt-2 text-lg font-extrabold tracking-tight">
            <img src="/favicon.svg" alt="" class="size-6" /> homie
          </div>
          {nav()}
        </div>
        {footer()}
      </aside>
      <header class="sticky top-0 z-30 flex items-center justify-between border-b border-line bg-bg/85 px-4 py-3 backdrop-blur md:hidden">
        <div class="flex items-center gap-2 font-extrabold">
          <img src="/favicon.svg" alt="" class="size-6" /> homie
        </div>
        <button type="button" class="cursor-pointer rounded-md p-1.5 hover:bg-hover" aria-label="Menu" onClick={() => setMenu(!menu())}>
          <Icon name={menu() ? "x" : "menu"} class="size-5" />
        </button>
      </header>
      <Show when={menu()}>
        <div class="fixed inset-x-0 top-[57px] z-30 border-b border-line bg-bg p-3 md:hidden">
          {nav()}
          <div class="mt-3">{footer()}</div>
        </div>
      </Show>
      <main class="mx-auto w-full max-w-[1200px] px-4 pt-6 pb-20 md:px-8 md:pt-8">{props.children}</main>
      <ChatDrawer />
    </div>
  );
}
