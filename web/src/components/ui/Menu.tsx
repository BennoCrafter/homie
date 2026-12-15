// A "…" button with a list of actions.
import { DropdownMenu } from "@kobalte/core/dropdown-menu";
import { For } from "solid-js";
import { Icon, type IconName } from "./Icon";

export type MenuItem = { label: string; icon: IconName; onSelect: () => void; danger?: boolean; disabled?: boolean };

export function Menu(props: { items: MenuItem[]; label: string }) {
  return (
    <DropdownMenu gutter={4} placement="bottom-end">
      <DropdownMenu.Trigger class="cursor-pointer rounded-md p-1.5 text-muted hover:bg-hover hover:text-fg" aria-label={props.label}>
        <Icon name="more" />
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content class="anim-pop z-50 min-w-44 rounded-xl border border-line bg-panel p-1 shadow-card outline-none">
          <For each={props.items}>
            {(item) => (
              <DropdownMenu.Item
                disabled={item.disabled}
                onSelect={item.onSelect}
                class={`flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-sm outline-none data-[disabled]:opacity-50 data-[highlighted]:bg-hover ${item.danger ? "text-danger" : ""}`}
              >
                <Icon name={item.icon} class="size-3.5" /> {item.label}
              </DropdownMenu.Item>
            )}
          </For>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu>
  );
}
