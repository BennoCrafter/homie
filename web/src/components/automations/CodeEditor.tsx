// A custom action's Python, in CodeMirror (loaded only when the editor opens). Save checks it parses; Try runs it once.
import { createEffect, createSignal, onCleanup, Show } from "solid-js";
import { api } from "../../lib/api";
import { live } from "../../lib/live";
import { RunView } from "../RunView";
import { Button } from "../ui/Button";
import { Icon } from "../ui/Icon";
import { Modal } from "../ui/Modal";
import { toast } from "../ui/toast";

type View = { state: { doc: { toString(): string } }; destroy(): void };

export function CodeEditor(props: { name: string | null; onClose: () => void; onSaved: () => void }) {
  const [view, setView] = createSignal<View | null>(null);
  const [dirty, setDirty] = createSignal(false);
  const [watch, setWatch] = createSignal<number | null>(null);
  let host!: HTMLDivElement;

  createEffect(
    () => props.name,
    (name) => {
      if (!name) return;
      let gone = false;
      Promise.all([api.readCode(name), import("codemirror"), import("@codemirror/lang-python"), import("@codemirror/theme-one-dark")]).then(
        ([{ source, exists }, cm, py, dark]) => {
          if (gone) return;
          setDirty(!exists);
          const darkMode = matchMedia("(prefers-color-scheme: dark)").matches || document.documentElement.dataset.theme === "dark";
          const v = new cm.EditorView({
            doc: source,
            parent: host,
            extensions: [
              cm.basicSetup,
              py.python(),
              ...(darkMode ? [dark.oneDark] : []),
              cm.EditorView.updateListener.of((u) => u.docChanged && setDirty(true)),
            ],
          });
          setView(v);
        },
      );
      onCleanup(() => {
        gone = true;
        view()?.destroy();
        setView(null);
        setDirty(false);
      });
    },
  );

  const save = async () => {
    try {
      await api.saveCode(props.name!, view()!.state.doc.toString());
      setDirty(false);
      props.onSaved();
      toast("Saved", "ok");
      return true;
    } catch (e) {
      toast((e as Error).message, "error", { title: "Not saved" });
      return false;
    }
  };

  const tryIt = async (dry: boolean) => {
    if (dirty() && !(await save())) return;
    try {
      const { target } = await api.tryCode(props.name!, dry);
      setTimeout(() => setWatch(live.runs?.find((r) => r.target === target)?.id ?? null), 400);
    } catch (e) {
      toast((e as Error).message, "error");
    }
  };

  return (
    <Modal open={!!props.name} onOpenChange={(o) => !o && props.onClose()} title={`automations/${props.name}.py`} class="w-[min(980px,100%)]">
      <div class="flex min-h-0 flex-1 flex-col gap-3 px-5 pb-5">
        <p class="text-xs text-muted">
          One <code>@automation</code> function: it gets <code>ctx</code> (options, event, log, sh, dry_run) and returns a one-line summary. Use{" "}
          <code>stacks</code>, <code>host</code> and <code>notify</code> from <code>homie</code>. Or ask the chat to write it.
        </p>
        <div ref={host} class="min-h-[50vh] flex-1 overflow-auto rounded-lg border border-line text-[13px] [&_.cm-editor]:h-full [&_.cm-editor]:min-h-[50vh]">
          <Show when={!view()}>
            <div class="h-[50vh] pulse" />
          </Show>
        </div>
        <div class="flex flex-wrap justify-end gap-2">
          <Button onClick={() => tryIt(true)}>
            <Icon name="eraser" class="size-3.5" /> Dry run
          </Button>
          <Button onClick={() => tryIt(false)}>
            <Icon name="play" class="size-3.5" /> Run once
          </Button>
          <Button variant="primary" onClick={save} disabled={!dirty()}>
            Save
          </Button>
        </div>
      </div>
      <RunView runId={watch()} title={`Try ${props.name}`} onClose={() => setWatch(null)} />
    </Modal>
  );
}
