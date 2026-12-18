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

  // edit mode: hide a tile, it's gone after Done
  await page.getByRole("button", { name: "Edit" }).click();
  await page.locator(".card", { hasText: "pigeon" }).getByRole("button", { name: "Hide" }).click();
  await page.getByRole("button", { name: "Done" }).click();
  await expect(page.locator(".card", { hasText: "pigeon" })).toHaveCount(0);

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
