import { api, type Action } from "../../lib/api";
import { confirm } from "../ui/confirm";
import { toast } from "../ui/toast";

const ASK: Partial<Record<Action, string>> = {
  stop: "It stays stopped until you start it again; the health checks won't alert about it.",
  down: "Its containers are removed (data in ~/srv/data stays).",
};

/** Start an action, asking first for the ones that take something away. Progress shows through the live runs. */
export async function act(target: string, action: Action) {
  if (ASK[action] && !(await confirm({ title: `${action[0].toUpperCase()}${action.slice(1)} ${target}?`, body: ASK[action]!, action: action, danger: true })))
    return;
  try {
    await api.act(target, action);
  } catch (e) {
    toast((e as Error).message, "error");
  }
}
