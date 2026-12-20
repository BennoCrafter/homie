import { expect, test } from "@playwright/test";

test("first admin, a stack's tab, an update, an automation run", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel("Name").fill("admin");
  await page.getByLabel("Password").fill("correct horse");
  await page.getByRole("button", { name: "Make the account" }).click();

  // dashboard: type anywhere to find a tile
  await expect(page.getByText("jellyfin", { exact: true }).first()).toBeVisible();
  await page.keyboard.type("jelly");
  await expect(page.getByText("Enter opens · Esc clears")).toBeVisible();
  await expect(page.locator(".is-first")).toContainText("jellyfin");
  await page.keyboard.press("Escape");

  // edit mode: tap a card for its editor, remove it; it's gone after Done
  await page.getByRole("button", { name: "Edit" }).click();
  await page.locator("[data-card]", { hasText: "pigeon" }).click();
  await page.getByRole("button", { name: "Remove" }).click();
  await page.getByRole("button", { name: "Done" }).click();
  await expect(page.locator("[data-card]", { hasText: "pigeon" })).toHaveCount(0);

  // the service's own tab: update it
  await page.goto("/stacks/jellyfin/jellyfin");
  const update = page.getByRole("button", { name: "Update to 12.5" });
  await expect(update).toBeVisible({ timeout: 15_000 }); // the first check runs on start
  await update.click();
  await expect(page.getByText("this one")).toBeVisible({ timeout: 15_000 });

  // automations: the built-in ones are there and run
  await page.goto("/automations");
  await page.getByRole("button", { name: "Run Check for updates now" }).click();
  await expect(page.getByText(/ok · /).first()).toBeVisible({ timeout: 15_000 });
});

test("a guest sees the dashboard, not the stacks", async ({ browser }) => {
  const page = await (await browser.newContext()).newPage();
  await page.goto("/");
  await expect(page.getByRole("link", { name: "Log in" }).first()).toBeVisible();
  await expect(page.getByRole("link", { name: "Stacks" })).toHaveCount(0);
  await page.goto("/stacks");
  await expect(page.getByRole("button", { name: "Log in" })).toBeVisible();
});

test("autofilled fields log in (Safari fires no input events)", async ({ browser }) => {
  const page = await (await browser.newContext()).newPage();
  await page.goto("/login");
  await page.getByLabel("Password").waitFor();
  await page.evaluate(() => {
    (document.querySelector('input[name="name"]') as HTMLInputElement).value = "admin";
    (document.querySelector('input[name="password"]') as HTMLInputElement).value = "correct horse";
  });
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page.getByRole("link", { name: "Stacks" })).toBeVisible();
});

async function login(page: import("@playwright/test").Page) {
  page.on("pageerror", (e) => { throw e; });
  await page.goto("/login");
  await page.getByLabel("Name").fill("admin");
  await page.getByLabel("Password").fill("correct horse");
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page.getByRole("button", { name: "Log in" })).toHaveCount(0);
}

test("dashboard: a group, a link, a widget, a service card, moved by dragging", async ({ browser }) => {
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 1600 } })).newPage(); // both ends of the drag on screen
  await login(page);
  await page.goto("/");
  await page.getByRole("button", { name: "Edit" }).click();

  // a group through the custom prompt, not the browser's
  await page.getByRole("button", { name: "Group", exact: true }).click();
  await page.getByRole("alertdialog").getByLabel("Name").fill("Network");
  await page.getByRole("button", { name: "Add group" }).click();
  await expect(page.getByRole("heading", { name: "Network" })).toBeVisible();

  // a link and a widget from the + modal, into the new group
  await page.getByRole("button", { name: "Add", exact: true }).click();
  const add = page.getByRole("dialog");
  await add.getByRole("tab", { name: "Link" }).click();
  await add.getByLabel("Name", { exact: true }).fill("Router");
  await add.getByLabel("URL", { exact: true }).fill("http://192.168.178.1");
  await add.getByRole("button", { name: "Add link" }).click();
  await add.getByRole("tab", { name: "Widgets" }).click();
  await add.locator("li", { hasText: /^Updates/ }).getByRole("button", { name: "Add" }).click();
  await add.getByRole("button", { name: "Close" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0); // its overlay would catch the drop
  const network = page.locator("section", { has: page.getByRole("heading", { name: "Network" }) });
  await expect(network.locator("[data-card]", { hasText: "Router" })).toBeVisible();
  await expect(network.locator("[data-card]", { hasText: "Updates" })).toBeVisible();

  // drag jellyfin onto the Router card: it moves into that group
  const from = await page.locator("[data-card]", { hasText: "jellyfin" }).first().boundingBox();
  const to = await network.locator("[data-card]", { hasText: "Router" }).boundingBox();
  await page.mouse.move(from!.x + 20, from!.y + 20);
  await page.mouse.down();
  await page.mouse.move(from!.x + 60, from!.y + 60, { steps: 5 });
  await page.mouse.move(to!.x + 20, to!.y + 20, { steps: 10 });
  await page.mouse.up();
  await expect(network.locator("[data-card]", { hasText: "jellyfin" })).toBeVisible();
  await page.getByRole("button", { name: "Done" }).click();

  // after a reload it's all still there
  await page.reload();
  await expect(network.locator("[data-card]", { hasText: "jellyfin" })).toBeVisible();

  // the 1.x tiles as the other style, and back
  await page.getByRole("button", { name: "Edit" }).click();
  await page.getByRole("button", { name: "Apps" }).click();
  await page.getByRole("option", { name: "Cards" }).click();
  await expect(network.locator("[data-card] .card", { hasText: "jellyfin" })).toBeVisible();
  await page.getByRole("button", { name: "Cards" }).click();
  await page.getByRole("option", { name: "Apps" }).click();
  await page.getByRole("button", { name: "Done" }).click();

  // a single web UI of a stack as its own card, from the stack page
  await page.goto("/stacks/media-stack");
  await page.getByRole("button", { name: "Dashboard" }).first().click();
  await page.goto("/");
  await expect(page.locator("[data-card]", { hasText: "gluetun" }).first()).toBeVisible();
});

test("dashboard on a phone: long press starts editing, a tap opens the editor", async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true });
  const page = await context.newPage();
  await login(page);
  await page.goto("/");
  const card = page.locator("[data-card]").first();
  await card.scrollIntoViewIfNeeded();
  const box = await card.boundingBox();
  await page.mouse.move(box!.x + 20, box!.y + 20);
  await page.mouse.down();
  await page.waitForTimeout(700);
  await page.mouse.up();
  await expect(page.getByRole("button", { name: "Done" })).toBeVisible();
  await card.click();
  await expect(page.getByRole("dialog")).toContainText("Size");
});

test("chat on a phone: the field doesn't make iOS zoom, the sheet fits the screen", async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 375, height: 667 }, hasTouch: true });
  const page = await context.newPage();
  await login(page);
  await page.getByRole("button", { name: "Ask Claude (⌘K)" }).click();
  const field = page.getByPlaceholder("Ask Claude…");
  expect(await field.evaluate((e) => getComputedStyle(e).fontSize)).toBe("16px");
  const edges = async () => {
    const b = (await page.getByRole("dialog").boundingBox())!;
    return [b.x + b.width, b.y + b.height];
  };
  await expect.poll(edges).toEqual([375, 667]); // once it has slid in
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
});
