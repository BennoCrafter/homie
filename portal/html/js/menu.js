/**
 * Styled dropdown for a native <select>: the select stays in the page (hidden) and keeps the value, so
 * forms and `change` listeners work as before; a button shows the choice and opens a searchable list.
 * `icon(value)` returns HTML shown in front of each option.
 */
import { $, escapeHtml } from "./util.js";

const SEARCH_FROM = 8; // options; fewer don't need a search field

export function enhanceSelect(select, { icon = () => "" } = {}) {
  select.hidden = true;
  const button = document.createElement("button");
  button.type = "button";
  button.className = "menu-button";
  button.setAttribute("aria-haspopup", "listbox");
  if (select.getAttribute("aria-label")) button.setAttribute("aria-label", select.getAttribute("aria-label"));
  const menu = document.createElement("div");
  menu.className = "menu";
  menu.popover = "auto";
  menu.innerHTML = `<input type="search" placeholder="Search" aria-label="Search"><ul role="listbox"></ul>`;
  select.after(button, menu);

  const options = () => [...select.options].map((option) => ({ value: option.value, label: option.textContent }));
  const label = () => {
    const option = select.selectedOptions[0];
    button.innerHTML = `${option ? icon(option.value) : ""}<span>${escapeHtml(option?.textContent || "")}</span>${CHEVRON}`;
  };
  const list = () => {
    const words = $("input", menu).value.toLowerCase();
    $("ul", menu).innerHTML = options()
      .filter((option) => option.label.toLowerCase().includes(words))
      .map(
        (option) => `
        <li role="option" tabindex="-1" data-value="${escapeHtml(option.value)}" aria-selected="${option.value === select.value}">
          ${icon(option.value)}<span>${escapeHtml(option.label)}</span>
        </li>`,
      )
      .join("");
  };
  const pick = (value) => {
    menu.hidePopover();
    if (value === select.value) return;
    select.value = value;
    label();
    select.dispatchEvent(new Event("change", { bubbles: true }));
  };

  button.addEventListener("click", () => {
    const { left, right, top, bottom, width } = button.getBoundingClientRect();
    menu.style.minWidth = `${width}px`;
    $("input", menu).value = "";
    $("input", menu).hidden = select.options.length < SEARCH_FROM;
    list();
    menu.showPopover();
    // Below the button, or above it when there's no room; right-aligned when it would leave the window
    const below = bottom + 4 + menu.offsetHeight <= innerHeight || top < innerHeight / 2;
    menu.style.top = `${below ? bottom + 4 : top - 4 - menu.offsetHeight}px`;
    menu.style.left = `${left + menu.offsetWidth > innerWidth - 8 ? right - menu.offsetWidth : left}px`;
    ($("input", menu).hidden ? $("[aria-selected=true]", menu) || $("li", menu) : $("input", menu))?.focus();
  });
  $("input", menu).addEventListener("input", list);
  menu.addEventListener("click", ({ target }) => {
    const option = target.closest("li");
    if (option) pick(option.dataset.value);
  });
  menu.addEventListener("keydown", (event) => {
    const items = [...menu.querySelectorAll("li")];
    const at = items.indexOf(document.activeElement);
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      items[Math.min(items.length - 1, Math.max(0, at + (event.key === "ArrowDown" ? 1 : -1)))]?.focus();
    } else if (event.key === "Enter") {
      event.preventDefault();
      const option = at >= 0 ? items[at] : items[0];
      if (option) pick(option.dataset.value);
    }
  });
  // Scrolling would leave the list floating away from its button
  window.addEventListener("scroll", () => menu.hidePopover(), { passive: true });
  // The page rebuilds the options and sets the value itself; keep the button in step
  new MutationObserver(label).observe(select, { childList: true });
  select.addEventListener("change", label);
  label();
}

const CHEVRON = `<svg class="chevron" viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>`;
