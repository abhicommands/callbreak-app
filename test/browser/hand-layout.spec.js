import { devices, expect, test } from "@playwright/test";
import { localWorker } from "../local-worker.js";

test("a phone shows all 13 recognizable cards in one portrait row", async ({ browser }) => {
  const worker = await localWorker();
  const profile = devices[browser.browserType().name() === "webkit" ? "iPhone SE" : "Pixel 7"];
  const context = await browser.newContext(profile);
  try {
    await worker.start();
    const page = await context.newPage();
    page.setDefaultTimeout(8_000);
    await page.setViewportSize({ width: 390, height: 730 });
    await page.goto(worker.origin + "/ledger");
    await page.getByRole("button", { name: "Create Ledger" }).tap();
    await page.getByRole("button", { name: "Play online", exact: true }).tap();
    await page.getByText("Game settings", { exact: true }).tap();
    await page.getByRole("button", { name: "Untimed" }).tap();
    await page.getByRole("button", { name: "Save settings" }).tap();
    await page.getByRole("button", { name: "Fill with bots" }).tap();
    await page.getByText("Table controls", { exact: true }).tap();
    await page.getByRole("button", { name: "Start game" }).tap();

    const hand = page.locator(".match-hand .playing-card");
    await expect(hand).toHaveCount(13);
    const row = page.locator(".match-cards");
    await row.evaluate(element => Promise.all(element.getAnimations({ subtree: true })
      .map(animation => animation.finished.catch(() => {}))));
    const cards = await hand.evaluateAll(elements => elements.map(element => {
      const box = element.getBoundingClientRect();
      return {
        label: element.getAttribute("aria-label"),
        x: box.left + box.width / 2,
        y: box.top + box.height / 2,
        width: box.width,
        exposed: document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)
          ?.closest(".playing-card") === element,
      };
    }));
    expect(new Set(cards.map(({ label }) => label)).size).toBe(13);
    expect(cards.every(({ label }) => / of (Spades|Hearts|Clubs|Diamonds)$/.test(label))).toBe(true);
    expect(Math.min(...cards.map(({ width }) => width))).toBeGreaterThanOrEqual(22);
    expect(Math.max(...cards.map(({ y }) => y)) - Math.min(...cards.map(({ y }) => y))).toBeLessThanOrEqual(10);
    expect(cards.every(({ exposed }, index) => exposed && (!index || cards[index - 1].x < cards[index].x))).toBe(true);
    expect(await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.scrollHeight]))
      .toEqual([390, 730]);
  } finally {
    await context.close();
    await worker.dispose();
  }
});
