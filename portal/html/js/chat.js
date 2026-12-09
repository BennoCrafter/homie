/**
 * /admin#chat/<id>: talk to Claude Code running on the server (`homie chat-server`, reached through
 * /api/chat/ on the portal). Conversations are listed on the left; the open one is polled for new
 * entries while Claude works, with the text it is writing shown as it comes. Tool calls fold into
 * steps that show their input and result. Pasted images are uploaded to the conversation and their
 * paths sent along, so Claude can read them.
 */
import { ask } from "./confirm.js";
import { lucideGlyph } from "./icons.js";
import { markdown } from "./markdown.js";
import { $, escapeHtml } from "./util.js";

const POLL_RUNNING_MS = 700;
const POLL_IDLE_MS = 5000;
// The input field a tool step shows in its one-line summary
const TOOL_SUMMARY_KEYS = ["command", "file_path", "path", "pattern", "url", "description", "prompt"];
const TOOL_GLYPHS = { Bash: "terminal", Read: "file-text", Write: "file-plus", Edit: "pencil", MultiEdit: "pencil", Grep: "search", Glob: "folder-search", WebFetch: "globe", WebSearch: "globe", Task: "bot", TodoWrite: "list-checks" };
const SUGGESTIONS = ["Are all apps healthy?", "How much disk space is left?", "Show the last errors in the Jellyfin log", "Which apps have updates?"];

let chatId = ""; // conversation shown
let seen = 0; // entries of it already rendered
let running = false;
let images = []; // pasted image names waiting to be sent
let pollTimer = null;
let installed = false;

export async function showChat(id) {
  if (!installed) install();
  const list = await loadList();
  if (!id && list[0]) return location.replace(`#chat/${list[0].id}`);
  id = id === "new" ? "" : id;
  if (id !== chatId || !id) open(id);
  else poll(); // back from another section
}

function open(id) {
  chatId = id;
  seen = 0;
  images = [];
  renderImages();
  $("#chat-messages").innerHTML = id ? "" : `
    <div class="chat-empty">
      <h2>What should Claude do on the server?</h2>
      <p class="muted">Check an app, read logs, add a service, update homie.</p>
      <div class="chat-suggestions">${SUGGESTIONS.map((text) => `<button type="button" data-suggest="${escapeHtml(text)}">${escapeHtml(text)}</button>`).join("")}</div>
    </div>`;
  for (const link of document.querySelectorAll("#chat-list a")) link.classList.toggle("active", link.dataset.chat === id);
  setRunning(false);
  poll();
  $("#chat-input").focus();
}

async function api(path, options = {}) {
  const response = await fetch(`api/chat${path}`, {
    cache: "no-store",
    ...options,
    headers: { "Content-Type": "application/json", "X-Portal": "1", ...options.headers },
  });
  if (response.status === 401) location.reload(); // session ended: show the login form
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || `HTTP ${response.status}`);
  return body;
}

async function loadList() {
  try {
    const { conversations } = await api("");
    $("#chat-list").innerHTML = conversations
      .map((chat) => `
        <a href="#chat/${chat.id}" data-chat="${chat.id}" class="${chat.id === chatId ? "active" : ""}">
          <span>${escapeHtml(chat.title || "New chat")}</span>
          ${chat.running ? `<span class="chat-dot" title="working"></span>` : ""}
          <button type="button" class="small" data-delete-chat="${chat.id}" aria-label="Delete">${lucideGlyph("x")}</button>
        </a>`)
      .join("");
    return conversations;
  } catch (error) {
    showError(error.message);
    return [];
  }
}

async function poll() {
  clearTimeout(pollTimer);
  const id = chatId;
  if (!id || document.querySelector("[data-section=chat]").hidden) return;
  try {
    const chat = await api(`/${id}?after=${seen}`);
    if (id !== chatId) return;
    const box = $("#chat-messages");
    const atBottom = box.scrollTop + box.clientHeight >= box.scrollHeight - 40;
    for (const entry of chat.messages) render(entry);
    seen = chat.total;
    $("#chat-partial")?.remove();
    if (chat.partial) box.insertAdjacentHTML("beforeend", `<div class="msg assistant streaming" id="chat-partial">${markdown(chat.partial)}</div>`);
    else if (chat.running) box.insertAdjacentHTML("beforeend", `<div class="msg typing" id="chat-partial"><span></span><span></span><span></span></div>`);
    if (atBottom || chat.messages.length) box.scrollTop = box.scrollHeight;
    $("#chat-model").value = chat.model || "sonnet";
    if (running && !chat.running) loadList(); // a title or the working dot changed
    setRunning(chat.running);
  } catch (error) {
    showError(error.message);
  }
  pollTimer = setTimeout(poll, running ? POLL_RUNNING_MS : POLL_IDLE_MS);
}

