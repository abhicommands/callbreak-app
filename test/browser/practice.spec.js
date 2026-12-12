import { devices, expect, test } from "@playwright/test";
import { localWorker } from "../local-worker.js";

test("practice fits small screens, keeps personal preferences and plays a deal by single taps", async ({ browser }, info) => {
  test.setTimeout(100_000);
  const worker = await localWorker();
  const phone = devices[browser.browserType().name() === "webkit" ? "iPhone SE" : "Pixel 7"];
  const page = await browser.newPage(phone);
  const button = name => page.getByRole("button", { name, exact: true });
  const save = async name => {
    if (process.env.TABLE_SCREENSHOTS) await page.screenshot({
      path: `.tooling/screens/${info.project.name}-${name}.png`, scale: "css",
    });
  };
  try {
    await worker.start();
    await page.goto(worker.origin + "/ledger");
    await page.getByLabel("Ledger name").fill("Saturday Callbreak with friends and family");
    await button("Create Ledger").tap();
    await expect(page).toHaveURL(/ledger\/[a-f0-9]{32}$/);
    const link = page.url();
    await button("Play online").tap();
    await expect(page.getByLabel("Invite link", { exact: true })).toHaveValue(link);
    await page.getByText("Game settings", { exact: true }).tap();
    await page.getByLabel("Bot pace").selectOption("100");
    await page.getByLabel("Seconds to bid").fill("120");
    await page.getByLabel("Seconds to play").fill("120");
    await button("Save settings").tap();
    await expect(page.getByText(/120s bid/)).toBeVisible();
    await button("Fill with bots").tap();
    await expect(page.getByText("Practice bot", { exact: true })).toHaveCount(3);
    await page.getByText("Table controls", { exact: true }).tap();
    await page.getByLabel("First dealer").selectOption({ index: 4 });
    await button("Start game").tap();
    const hand = page.locator(".match-hand button.playing-card");
    await expect(hand).toHaveCount(13);
    await expect(button("Bid 3")).toBeEnabled();
    await save("deal");
    const labels = await hand.evaluateAll(cards => cards.map(card => card.getAttribute("aria-label")));
    for (const [width, height] of [[320, 500], [568, 300], [844, 390], [430, 880], [390, 730]]) {
      await page.setViewportSize({ width, height });
      await expect.poll(() => page.locator(".online-in-game").evaluate(root => root.clientHeight)).toBe(height);
      await expect.poll(() => page.locator(".online-header button, .playing-card, .match-bids button, .match-seat, .react-toggle").evaluateAll(
        elements => elements.filter(el => {
          const rect = el.getBoundingClientRect();
          return rect.x < -1 || rect.y < -1 || rect.right > innerWidth + 1 || rect.bottom > innerHeight + 1;
        }).map(el => ({
          label: el.getAttribute("aria-label") ?? el.className,
          rect: el.getBoundingClientRect().toJSON(),
        }))
      ), { message: `Everything is reachable at ${width} × ${height}` }).toEqual([]);
      expect(await hand.evaluateAll(cards => cards.map(card => card.getAttribute("aria-label")))).toEqual(labels);
      expect(await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.scrollHeight])).toEqual([width, height]);
      await save(`bid-${width}`);
    }
    await button("Table controls").tap();
    await page.getByLabel("Double-tap to play").uncheck();
    await page.getByLabel("Music", { exact: true }).check();
    await page.getByLabel("Sound effects").uncheck();
    await button("Back to game").tap();
    await page.reload();
    await button("Table controls").tap();
    await expect(page.getByLabel("Double-tap to play")).not.toBeChecked();
    await expect(page.getByLabel("Music", { exact: true })).toBeChecked();
    await expect(page.getByLabel("Sound effects")).not.toBeChecked();
    await button("Back to game").tap();
    await button("Reactions").tap();
    await button("👏").tap();
    await expect(page.locator('[data-seat="south"] .reaction-bubble')).toHaveText("👏");
    await button("Bid 3").tap();
    const legal = page.locator(".match-hand button.playing-card:enabled").first();
    await expect(legal).toBeVisible();
    await save("lead");
    for (let turn = 0; turn < 12; turn++) {
      await expect(legal).toBeVisible({ timeout: 8000 });
      if (turn === 1) await save("trick");
      await legal.tap();
      await expect(hand).toHaveCount(turn === 11 ? 0 : 12 - turn);
      expect(await page.evaluate(() => window.scrollY)).toBe(0);
    }
    await expect(page.locator(".final-sweep")).toHaveCount(1);
    await save("collection");
    await expect(button("Deal next round")).toBeVisible({ timeout: 8000 });
    await save("result");
    await page.getByRole("link", { name: "Open ledger" }).tap();
    await expect(page).toHaveURL(link);
    await button("Game Log").tap();
    await expect(page.getByRole("dialog").locator("[data-won]")).toHaveCount(13);
    await expect(page.getByRole("dialog").locator("[data-led]")).toHaveCount(13);
    await save("log");
  } finally {
    await page.close();
    await worker.dispose();
  }
});
