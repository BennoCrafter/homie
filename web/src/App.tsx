// The shell with the page for the current path. Guests see the dashboard (and the chat); the rest needs a login.
import { createSignal, Match, onSettled, Show, Switch } from "solid-js";
import { Shell } from "./components/Shell";
import { ConfirmHost } from "./components/ui/confirm";
import { ToastHost } from "./components/ui/toast";
import { loginNeeded, setLoginNeeded } from "./lib/api";
import { connect } from "./lib/live";
import { navigate, path } from "./lib/router";
import { AutomationsPage } from "./pages/Automations";
import { BackupsPage } from "./pages/Backups";
import { Dashboard } from "./pages/Dashboard";
import { HostPage } from "./pages/Host";
import { Login } from "./pages/Login";
import { SettingsPage } from "./pages/Settings";
import { StackPage } from "./pages/Stack";
import { StacksPage } from "./pages/Stacks";
import { applyTheme } from "./state/appearance";
import { loadDashboard } from "./state/dashboard";
import { isAdmin, isUser, loadMe, me } from "./state/me";

export function App() {
  const [ready, setReady] = createSignal(false);

  onSettled(() => {
    applyTheme();
    loadDashboard();
    loadMe()
      .then(() => connect())
      .finally(() => setReady(true));
  });

  const page = () => "/" + (path().split("/")[1] ?? "");
  const loggedIn = async () => {
    setLoginNeeded(false);
    await loadMe();
    connect(); // the stream shows more after a login
    if (path() === "/login") navigate("/");
  };
  // a page this viewer may not see shows the login in its place
  const allowed = () => page() === "/" || (page() === "/settings" ? isAdmin() : isUser());

  return (
    <Show when={ready()}>
      <Show when={!me().setup_needed} fallback={<Login first onDone={loggedIn} />}>
        <Shell>
          <Show when={page() !== "/login" && allowed() && !loginNeeded()} fallback={<Login first={false} onDone={loggedIn} />}>
            {/* keyed on the page, so each one fades in */}
            <Show keyed when={page()}>
              <div class="page-in">
                <Switch fallback={<p class="text-muted">Nothing here.</p>}>
                  <Match when={page() === "/"}>
                    <Dashboard />
                  </Match>
                  <Match when={path().startsWith("/stacks/")}>
                    <StackPage name={decodeURIComponent(path().split("/")[2])} service={decodeURIComponent(path().split("/")[3] ?? "")} />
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
              </div>
            </Show>
          </Show>
        </Shell>
      </Show>
      <ToastHost />
      <ConfirmHost />
    </Show>
  );
}
