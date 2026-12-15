// confirm() as a promise, drawn by <ConfirmHost/> instead of the browser's window.confirm.
import * as AlertDialog from "@kobalte/core/alert-dialog"; // namespace import, see Modal.tsx
import { createSignal, Show } from "solid-js";
import { Button } from "./Button";

type Request = { title: string; body: string; action: string; danger?: boolean; resolve: (ok: boolean) => void };

const [request, setRequest] = createSignal<Request | null>(null);
const [open, setOpen] = createSignal(false);

export function confirm(options: Omit<Request, "resolve">): Promise<boolean> {
  return new Promise((resolve) => {
    setRequest({ ...options, resolve });
    setOpen(true);
  });
}

function answer(ok: boolean) {
  request()?.resolve(ok);
  setOpen(false);
}

export function ConfirmHost() {
  return (
    <AlertDialog.Root open={open()} onOpenChange={(o) => !o && answer(false)}>
      <AlertDialog.Portal>
        <AlertDialog.Overlay class="anim-fade fixed inset-0 z-50 bg-black/40 backdrop-blur-[2px]" />
        <div class="fixed inset-0 z-50 flex items-center justify-center p-4">
          <Show when={request()}>
            {(r) => (
              <AlertDialog.Content class="anim-pop surface w-[min(420px,100%)] rounded-2xl border border-line p-5 shadow-card outline-none">
                <AlertDialog.Title class="text-[17px] font-bold tracking-tight">{r().title}</AlertDialog.Title>
                <AlertDialog.Description class="mt-2 text-sm text-muted">{r().body}</AlertDialog.Description>
                <div class="mt-5 flex justify-end gap-2">
                  <Button onClick={() => answer(false)}>Keep it</Button>
                  <Button variant={r().danger ? "danger" : "primary"} onClick={() => answer(true)}>
                    {r().action}
                  </Button>
                </div>
              </AlertDialog.Content>
            )}
          </Show>
        </div>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}
