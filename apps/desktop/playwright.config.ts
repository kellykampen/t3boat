import { defineConfig, devices } from "@playwright/test";

// Runs on remote CI only (UbiCloud): the built UI, served by `vite preview`. Outside Tauri the
// app talks to its in-page mock backend (src/api.ts), so no Boat account or sandbox is needed.
export default defineConfig({
  testDir: "e2e",
  outputDir: "e2e-results",
  reporter: [["list"], ["html", { open: "never", outputFolder: "e2e-report" }]],
  use: { baseURL: "http://127.0.0.1:4173", ...devices["Desktop Chrome"], viewport: { width: 380, height: 560 } },
  webServer: { command: "bunx vite preview --host 127.0.0.1 --port 4173 --strictPort", url: "http://127.0.0.1:4173", reuseExistingServer: false },
});
