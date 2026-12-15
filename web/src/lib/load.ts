// Fetch into a signal, again whenever `key` changes (Solid 2 has no createResource).
import { createEffect, createSignal } from "solid-js";
import { toast } from "../components/ui/toast";

export function load<T, K = true>(fetcher: (key: K) => Promise<T>, key: () => K = () => true as K) {
  const [value, setValue] = createSignal<T | undefined>(undefined);
  createEffect(key, (k) => {
    fetcher(k)
      .then((v) => setValue(() => v))
      .catch((e) => toast((e as Error).message, "error"));
  });
  return value;
}
