import { createSignal } from "solid-js";
import { api, type SettingsView } from "../lib/api";

/** Server-side settings; reloaded after every save. */
export const [settings, setSettings] = createSignal<SettingsView | null>(null);

export const loadSettings = async () => setSettings(await api.settings());

export const pluginsOf = (kind: string) => settings()?.plugins.filter((p) => p.kind === kind) ?? [];
