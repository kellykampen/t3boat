// Real-app E2E: drives the built Tauri app (Rust backend + IPC + UI) through tauri-driver and
// WebKitWebDriver, under Xvfb on remote CI. Boat and T3 are fakes on a throwaway HOME (see run.sh).
import { Builder, By, until } from "selenium-webdriver";
import { mkdirSync, writeFileSync } from "node:fs";
import { idleProbes, intentionalWake } from "./probes.mjs";

const app = process.argv[2];
const shots = process.argv[3];
mkdirSync(shots, { recursive: true });

const driver = await new Builder()
  .usingServer("http://127.0.0.1:4444/")
  .withCapabilities({ browserName: "wry", "tauri:options": { application: app } })
  .build();

const byText = (text) => By.xpath(`//*[contains(normalize-space(.), ${JSON.stringify(text)}) and not(*[contains(normalize-space(.), ${JSON.stringify(text)})])]`);
async function shot(name) {
  writeFileSync(`${shots}/${name}.png`, await driver.takeScreenshot(), "base64");
}
async function see(text) {
  const el = await driver.wait(until.elementLocated(byText(text)), 30_000, `"${text}" never appeared`);
  await driver.executeScript("arguments[0].scrollIntoView({block: 'center'})", el);
  console.log(`  ✓ sees "${text}"`);
  return el;
}
async function click(locator) {
  const el = await driver.wait(until.elementLocated(locator), 30_000);
  await driver.executeScript("arguments[0].click()", el);
}

try {
  // The seeded machine, as the Rust backend reports it from the (fake) Boat list: asleep.
  await driver.wait(until.elementLocated(By.css('button[aria-label="Details for e2e-skiff"]')), 60_000);
  console.log("  ✓ machine e2e-skiff listed by the backend");
  await see("Asleep");
  await shot("1-machines");

  await click(By.css('button[aria-label="Details for e2e-skiff"]'));
  await see("Sleeps 3 min after agents finish; asleep is free");
  await shot("2-details-auto-sleep");
  await click(By.css("details.more summary"));
  await see("Applies on next wake");
  await shot("3-details-resize");

  await click(By.css('button[aria-label="Back"]'));
  await click(By.xpath("//button[contains(., 'New machine')]"));
  await see("Billed only while awake · sleeps 3 min after agents finish · resize anytime");
  await shot("4-new-machine");

  await click(By.css('button[aria-label="Back"]'));
  await click(By.css('button[aria-label="Settings"]'));
  await see("Machines sleep 3 minutes after their agents finish");
  await see("Join machines to your tailnet");
  await shot("5-settings");

  // OSS-63: T3 Code left connected to a sleeping machine, across more than two idle periods
  // (the watchdog's is 180 s), retrying its probes. Nothing wakes it.
  await click(By.css('button[aria-label="Back"]'));
  const seconds = Number(process.env.PROBE_SECONDS ?? 400);
  await idleProbes(seconds);
  await see("Asleep");
  await shot("6-still-asleep-after-probes");
  await intentionalWake();
  // Awake now: "Working" once the watchdog answers (it reports busy), "Running" before.
  await driver.wait(
    until.elementLocated(By.xpath("//*[normalize-space(.)='Working' or normalize-space(.)='Running']")),
    60_000,
    "the machine never showed as awake",
  );
  console.log("  ✓ the app shows the machine awake");
  await shot("7-awake-after-intentional-wake");
  console.log("real-app E2E passed");
} catch (e) {
  await shot("failure").catch(() => {});
  console.error(e);
  process.exitCode = 1;
} finally {
  await driver.quit();
}
