// The dashboard's heading, extra links and layout (open to guests). The sidebar shows its logo too.
import { createSignal } from "solid-js";
import { api, type Dashboard } from "../lib/api";

export const [dashboard, setDashboard] = createSignal<Dashboard | null>(null);
export const loadDashboard = async () => setDashboard(await api.dashboard());
export const look = () => (dashboard()?.appearance ?? {}) as { title?: string; subtitle?: string; logo?: string };
