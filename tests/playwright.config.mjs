import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: ".",
  testMatch: "*.spec.mjs",
  timeout: 30_000,
  fullyParallel: true,
  retries: 0,
  reporter: [["list"]],
  use: { baseURL: "http://localhost:4174", browserName: "chromium" },
  webServer: { command: "node servidor.mjs 4174", url: "http://localhost:4174", reuseExistingServer: false }
});
