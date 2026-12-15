// Make or change an automation: when (trigger), what (action), who hears about it (outputs).
import { createEffect, createSignal, createStore, For, Show, snapshot } from "solid-js";
import type { Automation, AutomationIn } from "../../lib/api";
import { api } from "../../lib/api";
import { pluginsOf, settings } from "../../state/settings";
import { PluginForm } from "../settings/PluginForm";
import { Button } from "../ui/Button";
import { Field } from "../ui/Field";
import { Modal } from "../ui/Modal";
import { Select } from "../ui/Select";
import { toast } from "../ui/toast";

const BLANK: AutomationIn = {
  id: "",
  name: "",
  enabled: true,
  trigger: { type: "schedule", options: { when: "03:00" } },
  action: { type: "message", options: {} },
  outputs: null,
  notify_on: "failure",
  timeout_min: 60,
};

export function Editor(props: { automation: Automation | "new" | null; onClose: () => void; onSaved: (list: Automation[]) => void }) {
  const [draft, setDraft] = createStore<AutomationIn>(structuredClone(BLANK));
  const [busy, setBusy] = createSignal(false);
  const open = () => props.automation !== null;

  // a new automation, or a copy of the one to edit, each time the editor opens
  createEffect(
    () => props.automation,
    (a) => setDraft(() => structuredClone(a && a !== "new" ? snapshot(a) : BLANK) as AutomationIn),
  );

  const triggers = () => pluginsOf("trigger");
  const actions = () => pluginsOf("action");
  const plugin = (kind: "trigger" | "action") => pluginsOf(kind).find((p) => p.name === draft[kind].type);
  const outputsMode = () => (draft.outputs === null || draft.outputs === undefined ? "all" : draft.outputs.length ? "some" : "none");

  const save = async () => {
    setBusy(true);
    try {
      props.onSaved(await api.saveAutomation(snapshot(draft)));
      toast("Saved", "ok");
      props.onClose();
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open()}
      onOpenChange={(o) => !o && props.onClose()}
      title={props.automation === "new" ? "New automation" : "Edit automation"}
      side="right"
      width={520}
    >
      <Show when={open()}>
        <div class="flex flex-1 flex-col gap-5 overflow-y-auto px-5 pb-5">
          <Field label="Name" value={draft.name} placeholder={plugin("action")?.label} onInput={(e) => setDraft((d) => { d.name = e.currentTarget.value; })} />

          <section class="flex flex-col gap-3">
            <h3 class="text-xs font-bold tracking-wide text-muted uppercase">When</h3>
            <Select
              options={triggers().map((p) => ({ value: p.name, label: p.label }))}
              value={draft.trigger.type}
              onChange={(v) => setDraft((d) => { d.trigger = { type: v, options: {} }; })}
            />
            <Show when={plugin("trigger")}>
              {(p) => (
                <>
                  <p class="text-xs text-muted">{p().description}</p>
                  <PluginForm plugin={p()} values={draft.trigger.options ?? {}} onChange={(k, v) => setDraft((d) => { (d.trigger.options ??= {})[k] = v; })} />
                </>
              )}
            </Show>
            <Show when={draft.trigger.type === "webhook" && draft.id}>
              <p class="rounded-lg bg-hover p-2 font-mono text-xs [overflow-wrap:anywhere]">POST {location.origin}/api/hooks/{draft.id}?token=…</p>
            </Show>
          </section>

          <section class="flex flex-col gap-3">
            <h3 class="text-xs font-bold tracking-wide text-muted uppercase">Do</h3>
            <Select
              options={actions().map((p) => ({ value: p.name, label: p.label }))}
              value={draft.action.type}
              onChange={(v) => setDraft((d) => { d.action = { type: v, options: {} }; })}
            />
            <Show when={plugin("action")}>
              {(p) => (
                <>
                  <p class="text-xs text-muted">{p().description}</p>
                  <PluginForm plugin={p()} values={draft.action.options ?? {}} onChange={(k, v) => setDraft((d) => { (d.action.options ??= {})[k] = v; })} />
                </>
              )}
            </Show>
          </section>

          <section class="flex flex-col gap-3">
            <h3 class="text-xs font-bold tracking-wide text-muted uppercase">Tell</h3>
            <Select
              options={[
                { value: "failure", label: "Only when it fails" },
                { value: "always", label: "After every run" },
                { value: "never", label: "Never" },
              ]}
              value={draft.notify_on ?? "failure"}
              onChange={(v) => setDraft((d) => { d.notify_on = v as AutomationIn["notify_on"]; })}
            />
            <Show when={draft.notify_on !== "never"}>
              <Select
                options={[
                  { value: "all", label: "Every channel" },
                  { value: "some", label: "These channels" },
                  { value: "none", label: "No channel (run list only)" },
                ]}
                value={outputsMode()}
                onChange={(v) => setDraft((d) => { d.outputs = v === "all" ? null : v === "some" ? (settings()?.channels.map((c) => c.id!) ?? []) : []; })}
              />
              <Show when={outputsMode() === "some"}>
                <div class="flex flex-col gap-1">
                  <For each={settings()?.channels ?? []}>
                    {(c) => (
                      <label class="flex items-center gap-2 text-sm">
                        <input
                          type="checkbox"
                          class="accent-[var(--primary)]"
                          checked={(draft.outputs ?? []).includes(c.id!)}
                          onChange={(e) => setDraft((d) => {
                            const rest = (d.outputs ?? []).filter((x) => x !== c.id);
                            d.outputs = e.currentTarget.checked ? [...rest, c.id!] : rest;
                          })}
                        />
                        {c.name}
                      </label>
                    )}
                  </For>
                </div>
              </Show>
              <Show when={!settings()?.channels.length}>
                <p class="text-xs text-warn">No channels yet: add one in Settings → Notification channels.</p>
              </Show>
            </Show>
            <Field
              label="Stop after (minutes)"
              type="number"
              min={1}
              value={String(draft.timeout_min ?? 60)}
              onInput={(e) => setDraft((d) => { d.timeout_min = Number(e.currentTarget.value) || 60; })}
            />
          </section>
        </div>
        <div class="flex justify-end gap-2 border-t border-line px-5 py-3">
          <Button onClick={props.onClose}>Cancel</Button>
          <Button variant="primary" onClick={save} disabled={busy()}>
            Save
          </Button>
        </div>
      </Show>
    </Modal>
  );
}
