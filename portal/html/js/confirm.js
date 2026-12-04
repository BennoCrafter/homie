/**
 * Styled stand-ins for confirm() and alert(). ask() resolves true when the confirm button was pressed;
 * without `confirm` it's a notice with just an OK button.
 */
import { $, escapeHtml } from "./util.js";

const dialog = document.createElement("dialog");
dialog.className = "confirm-dialog";
document.body.append(dialog);

let resolve = () => {};

export function ask({ title, message = "", confirm = "", danger = false }) {
  dialog.innerHTML = `
    <form method="dialog">
      <h2>${escapeHtml(title)}</h2>
      ${message ? `<p class="muted">${escapeHtml(message)}</p>` : ""}
      <div class="dialog-actions">
        <span class="spacer"></span>
        ${confirm ? `<button value="cancel">Cancel</button>` : ""}
        <button value="ok" class="${danger ? "danger-solid" : "primary"}">${escapeHtml(confirm || "OK")}</button>
      </div>
    </form>`;
  resolve(false); // a dialog still open from before counts as cancelled
  dialog.returnValue = "";
  dialog.showModal();
  $("button[value=ok]", dialog).focus();
  return new Promise((done) => (resolve = done));
}

dialog.addEventListener("close", () => resolve(dialog.returnValue === "ok"));
