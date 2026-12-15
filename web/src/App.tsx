// Login first, then the shell with the page for the current path.
import { createSignal, Match, onSettled, Show, Switch } from "solid-js";
import { Shell } from "./components/Shell";
import { ConfirmHost } from "./components/ui/confirm";
import { ToastHost } from "./components/ui/toast";
import { api, loginNeeded, setLoginNeeded } from "./lib/api";
import { connect } from "./lib/live";
import { path } from "./lib/router";
import { AutomationsPage } from "./pages/Automations";
import { BackupsPage } from "./pages/Backups";
import { Dashboard } from "./pages/Dashboard";
import { HostPage } from "./pages/Host";
import { Login } from "./pages/Login";
import { SettingsPage } from "./pages/Settings";
import { StackPage } from "./pages/Stack";
import { StacksPage } from "./pages/Stacks";
import { applyTheme } from "./state/appearance";

export function App() {
  const [checked, setChecked] = createSignal(false);
  const [passwordSet, setPasswordSet] = createSignal(true);

  onSettled(() => {
    applyTheme();
    api
      .auth()
      .then((a) => {
        setPasswordSet(a.password_set);
        setLoginNeeded(!a.logged_in);
        if (a.logged_in) connect();
      })
      .finally(() => setChecked(true));
  });

  const page = () => "/" + (path().split("/")[1] ?? "");

  return (
    <Show when={checked()}>
      <Show
        when={!loginNeeded()}
        fallback={
          <Login
            first={!passwordSet()}
            onDone={() => {
              setLoginNeeded(false);
              connect();
            }}
          />
        }
      >
        <Shell>
          <Switch fallback={<p class="text-muted">Nothing here.</p>}>
            <Match when={page() === "/"}>
              <Dashboard />
            </Match>
            <Match when={path().startsWith("/stacks/")}>
              <StackPage name={decodeURIComponent(path().split("/")[2])} />
            </Match>
            <Match when={page() === "/stacks"}>
              <StacksPage />
            </Match>
            <Match when={page() === "/automations"}>
              <AutomationsPage />
            </Match>
            <Match when={page() === "/backups"}>
              <BackupsPage />
            </Match>
            <Match when={page() === "/host"}>
              <HostPage />
            </Match>
            <Match when={page() === "/settings"}>
              <SettingsPage />
            </Match>
          </Switch>
        </Shell>
      </Show>
      <ToastHost />
      <ConfirmHost />
    </Show>
  );
}
