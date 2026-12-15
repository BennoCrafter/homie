// Calls to homie's API. The shapes come from the server's models: lib/schema.ts (`pnpm gen`).
import { createSignal } from "solid-js";
import type * as S from "./schema";

export type * from "./schema";

/** True once the API answered 401: the app then shows the login page. */
export const [loginNeeded, setLoginNeeded] = createSignal(false);

async function call<T>(path: string, method = "GET", body?: unknown): Promise<T> {
  const r = await fetch(`/api${path}`, {
    method,
    headers: body === undefined ? {} : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (r.status === 401 && !path.startsWith("/auth")) setLoginNeeded(true); // a session that ran out: log in again
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(typeof data.detail === "string" ? data.detail : r.statusText);
  return data as T;
}

const put = <T>(path: string, body: unknown) => call<T>(path, "PUT", body);
const post = <T>(path: string, body: unknown = {}) => call<T>(path, "POST", body);

export const api = {
  auth: () => call<S.AuthState>("/auth"),
  setup: (name: string, password: string) => post<S.AuthState>("/auth/setup", { name, password }),
  login: (name: string, password: string) => post<S.AuthState>("/auth/login", { name, password }),
  dashboard: () => call<S.Dashboard>("/dashboard"),
  saveLayout: (layout: S.Layout) => put<S.Layout>("/settings/layout", layout),
  updateAll: () => post("/stacks/update-all"),
  users: () => call<S.User[]>("/users"),
  saveUser: (u: S.UserIn) => put<S.User[]>("/users", u),
  deleteUser: (name: string) => call<S.User[]>(`/users/${name}`, "DELETE"),
  restartMac: () => post("/host/restart"),
  logout: () => post<S.AuthState>("/auth/logout"),

  settings: () => call<S.SettingsView>("/settings"),
  saveSection: (name: string, values: Record<string, unknown>) => put<S.SettingsView>(`/settings/sections/${name}`, values),
  saveChannels: (channels: S.Channel[]) => put<S.SettingsView>("/settings/channels", channels),
  saveAppearance: (appearance: Record<string, unknown>) => put<S.SettingsView>("/settings/appearance", appearance),
  saveLinks: (links: S.DashboardLink[]) => put<S.SettingsView>("/settings/links", links),
  test: (draft: S.Draft) => post<{ message: string }>("/settings/test", draft),

  stacks: () => call<S.Stack[]>("/stacks"),
  checkAll: () => post("/stacks/check"),
  check: (stack: string) => post(`/stacks/${stack}/check`),
  act: (target: string, action: Action) => post(`/stacks/${target}/do/${action}`),
  saveStack: (stack: string, s: Partial<S.StackSettings>) => put<S.Stack[]>(`/stacks/${stack}/settings`, s),
  logsUrl: (target: string, tail = 300) => `/api/stacks/${target}/logs?tail=${tail}`,
  run: (id: number) => call<S.Run>(`/runs/${id}`),
  stopRun: (id: number) => post(`/runs/${id}/stop`),

  automations: () => call<S.Automation[]>("/automations"),
  saveAutomation: (a: S.AutomationIn) => put<S.Automation[]>("/automations", a),
  deleteAutomation: (id: string) => call<S.Automation[]>(`/automations/${id}`, "DELETE"),
  runAutomation: (id: string, dry = false) => post(`/automations/${id}/run${dry ? "?dry=true" : ""}`),

  codeFiles: () => call<S.CodeFile[]>("/automations/code"),
  readCode: (name: string) => call<S.Source>(`/automations/code/${name}`),
  saveCode: (name: string, source: string) => put<S.CodeFile[]>(`/automations/code/${name}`, { source }),
  deleteCode: (name: string) => call<S.CodeFile[]>(`/automations/code/${name}`, "DELETE"),
  tryCode: (name: string, dry: boolean) => post<{ target: string }>(`/automations/code/${name}/try?dry=${dry}`),

  chats: () => call<S.ChatInfo[]>("/chats"),
  chat: (id: string) => call<S.ChatView>(`/chats/${id}`),
  newChat: (text: string, context: S.ContextItem[]) => post<S.ChatView>("/chats", { text, context }),
  sendChat: (id: string, text: string, context: S.ContextItem[]) => post<S.ChatView>(`/chats/${id}/messages`, { text, context }),
  stopChat: (id: string) => post(`/chats/${id}/stop`),
  deleteChat: (id: string) => call<S.ChatInfo[]>(`/chats/${id}`, "DELETE"),

  checks: () => call<S.Check[]>("/host/checks"),
  history: (hours: number) => call<S.Sample[]>(`/host/history?hours=${hours}`),
  backups: () => call<S.Backups>("/backups"),
};

export type Action = "start" | "stop" | "restart" | "update" | "down";
