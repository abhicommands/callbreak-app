import { devices, expect, test } from "@playwright/test";
import { localWorker } from "../local-worker.js";
import { mutedPage } from "./muted.js";

test("the installed home screen keeps room entry and all destinations available on rotation", async ({ browser }) => {
  const worker = await localWorker();
  const engine = browser.browserType().name();
  const page = await mutedPage(browser, devices[engine === "webkit" ? "iPhone SE" : "Pixel 7"]);
  try {
    await worker.start();
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "standalone", { value: true, configurable: true });
    });
    await page.goto(worker.origin);
    const manifest = await (await page.request.get(worker.origin + "/manifest.webmanifest")).json();
    expect(manifest).toMatchObject({ display: "standalone", start_url: "/", orientation: "any" });
    await expect(page.getByRole("button", { name: "Install" })).toHaveCount(0);
    for (const [width, height] of [[320, 568], [390, 730], [844, 390], [568, 260]]) {
      await page.setViewportSize({ width, height });
      const room = page.getByRole("textbox", { name: "Room code" });
      await expect(room).toHaveAttribute("inputmode", "numeric");
      const destinations = page.getByRole("navigation", { name: "Ways to play" }).getByRole("link");
      await expect(destinations).toHaveCount(3);
      await expect(destinations.last()).toBeInViewport({ ratio: .97 });
      await expect(room).toBeInViewport({ ratio: .97 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      if (process.env.TABLE_SCREENSHOTS) await page.screenshot({
        path: ".tooling/dec22/home-" + engine + "-" + width + ".png", scale: "css", animations: "disabled",
      });
    }
    await page.getByRole("link", { name: /Callbreak Online/ }).tap();
    await page.getByRole("button", { name: "Join", exact: true }).tap();
    await expect(page.getByLabel("Room code or invite link")).toBeInViewport();
    await page.getByLabel("Room code or invite link").fill("000000");
    await page.getByRole("button", { name: "Open table" }).tap();
    await expect(page.getByRole("alert")).toContainText("Room not found");
    await page.getByRole("button", { name: "Host", exact: true }).tap();
    await page.getByLabel("Your name").fill("Host");
    await page.getByRole("button", { name: "Create online table" }).tap();
    await expect(page.getByLabel("Table code")).toHaveText(/^\d{6}$/);
    if (process.env.TABLE_SCREENSHOTS) await page.screenshot({
      path: ".tooling/dec22/lobby-" + engine + ".png", scale: "css", fullPage: true,
    });
    const link = page.url();
    await page.evaluate(() => localStorage.clear());
    await page.goto(link);
    await expect(page.getByLabel("Your name")).toBeInViewport({ ratio: .98 });
    await expect(page.getByRole("button", { name: "Join table" })).toBeInViewport({ ratio: .95 });
    if (process.env.TABLE_SCREENSHOTS) await page.screenshot({
      path: ".tooling/dec22/guest-" + engine + ".png", scale: "css",
    });
  } finally {
    await page.close();
    await worker.dispose();
  }
});
