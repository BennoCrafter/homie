// Who is looking: a guest (dashboard and chat), a user (also stacks, logs, stats), or an admin (everything).
import { createSignal } from "solid-js";
import { api, type AuthState } from "../lib/api";

export const [me, setMe] = createSignal<AuthState>({ name: "", role: "guest", setup_needed: false });
export const isUser = () => me().role !== "guest";
export const isAdmin = () => me().role === "admin";
export const loadMe = async () => setMe(await api.auth());
