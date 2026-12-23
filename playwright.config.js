import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./test/browser",
  timeout: 45_000,
  retries: 0,
  // Each multiplayer check already drives several isolated players and a local Worker.
  workers: 1,
  use: { headless: true, trace: { mode: "retain-on-failure", screenshots: false } },
  projects: [
    { name: "android-chromium", use: {
      browserName: "chromium",
      launchOptions: { args: ["--mute-audio"] },
    } },
    { name: "iphone-webkit", use: { browserName: "webkit" } },
  ],
});
