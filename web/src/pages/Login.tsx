import { createSignal } from "solid-js";
import { Button } from "../components/ui/Button";
import { Field } from "../components/ui/Field";
import { api } from "../lib/api";

/** Log in, or on the very first visit: make the admin account. */
export function Login(props: { first: boolean; onDone: () => void }) {
  const [error, setError] = createSignal("");
  const [busy, setBusy] = createSignal(false);

  const submit = async (e: SubmitEvent) => {
    e.preventDefault();
    // read from the form, not from input events: Safari's autofill fills the fields without firing any
    const form = new FormData(e.currentTarget as HTMLFormElement);
    const name = String(form.get("name") ?? "");
    const password = String(form.get("password") ?? "");
    if (!name || !password) return setError("Enter your name and password");
    setBusy(true);
    setError("");
    try {
      await (props.first ? api.setup(name, password) : api.login(name, password));
      props.onDone();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div class="flex min-h-[70dvh] items-center justify-center p-4">
      <form onSubmit={submit} class="card page-in flex w-[min(360px,100%)] flex-col gap-4 p-6">
        <div class="flex items-center gap-2 text-xl font-extrabold tracking-tight">
          <img src="/favicon.svg" alt="" class="size-8" /> {props.first ? "Welcome to homie" : "Log in"}
        </div>
        {props.first && <p class="text-sm text-muted">Make the admin account. Admins can change everything; you can add users later.</p>}
        <Field label="Name" name="name" autocomplete="username" autofocus />
        <Field
          label="Password"
          hint={props.first ? "At least 8 characters." : undefined}
          name="password"
          type="password"
          autocomplete={props.first ? "new-password" : "current-password"}
        />
        {error() && <p class="text-sm text-danger">{error()}</p>}
        <Button type="submit" variant="primary" disabled={busy()}>
          {props.first ? "Make the account" : "Log in"}
        </Button>
      </form>
    </div>
  );
}
