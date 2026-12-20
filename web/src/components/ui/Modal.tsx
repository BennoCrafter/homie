// namespace import: Kobalte's Dialog and AlertDialog share one root object, so Dialog.Content can turn into an alert dialog
import * as Dialog from "@kobalte/core/dialog";
import type { JSX } from "@solidjs/web";
import { Icon } from "./Icon";

/** A centred dialog, or a sheet sliding in from the right with side="right". */
export function Modal(props: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  children: JSX.Element;
  side?: "center" | "right";
  class?: string;
  modal?: boolean;
  width?: number; // px of the sheet, for one the user resizes
}) {
  const sheet = () => props.side === "right";
  return (
    <Dialog.Root open={props.open} onOpenChange={props.onOpenChange} modal={props.modal ?? true}>
      <Dialog.Portal>
        {props.modal !== false && <Dialog.Overlay class="anim-fade fixed inset-0 z-40 bg-black/40 backdrop-blur-[2px]" />}
        <div class={`fixed inset-x-0 top-(--vv-top,0px) z-40 flex h-(--vv-height,100dvh) ${sheet() ? "justify-end" : "items-center justify-center p-4"} ${props.modal === false ? "pointer-events-none [&>*]:pointer-events-auto" : ""}`}>
          <Dialog.Content
            style={sheet() && props.width ? { width: `min(${props.width}px, 100vw)` } : undefined}
            class={`surface relative flex flex-col border border-line shadow-card outline-none ${
              sheet()
                ? "anim-sheet h-full w-[min(440px,100vw)] border-y-0 border-r-0 pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]"
                : "anim-pop max-h-[calc(100vh-2rem)] w-[min(560px,100%)] rounded-2xl"
            } ${props.class ?? ""}`}
          >
            <div class="flex items-center justify-between gap-4 px-5 pt-5 pb-3">
              <Dialog.Title class="text-[17px] font-bold tracking-tight">{props.title}</Dialog.Title>
              <Dialog.CloseButton class="cursor-pointer rounded-md p-1 text-muted hover:bg-hover hover:text-fg" aria-label="Close">
                <Icon name="x" />
              </Dialog.CloseButton>
            </div>
            {props.children}
          </Dialog.Content>
        </div>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
