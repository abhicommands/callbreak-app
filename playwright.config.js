import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./test/browser",
  timeout: 45_000,
  retries: 0,
  // Each multiplayer test already drives four browser contexts and a local Worker.
  workers: 1,
  // Preserve DOM snapshots and network traces without screencasting every seat.
  use: { trace: { mode: "retain-on-failure", screenshots: false } },
  projects: [
    { name: "android-chromium", use: { browserName: "chromium" } },
    { name: "iphone-webkit", use: { browserName: "webkit" } },
  ],
});
