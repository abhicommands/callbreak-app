import { defineConfig } from "@playwright/test";
import { existsSync } from "node:fs";

const brave = process.env.BRAVE_PATH ?? "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser";
const showBrave = !process.env.CI && existsSync(brave);

export default defineConfig({
  testDir: "./test/browser",
  timeout: 45_000,
  retries: 0,
  // Each multiplayer test already drives four browser contexts and a local Worker.
  workers: showBrave ? 2 : 1,
  // Preserve DOM snapshots and network traces without screencasting every seat.
  use: { trace: { mode: "retain-on-failure", screenshots: false } },
  projects: [
    { name: "android-chromium", use: {
      browserName: "chromium",
      headless: !showBrave,
      launchOptions: {
        args: ["--mute-audio", "--no-default-browser-check"],
        ...(showBrave && { executablePath: brave }),
      },
    } },
    { name: "iphone-webkit", use: { browserName: "webkit" } },
  ],
});
