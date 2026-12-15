import { Select as K } from "@kobalte/core/select";
import { Icon } from "./Icon";

export type SelectOption = { value: string; label: string };

/** A styled dropdown in place of the native <select>. */
export function Select(props: {
  label?: string;
  options: SelectOption[];
  value: string;
  onChange: (value: string) => void;
  class?: string;
}) {
  let trigger!: HTMLButtonElement;
  const selected = () => props.options.find((o) => o.value === props.value) ?? props.options[0];
  return (
    <K<SelectOption>
      class={props.class}
      options={props.options}
      optionValue="value"
      optionTextValue="label"
      value={selected()}
      placeholder={selected()?.label} // Kobalte shows no value for an option whose value is "" ("Any")
      onChange={(o) => o && props.onChange(o.value)}
      gutter={6}
      itemComponent={(item) => (
        <K.Item
          item={item.item}
          class="flex cursor-pointer items-center justify-between gap-3 rounded-md px-2.5 py-1.5 text-sm outline-none data-[highlighted]:bg-hover"
        >
          <K.ItemLabel>{item.item.rawValue.label}</K.ItemLabel>
          <K.ItemIndicator>
            <Icon name="check" class="size-3.5 text-primary" />
          </K.ItemIndicator>
        </K.Item>
      )}
    >
      {props.label && <K.Label class="mb-1.5 block text-[13px] text-muted">{props.label}</K.Label>}
      <K.Trigger ref={trigger} class="flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg border border-line bg-panel px-3 py-2 text-left text-sm hover:border-muted data-[expanded]:border-primary">
        <K.Value<SelectOption>>{(state) => state.selectedOption()?.label}</K.Value>
        <K.Icon>
          <Icon name="chevron" class="size-4 text-muted" />
        </K.Icon>
      </K.Trigger>
      <K.Portal>
        <K.Content
          // a click on the trigger of an open dropdown closes it instead of closing and reopening
          onPointerDownOutside={(e) => trigger.contains(e.target as Node) && e.preventDefault()}
          class="anim-pop z-50 min-w-[var(--kb-popper-anchor-width)] rounded-xl border border-line bg-panel p-1 shadow-card">
          <K.Listbox class="max-h-72 overflow-y-auto outline-none" />
        </K.Content>
      </K.Portal>
    </K>
  );
}
