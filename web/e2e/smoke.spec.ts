import { expect, test } from "@playwright/test";

test("first visit to an update and an automation run", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel("Choose a password for the portal").fill("correct horse");
  await page.getByRole("button", { name: "Set password" }).click();

  // dashboard: a tile per stack, media-stack with a link per web UI
  await expect(page.getByText("jellyfin", { exact: true })).toBeVisible();
  await expect(page.getByText("live")).toBeVisible();

  // a stack page: update the service with a newer version, watch it go
  await page.goto("/stacks/jellyfin");
  await expect(page.getByText("→ 12.5", { exact: true })).toBeVisible({ timeout: 15_000 }); // the first check runs on start
  await page.getByRole("button", { name: "Update", exact: true }).first().click();
  await expect(page.getByText("12.5", { exact: true })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText("→ 12.5", { exact: true })).toHaveCount(0);

  // automations: the built-in ones are there and run
  await page.goto("/automations");
  await expect(page.getByText("Back up apps", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Run Check for updates now" }).click();
  await expect(page.getByText(/ok · /).first()).toBeVisible({ timeout: 15_000 });
});
