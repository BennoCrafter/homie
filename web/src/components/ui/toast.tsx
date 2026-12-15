// Notices in the corner: toast("Saved", "ok"), toast("Couldn't add", "error", { title, action }).
// Plain boxes that stack, pause while hovered and can be swiped away.
import { Toast, toaster } from "@kobalte/core/toast";
import { Show } from "solid-js";
import { Portal } from "@solidjs/web";
import { Icon, type IconName } from "./Icon";

type Kind = "ok" | "error" | "info";

const KINDS: Record<Kind, { icon: IconName; color: string }> = {
  ok: { icon: "check", color: "text-ok" },
  error: { icon: "alert", color: "text-danger" },
  info: { icon: "sparkle", color: "text-muted" },
};

export function toast(
  message: string,
  kind: Kind = "info",
  options: { title?: string; action?: { label: string; onClick: () => void } } = {},
) {
  const k = KINDS[kind];
  return toaster.show((props) => (
    <Toast toastId={props.toastId} class="toast flex items-start gap-2.5 rounded-lg border border-line bg-panel px-3 py-2.5 text-[13px] shadow-sm">
      <Icon name={k.icon} class={`mt-0.5 size-4 shrink-0 ${k.color}`} />
      <div class="min-w-0 flex-1">
        <Show when={options.title}>
          <Toast.Title class="font-semibold">{options.title}</Toast.Title>
        </Show>
        <Toast.Description class={`[overflow-wrap:anywhere] ${options.title ? "text-muted" : ""}`}>{message}</Toast.Description>
        <Show when={options.action}>
          {(action) => (
            <button
              type="button"
              class="mt-1 cursor-pointer text-primary underline underline-offset-2"
              onClick={() => {
                action().onClick();
                toaster.dismiss(props.toastId);
              }}
            >
              {action().label}
            </button>
          )}
        </Show>
      </div>
      <Toast.CloseButton class="cursor-pointer text-muted hover:text-fg" aria-label="Dismiss">
        <Icon name="x" class="size-3.5" />
      </Toast.CloseButton>
    </Toast>
  ));
}

export function ToastHost() {
  return (
    <Portal>
      <Toast.Region duration={5000} swipeDirection="right" limit={3}>
        <Toast.List class="fixed right-4 bottom-4 z-[70] flex w-[min(340px,calc(100vw-2rem))] flex-col gap-2 outline-none" />
      </Toast.Region>
    </Portal>
  );
}
