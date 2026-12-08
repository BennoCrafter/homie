/**
 * /admin without a session: set the admin password on the first visit, log in afterwards.
 * The server sets the session cookie; reloading then serves the real /admin.
 */
import { applyCachedTheme } from "./theme.js";
import { $ } from "./util.js";

applyCachedTheme({ full: false });

const { passwordSet } = await (await fetch("api/auth", { cache: "no-store" })).json();
if (!passwordSet) {
  $("#login-title").textContent = "Set the admin password";
  $("#login-help").textContent = "It protects /admin, the chat and every change. The dashboard and /status stay open.";
  $("#login-password").autocomplete = "new-password";
  $("#login-repeat").hidden = false;
  $("#login-repeat").required = true;
  $("#login-submit").textContent = "Set password";
}
$("#login-password").focus();

$("#login-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const password = $("#login-password").value;
  const error = $("#login-error");
  if (!passwordSet && password !== $("#login-repeat").value) {
    error.textContent = "The passwords don't match.";
    error.hidden = false;
    return;
  }
  $("#login-submit").disabled = true;
  const response = await fetch(passwordSet ? "api/auth/login" : "api/auth/setup", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Portal": "1" },
    body: JSON.stringify({ password }),
  }).catch(() => null);
  if (response?.ok) return location.reload();
  error.textContent = (await response?.json().catch(() => null))?.error || "The portal did not answer.";
  error.hidden = false;
  $("#login-submit").disabled = false;
  $("#login-password").select();
});
