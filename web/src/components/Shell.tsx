// Sidebar (top bar on phones) around the current page. What's in it depends on who is looking.
import { createSignal, For, Show } from "solid-js";
import type { JSX } from "@solidjs/web";
import { api } from "../lib/api";
import { connected, live } from "../lib/live";
import { link, path } from "../lib/router";
import { dashboard, look } from "../state/dashboard";
import { isAdmin, isUser, me } from "../state/me";
import { ChatDrawer } from "./chat/ChatDrawer";
import { Icon, type IconName } from "./ui/Icon";

const NAV: { href: string; label: string; icon: IconName; who: () => boolean }[] = [
  { href: "/", label: "Dashboard", icon: "grid", who: () => true },
  { href: "/stacks", label: "Stacks", icon: "layers", who: isUser },
  { href: "/automations", label: "Automations", icon: "zap", who: isUser },
  { href: "/backups", label: "Backups", icon: "archive", who: isUser },
  { href: "/host", label: "Host", icon: "server", who: isUser },
  { href: "/settings", label: "Settings", icon: "settings", who: isAdmin },
];

export function Shell(props: { children: JSX.Element }) {
  const [menu, setMenu] = createSignal(false);
  const active = (href: string) => (href === "/" ? path() === "/" : path().startsWith(href));
  // the server's own logo and name when the dashboard has them (Settings → Dashboard), else homie's
  const logo = (size: string) => (
    <a href="/" onClick={(e) => { setMenu(false); link(e); }} class="flex items-center gap-2 font-extrabold tracking-tight transition-opacity hover:opacity-80">
      <img src={look().logo || "/favicon.svg"} alt="" class={`${size} rounded-lg object-contain`} /> {look().title || dashboard()?.name || "homie"}
    </a>
  );
  // homie's version next to the name; a dot and the new one when there's an update (it links to where you update)
  const version = () => (
    <Show when={live.homie}>
      {(h) => (
        <a
          href="/stacks"
          onClick={(e) => { setMenu(false); link(e); }}
          class={`flex items-center gap-1.5 text-xs font-semibold tabular-nums ${h().update ? "text-primary" : "text-muted hover:text-fg"}`}
          title={h().update ? `homie ${h().latest} is out` : `homie ${h().version}`}
        >
          <Show when={h().update}>
            <span class="size-1.5 rounded-full bg-primary" />
          </Show>
          {h().update ? `${h().latest} available` : h().version}
        </a>
      )}
    </Show>
  );
  const nav = () => (
    <nav class="flex flex-col gap-0.5">
      <For each={NAV.filter((n) => n.who())}>
        {(item) => (
          <a
            href={item.href}
            onClick={(e) => {
              setMenu(false);
              link(e);
            }}
            class={`flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm transition-colors duration-150 ${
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
    <div class="flex flex-col gap-2 px-3 text-xs text-muted">
      <Show when={!connected()}>
        <span class="flex items-center gap-1.5 text-warn">
          <span class="pulse size-2 rounded-full bg-warn" /> reconnecting…
        </span>
      </Show>
      <Show
        when={isUser()}
        fallback={
          <a href="/login" onClick={link} class="flex items-center gap-1.5 rounded-md py-1 hover:text-fg">
            <Icon name="user" class="size-3.5" /> Log in
          </a>
        }
      >
        <div class="flex items-center justify-between">
          <span class="flex items-center gap-1.5">
            <Icon name="user" class="size-3.5" /> {me().name}
            <span class="rounded bg-hover px-1">{me().role}</span>
          </span>
          <button
            type="button"
            class="flex cursor-pointer items-center gap-1 rounded-md p-1 hover:bg-hover hover:text-fg"
            onClick={() => api.logout().then(() => location.assign("/"))}
          >
            <Icon name="logout" class="size-3.5" /> Log out
          </button>
        </div>
      </Show>
    </div>
  );

  return (
    <div class="min-h-dvh md:grid md:grid-cols-[220px_1fr]">
      <aside class="sticky top-0 hidden h-dvh flex-col justify-between border-r border-line p-3 md:flex">
        <div>
          <div class="mb-5 flex items-center gap-2 px-3 pt-2 text-lg">{logo("size-7")}{version()}</div>
          {nav()}
        </div>
        {footer()}
      </aside>
      <header class="sticky top-0 z-30 flex items-center justify-between border-b border-line bg-bg/85 px-4 pt-[calc(0.75rem+env(safe-area-inset-top))] pb-3 backdrop-blur md:hidden">
        <div class="flex items-center gap-2">{logo("size-6")}{version()}</div>
        <button type="button" class="cursor-pointer rounded-md p-1.5 hover:bg-hover" aria-label="Menu" onClick={() => setMenu(!menu())}>
          <Icon name={menu() ? "x" : "menu"} class="size-5" />
        </button>
      </header>
      <Show when={menu()}>
        <div class="page-in fixed inset-x-0 top-[calc(57px+env(safe-area-inset-top))] z-30 border-b border-line bg-bg p-3 md:hidden">
          {nav()}
          <div class="mt-3">{footer()}</div>
        </div>
      </Show>
      <main class="mx-auto w-full max-w-[1200px] px-4 pt-6 pb-[calc(5rem+env(safe-area-inset-bottom))] md:px-8 md:pt-8">{props.children}</main>
      <ChatDrawer />
    </div>
  );
}
