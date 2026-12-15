import { createSignal } from "solid-js";
import { Button } from "../components/ui/Button";
import { Field } from "../components/ui/Field";
import { api } from "../lib/api";

/** The login, or on the very first visit: choose the password. */
export function Login(props: { first: boolean; onDone: () => void }) {
  const [password, setPassword] = createSignal("");
  const [error, setError] = createSignal("");
  const [busy, setBusy] = createSignal(false);

  const submit = async (e: SubmitEvent) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await (props.first ? api.setup(password()) : api.login(password()));
      props.onDone();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div class="flex min-h-dvh items-center justify-center p-4">
      <form onSubmit={submit} class="card w-[min(360px,100%)] p-6">
        <div class="mb-5 flex items-center gap-2 text-xl font-extrabold tracking-tight">
          <img src="/favicon.svg" alt="" class="size-7" /> homie
        </div>
        <Field
          label={props.first ? "Choose a password for the portal" : "Password"}
          hint={props.first ? "At least 8 characters. It protects every page and button." : undefined}
          type="password"
          autocomplete={props.first ? "new-password" : "current-password"}
          value={password()}
          onInput={(e) => setPassword(e.currentTarget.value)}
          autofocus
        />
        {error() && <p class="mt-2 text-sm text-danger">{error()}</p>}
        <Button type="submit" variant="primary" class="mt-4 w-full" disabled={busy() || !password()}>
          {props.first ? "Set password" : "Log in"}
        </Button>
      </form>
    </div>
  );
}
