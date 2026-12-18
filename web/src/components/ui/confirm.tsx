// confirm() and prompt() as promises, drawn by <ConfirmHost/> instead of the browser's window.confirm/prompt.
import * as AlertDialog from "@kobalte/core/alert-dialog"; // namespace import, see Modal.tsx
import { createSignal, Show } from "solid-js";
import { Button } from "./Button";
import { Field } from "./Field";

type Input = { label: string; value?: string; type?: string; hint?: string };
type Request = { title: string; body: string; action: string; danger?: boolean; input?: Input; resolve: (answer: string | null) => void };

const [request, setRequest] = createSignal<Request | null>(null);
const [open, setOpen] = createSignal(false);
const [text, setText] = createSignal("");

export function confirm(options: Omit<Request, "resolve" | "input">): Promise<boolean> {
  return new Promise((resolve) => {
    setRequest({ ...options, resolve: (a) => resolve(a !== null) });
    setOpen(true);
  });
}

/** The text typed, or null when cancelled. */
export function prompt(options: Omit<Request, "resolve" | "body" | "input"> & { body?: string } & Input): Promise<string | null> {
  const { label, value, type, hint, ...rest } = options;
  return new Promise((resolve) => {
    setText(value ?? "");
    setRequest({ body: "", ...rest, input: { label, value, type, hint }, resolve });
    setOpen(true);
  });
}

function answer(ok: boolean) {
  const r = request();
  r?.resolve(ok ? (r.input ? text() : "") : null);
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
                <Show when={r().body}>
                  <AlertDialog.Description class="mt-2 text-sm text-muted">{r().body}</AlertDialog.Description>
                </Show>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!r().input || text().trim()) answer(true);
                  }}
                >
                  <Show when={r().input}>
                    {(i) => (
                      <Field
                        class="mt-4"
                        label={i().label}
                        hint={i().hint}
                        type={i().type ?? "text"}
                        value={text()}
                        onInput={(e) => setText(e.currentTarget.value)}
                        autofocus
                      />
                    )}
                  </Show>
                  <div class="mt-5 flex justify-end gap-2">
                    <Button onClick={() => answer(false)}>{r().input ? "Cancel" : "Keep it"}</Button>
                    <Button type="submit" variant={r().danger ? "danger" : "primary"} disabled={!!r().input && !text().trim()}>
                      {r().action}
                    </Button>
                  </div>
                </form>
              </AlertDialog.Content>
            )}
          </Show>
        </div>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}
