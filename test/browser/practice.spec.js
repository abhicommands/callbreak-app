import { mutedPage } from "./muted.js";
import { devices, expect, test } from "@playwright/test";
import { localWorker } from "../local-worker.js";

test("practice fits small screens, keeps personal preferences and supports single taps and swipes in both orientations", async ({ browser }, info) => {
  test.setTimeout(100_000);
  const worker = await localWorker({ botDelayMs: 100 });
  const phone = devices[browser.browserType().name() === "webkit" ? "iPhone SE" : "Pixel 7"];
  const page = await mutedPage(browser, phone);
  const button = name => page.getByRole("button", { name, exact: true });
  const revealHighBids = async () => {
    const moreBids = button("More bids");
    if (await moreBids.isVisible()) await moreBids.tap();
  };
  const save = async (name, screen = page) => {
    if (!process.env.TABLE_SCREENSHOTS) return;
    await screen.evaluate(() => Promise.all(document.getAnimations().filter(animation =>
      animation.effect?.getComputedTiming().endTime < 600).map(animation => animation.finished.catch(() => {}))));
    await screen.screenshot({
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
    await expect(page.getByLabel("Invite link", { exact: true })).toHaveCount(0);
    await expect(page.getByRole("code")).toHaveText(/^\d{6}$/);
    await page.getByText("Timers & payouts", { exact: true }).tap();
    await expect(page.getByLabel("Bot pace")).toHaveCount(0);
    await expect(page.getByLabel(/Minimum total bid/)).toHaveCount(0);
    await expect(page.getByText("My settings", { exact: true })).toHaveCount(0);
    for (const label of ["Double-tap to play", "Music", "Sound effects"]) {
      await expect(page.getByLabel(label, { exact: true })).toHaveCount(0);
    }
    await page.getByLabel("Seconds to bid").fill("120");
    await page.getByLabel("Seconds to play").fill("120");
    await button("Save settings").tap();
    await expect(page.getByText(/120s bid/)).toBeVisible();
    await button("Fill with bots").tap();
    await expect(page.getByText("Smart bot", { exact: true })).toHaveCount(3);
    await page.getByText("Table controls", { exact: true }).tap();
    await page.getByLabel("First dealer").selectOption({ index: 4 });
    await button("Start game").tap();
    const hand = page.locator(".match-hand button.playing-card");
    await expect(hand).toHaveCount(13);
    await revealHighBids();
    await expect(button("Bid 7")).toBeEnabled();
    await expect(page.getByText("Practice · No balance changes", { exact: true })).toHaveCount(0);
    await save("deal");
    const labels = await hand.evaluateAll(cards => cards.map(card => card.getAttribute("aria-label")));
    for (const [width, height] of [[320, 500], [568, 260], [568, 280], [568, 300], [844, 390], [430, 880], [390, 730]]) {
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
      if (width > height) {
        const positions = await hand.evaluateAll(cards => cards.map(card => {
          const rect = card.getBoundingClientRect();
          return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom };
        }));
        expect(Math.max(...positions.map(card => card.top)) - Math.min(...positions.map(card => card.top)),
          `The hand is one row at ${width} × ${height}`).toBeLessThanOrEqual(10);
        const felt = await page.locator(".match-layout").boundingBox();
        expect(Math.min(...positions.map(card => card.left))).toBeGreaterThanOrEqual(felt.x - 1);
        expect(Math.max(...positions.map(card => card.right))).toBeLessThanOrEqual(felt.x + felt.width + 1);
        expect(Math.min(...positions.map(card => card.top))).toBeGreaterThan(felt.y + felt.height * .55);
        expect(Math.max(...positions.map(card => card.bottom))).toBeLessThanOrEqual(felt.y + felt.height + 1);
      }
      expect(await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.scrollHeight])).toEqual([width, height]);
      await save(`bid-${width}-${height}`);
    }
    await expect(page.locator(".seat-points")).toHaveCount(4);
    await expect(button("Card counter")).toHaveCount(0);
    await expect(page.getByText("Your hand", { exact: true })).toHaveCount(0);
    await button("Scores").tap();
    const board = page.getByRole("dialog", { name: "Live scores" });
    const scorecard = board.getByRole("table", { name: "Scorecard" });
    await expect(scorecard.locator("thead th")).toHaveCount(4);
    await expect(scorecard.locator("tbody tr")).toHaveCount(5);
    await expect(scorecard.locator("tbody tr").first().locator("td")).toHaveCount(4);
    await expect(scorecard.locator("tfoot [data-player-id]")).toHaveCount(4);
    await save("standings");
    await button("Close scores").tap();
    await expect(page.getByLabel("Double-tap to play")).toBeHidden();
    await button("Table controls").tap();
    await expect(page.getByRole("dialog", { name: "Table controls" })).toBeVisible();
    await expect(page.getByLabel("Double-tap to play")).not.toBeChecked();
    await page.getByRole("dialog", { name: "Table controls" }).getByLabel("Appearance").selectOption("dark");
    await page.getByLabel("Double-tap to play").check();
    await page.getByLabel("Music", { exact: true }).check();
    await page.getByLabel("Sound effects").uncheck();
    await button("Back to game").tap();
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await button("Table controls").tap();
    await expect(page.getByLabel("Double-tap to play")).toBeChecked();
    await page.getByLabel("Double-tap to play").uncheck();
    await save("settings");
    await expect(page.getByLabel("Double-tap to play")).not.toBeChecked();
    await expect(page.getByLabel("Music", { exact: true })).toBeChecked();
    await expect(page.getByLabel("Sound effects")).not.toBeChecked();
    await button("Back to game").tap();
    const otherSeat = page.locator(".match-seat").filter({ hasNot: page.getByText("You", { exact: true }) }).first();
    const otherName = await otherSeat.getAttribute("title");
    await otherSeat.getByRole("button", { name: `React to ${otherName}` }).tap();
    await button("👏").tap();
    await expect(otherSeat.locator(".reaction-bubble")).toHaveText("👏");
    // Keep this round above the exact-nine auto-award total.
    await revealHighBids();
    await button("Bid 7").tap();
    const legal = page.locator(".match-hand button.playing-card:enabled").first();
    await expect(legal).toBeVisible();
    await save("lead");
    const touch = browser.browserType().name() === "chromium" ? await page.context().newCDPSession(page) : null;
    async function expectHandAfterPlay(count) {
      await expect(hand).toHaveCount(count);
      await expect(page.locator(".playing-card-drag")).toHaveCount(0);
      // Check the final layout as well as the number of cards. Rotating while
      // the hand is closing its gaps changes the touch coordinates mid-frame.
      await page.locator(".match-cards").evaluate(row => Promise.all(row.getAnimations({ subtree: true })
        .map(animation => animation.finished.catch(() => {}))));
      expect(await hand.evaluateAll(cards => cards.every(card => {
        const rect = card.getBoundingClientRect();
        return rect.left >= -1 && rect.top >= -1 && rect.right <= innerWidth + 1 && rect.bottom <= innerHeight + 1;
      }))).toBe(true);
    }
    async function tapAfterSwipe(name, target) {
      const events = await button(name).evaluateHandle(control => {
        const seen = [];
        for (const type of ["pointerdown", "pointerup", "pointercancel", "touchend", "click"]) {
          control.addEventListener(type, () => seen.push(type), { once: true, passive: true });
        }
        return seen;
      });
      await button(name).tap();
      await expect(target, `${name} should activate after a swipe. Received ${await events.jsonValue()}`).toBeVisible();
      await events.dispose();
    }
    async function swipe(dx, dy, cancel = false) {
      const target = page.locator(".match-hand button.playing-card:enabled").last();
      await expect(target).toBeVisible({ timeout: 8000 });
      const rect = await target.boundingBox();
      const x = rect.x + rect.width / 2, y = rect.y + rect.height / 2;
      if (touch) {
        await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
        await touch.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: x + dx, y: y + dy }] });
        await touch.send("Input.dispatchTouchEvent", { type: cancel ? "touchCancel" : "touchEnd", touchPoints: [] });
      } else {
        await page.mouse.move(x, y);
        await page.mouse.down();
        await page.mouse.move(x + dx, y + dy, { steps: 4 });
        await page.mouse.up();
      }
    }
    if (touch) {
      await swipe(0, -40, true);
      await expect(hand).toHaveCount(13);
      await expect(page.locator(".playing-card-drag")).toHaveCount(0);
    }
    await swipe(-36, 0);
    await expect(hand).toHaveCount(13);
    await swipe(0, -36);
    await expectHandAfterPlay(12);
    await page.setViewportSize({ width: 844, height: 390 });
    await expect.poll(() => page.locator(".online-in-game").evaluate(root =>
      [root.clientWidth, root.clientHeight])).toEqual([844, 390]);
    await tapAfterSwipe("Full screen", button("Exit full screen"));
    await expect(button("Exit full screen")).toHaveAttribute("aria-pressed", "true");
    await expect(legal).toBeVisible({ timeout: 8000 });
    await save("expanded");
    await swipe(-36, 0);
    await expect(hand).toHaveCount(12);
    await swipe(0, -36);
    await expectHandAfterPlay(11);
    await tapAfterSwipe("Scores", board);
    await expect(scorecard.locator("tbody tr").first().locator("td")).toHaveCount(4);
    await expect(scorecard.locator("tbody tr").first().locator("td").first()).not.toBeEmpty();
    await save("landscape-scores");
    await button("Close scores").tap();
    // A completed touch can reach the control without a follow-up mouse click.
    // Keep the ordinary tap above and exercise this path independently.
    await button("Scores").evaluate(element => element.addEventListener("touchend",
      event => event.preventDefault(), { once: true, passive: false }));
    await button("Scores").tap();
    await expect(board).toBeVisible();
    await button("Close scores").tap();
    await button("Exit full screen").evaluate(element => element.addEventListener("touchend",
      event => event.preventDefault(), { once: true, passive: false }));
    await button("Exit full screen").tap();
    await expect(button("Full screen")).toHaveAttribute("aria-pressed", "false");
    await page.setViewportSize({ width: 390, height: 730 });
    for (let turn = 2; turn < 12; turn++) {
      await expect(legal).toBeVisible({ timeout: 8000 });
      if (turn === 2) await save("trick");
      await legal.tap();
      await expect(hand).toHaveCount(turn === 11 ? 0 : 12 - turn);
      expect(await page.evaluate(() => window.scrollY)).toBe(0);
    }
    await expect(page.locator(".final-sweep")).toHaveCount(1);
    await save("collection");
    await expect(button("Deal next round")).toBeVisible({ timeout: 8000 });
    await save("result");
    const result = page.getByRole("region", { name: "Deal results" });
    await expect(result.getByRole("timer")).toHaveText(/Next deal in \d+s/);
    const cells = await result.locator("tbody tr").first().locator("td").allTextContents();
    expect(cells).toHaveLength(4);
    expect(cells.every(cell => /^-?\d+\.\d$/.test(cell))).toBe(true);
    await expect(result.locator("tfoot td")).toHaveText(cells);
    await expect(result.getByText(/payout|net|won|deal 1/i)).toHaveCount(0);
    const pageCount = page.context().pages().length;
    await page.getByRole("link", { name: "Open ledger" }).tap();
    const ledger = page.getByRole("dialog", { name: "Table ledger" });
    await expect(ledger).toBeVisible();
    expect(page.context().pages()).toHaveLength(pageCount);
    await expect(page).toHaveURL(link.replace("/ledger/", "/play/") + "#ledger");
    await expect(ledger.getByRole("table", { name: "Scorecard" }).locator("tfoot td")).toHaveText(cells);
    await ledger.getByRole("button", { name: "Game Log", exact: true }).tap();
    const gameLog = ledger.getByRole("dialog", { name: /Game .* log/i });
    await expect(gameLog.locator("[data-won]")).toHaveCount(13);
    await expect(gameLog.locator("[data-led]")).toHaveCount(13);
    await save("log");
    const log = gameLog;
    await log.getByText("Bot decisions", { exact: true }).tap();
    const bots = log.getByRole("group", { name: "Bot to review" }).getByRole("button");
    await expect(bots).toHaveCount(3);
    await bots.nth(1).tap();
    await expect(bots.nth(1)).toHaveAttribute("aria-pressed", "true");
    await expect(log.getByRole("list", { name: /decisions/ }).locator("li")).toHaveCount(14);
    await log.getByRole("button", { name: "Close game log" }).tap();
    await ledger.getByRole("button", { name: "Back to game" }).tap();
    await expect(page).toHaveURL(link.replace("/ledger/", "/play/"));
  } finally {
    await page.close();
    await worker.dispose();
  }
});
