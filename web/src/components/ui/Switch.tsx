import { Switch as K } from "@kobalte/core/switch";
import type { JSX } from "@solidjs/web";

export function Switch(props: { checked: boolean; onChange: (checked: boolean) => void; children: JSX.Element; hint?: string; disabled?: boolean }) {
  return (
    <K class="flex items-center justify-between gap-4 py-1.5" checked={props.checked} onChange={props.onChange} disabled={props.disabled}>
      <div>
        <K.Label class="text-sm">{props.children}</K.Label>
        {props.hint && <K.Description class="text-xs text-muted">{props.hint}</K.Description>}
      </div>
      <K.Input class="peer" />
      <K.Control class="relative h-5 w-9 shrink-0 cursor-pointer rounded-full bg-line transition-colors peer-focus-visible:outline-2 peer-focus-visible:outline-primary data-[checked]:bg-primary">
        <K.Thumb class="absolute top-0.5 left-0.5 size-4 rounded-full bg-white shadow transition-transform data-[checked]:translate-x-4" />
      </K.Control>
    </K>
  );
}
