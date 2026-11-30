import { expect, test } from "@playwright/test";

// OSS-62: the upstream sync changed the idle sleep from 5 to 3 minutes and the resize hint.
const shots = "e2e-results/screenshots";

test("machine details show the 3-minute auto sleep and the idle resize hint", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Details for side-quest" }).first().click();
  const sleep = page.getByText("Sleeps 3 min after agents finish; asleep is free");
  await expect(sleep).toBeVisible();
  await sleep.scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${shots}/machine-details-auto-sleep.png` });
  await page.locator("details.more summary").click();
  const resize = page.getByText("Restarts onto the new size now", { exact: true });
  await expect(resize).toBeVisible();
  await resize.scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${shots}/machine-details-resize.png` });
});

test("new machine shows the 3-minute sleep hint", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: /New machine/ }).first().click();
  await expect(page.getByText("Billed only while awake · sleeps 3 min after agents finish · resize anytime")).toBeVisible();
  await page.screenshot({ path: `${shots}/new-machine.png`, fullPage: true });
});

test("settings show the 3-minute sleep and keep the fork's Tailscale section", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Settings" }).click();
  await expect(page.getByText(/Machines sleep 3 minutes after their agents finish/)).toBeVisible();
  await expect(page.getByText(/tailnet/i).first()).toBeVisible();
  await page.screenshot({ path: `${shots}/settings.png`, fullPage: true });
});