function render(entry) {
  const box = $("#chat-messages");
  if (entry.role === "user") {
    const pictures = (entry.images || []).map((name) => `<img src="${imageUrl(name)}" alt="">`).join("");
    box.insertAdjacentHTML("beforeend", `<div class="msg user">${pictures}${escapeHtml(entry.text)}</div>`);
  } else if (entry.role === "assistant") {
    box.insertAdjacentHTML("beforeend", `<div class="msg assistant">${markdown(entry.text)}</div>`);
  } else if (entry.role === "tool") {
    const key = TOOL_SUMMARY_KEYS.find((name) => typeof entry.input?.[name] === "string");
    box.insertAdjacentHTML("beforeend", `
      <details class="msg tool" data-tool="${escapeHtml(entry.id)}">
        <summary>${lucideGlyph(TOOL_GLYPHS[entry.name] || "wrench")}<b>${escapeHtml(entry.name)}</b> <span>${escapeHtml(key ? entry.input[key] : "")}</span>${lucideGlyph("chevron-right")}</summary>
        <pre>${escapeHtml(JSON.stringify(entry.input, null, 2))}</pre>
      </details>`);
  } else if (entry.role === "tool_result") {
    const step = [...box.querySelectorAll("details.tool")].find((element) => element.dataset.tool === entry.id);
    step?.classList.toggle("failed", entry.error);
    step?.insertAdjacentHTML("beforeend", `<pre class="result">${escapeHtml(entry.content || "(no output)")}</pre>`);
  } else {
    box.insertAdjacentHTML("beforeend", `<div class="msg error">${escapeHtml(entry.text)}</div>`);
  }
}

function imageUrl(name) {
  return `data/chat/${encodeURIComponent(chatId)}/${encodeURIComponent(name)}`;
}

function showError(message) {
  $("#chat-messages").insertAdjacentHTML("beforeend", `<div class="msg error">${escapeHtml(message)}</div>`);
}

function setRunning(value) {
  running = value;
  $("#chat-send").hidden = value;
  $("#chat-stop").hidden = !value;
  $("#chat-state").textContent = value ? "Claude is working…" : "";
}

/** The message box grows with its text, up to a third of the window. */
function fitInput() {
  const input = $("#chat-input");
  input.style.height = "auto";
  input.style.height = `${Math.min(input.scrollHeight, innerHeight / 3)}px`;
}

/** The conversation to add to; a new one is made on the first message or image. */
async function ensureChat() {
  if (chatId) return chatId;
  const { id } = await api("", { method: "POST", body: JSON.stringify({ model: $("#chat-model").value }) });
  chatId = id;
  history.replaceState(null, "", `#chat/${id}`);
  await loadList();
  return id;
}

async function send() {
  const text = $("#chat-input").value.trim();
  if ((!text && !images.length) || running) return;
  try {
    const id = await ensureChat();
    await api(`/${id}/send`, { method: "POST", body: JSON.stringify({ text, images, model: $("#chat-model").value }) });
    $("#chat-input").value = "";
    fitInput();
    images = [];
    renderImages();
    setRunning(true);
    loadList();
    poll();
  } catch (error) {
    showError(error.message);
  }
}

async function paste(event) {
  const files = [...(event.clipboardData?.files || [])].filter((file) => file.type.startsWith("image/"));
  if (!files.length) return;
  event.preventDefault();
  try {
    const id = await ensureChat();
    for (const file of files) {
      const { name } = await api(`/${id}/image`, { method: "POST", headers: { "Content-Type": file.type }, body: file });
      images.push(name);
    }
  } catch (error) {
    showError(error.message);
  }
  renderImages();
}

function renderImages() {
  $("#chat-images").innerHTML = images
    .map((name) => `<span><img src="${imageUrl(name)}" alt=""><button type="button" class="small" data-unpaste="${escapeHtml(name)}" aria-label="Remove">${lucideGlyph("x")}</button></span>`)
    .join("");
}

function install() {
  installed = true;
  for (const element of document.querySelectorAll("[data-section=chat] [data-glyph]")) element.outerHTML = lucideGlyph(element.dataset.glyph);
  $("#chat-input").addEventListener("input", fitInput);
  $("#chat-messages").addEventListener("click", ({ target }) => {
    const text = target.closest("[data-suggest]")?.dataset.suggest;
    if (!text) return;
    $("#chat-input").value = text;
    send();
  });
  $("#chat-form").addEventListener("submit", (event) => {
    event.preventDefault();
    send();
  });
  $("#chat-input").addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      send();
    }
  });
  $("#chat-input").addEventListener("paste", paste);
  $("#chat-stop").addEventListener("click", () => api(`/${chatId}/stop`, { method: "POST" }).then(poll, (error) => showError(error.message)));
  $("#chat-new").addEventListener("click", () => {
    history.pushState(null, "", "#chat/new");
    open("");
  });
  $("#chat-images").addEventListener("click", ({ target }) => {
    const name = target.closest("[data-unpaste]")?.dataset.unpaste;
    images = images.filter((image) => image !== name);
    renderImages();
  });
  $("#chat-list").addEventListener("click", async (event) => {
    const id = event.target.closest("[data-delete-chat]")?.dataset.deleteChat;
    if (!id) return;
    event.preventDefault();
    if (!(await ask({ title: "Delete this conversation?", message: "Its messages and pasted images are removed.", confirm: "Delete", danger: true }))) return;
    await api(`/${id}/delete`, { method: "POST" }).catch((error) => showError(error.message));
    if (id === chatId) location.replace("#chat");
    else loadList();
  });
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) poll();
  });
}
