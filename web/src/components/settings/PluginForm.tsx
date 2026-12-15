// A plugin's options as a form: the field for each option follows its default's type.
import { For, Show } from "solid-js";
import type { OptionInfo, PluginInfo } from "../../lib/api";
import { inputClass } from "../ui/Field";
import { Select } from "../ui/Select";
import { Switch } from "../ui/Switch";

export type Values = Record<string, unknown>;

/** Does the option match a search? Label, hint and key count. */
export const matches = (o: OptionInfo, q: string) => !q || `${o.label} ${o.hint} ${o.key}`.toLowerCase().includes(q.toLowerCase());

export function PluginForm(props: { plugin: PluginInfo; values: Values; onChange: (key: string, value: unknown) => void; search?: string }) {
  const shown = () => props.plugin.options.filter((o) => matches(o, props.search ?? ""));
  return (
    <div class="flex flex-col gap-4">
      <For each={shown()}>{(o) => <OptionField option={o} values={props.values} onChange={props.onChange} />}</For>
    </div>
  );
}

function OptionField(props: { option: OptionInfo; values: Values; onChange: (key: string, value: unknown) => void }) {
  const o = props.option;
  const value = () => props.values[o.key];
  const saved = () => ((props.values.secrets_set as string[] | undefined) ?? []).includes(o.key);
  const label = (
    <span class="mb-1.5 block text-[13px] font-semibold">{o.label}</span>
  );
  const hint = () => o.hint && <span class="mt-1 block text-xs text-muted">{o.hint}</span>;

  if (typeof o.default === "boolean")
    return (
      <Switch checked={Boolean(value())} onChange={(v) => props.onChange(o.key, v)} hint={o.hint}>
        {o.label}
      </Switch>
    );
  if (Array.isArray(o.default) && o.choices.length)
    return (
      <fieldset>
        <legend class="mb-1.5 text-[13px] font-semibold">{o.label}</legend>
        <div class="grid gap-1 sm:grid-cols-2">
          <For each={o.choices}>
            {([v, l]) => (
              <label class="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  class="accent-[var(--primary)]"
                  checked={((value() as string[]) ?? []).includes(v)}
                  onChange={(e) => {
                    const now = ((value() as string[]) ?? []).filter((x) => x !== v);
                    props.onChange(o.key, e.currentTarget.checked ? [...now, v] : now);
                  }}
                />
                {l}
              </label>
            )}
          </For>
        </div>
        {hint()}
      </fieldset>
    );
  if (o.choices.length)
    return (
      <div>
        {label}
        <Select options={o.choices.map(([v, l]) => ({ value: v, label: l }))} value={String(value() ?? "")} onChange={(v) => props.onChange(o.key, v)} />
        {hint()}
      </div>
    );
  if (Array.isArray(o.default))
    return (
      <label class="block">
        {label}
        <textarea
          class={`${inputClass} min-h-20 font-mono text-[13px]`}
          value={((value() as string[]) ?? []).join("\n")}
          placeholder="one per line"
          onChange={(e) => props.onChange(o.key, e.currentTarget.value.split("\n").map((s) => s.trim()).filter(Boolean))}
        />
        {hint()}
      </label>
    );
  return (
    <label class="block">
      {label}
      <input
        class={inputClass}
        type={o.secret ? "password" : typeof o.default === "number" ? "number" : "text"}
        min={o.min ?? undefined}
        max={o.max ?? undefined}
        value={String(value() ?? "")}
        placeholder={o.secret && saved() ? "•••••••• saved, type to replace" : o.placeholder}
        autocomplete="off"
        onInput={(e) => props.onChange(o.key, typeof o.default === "number" ? Number(e.currentTarget.value) : e.currentTarget.value)}
      />
      <Show when={hint()}>{hint()}</Show>
    </label>
  );
}
