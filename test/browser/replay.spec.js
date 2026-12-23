import { mutedContext } from "./muted.js";
import { devices, expect, test } from "@playwright/test";
import { applyCommand, createGame, historyEntries, historyFor } from "../../server/src/services/gameService.js";
import { localWorker } from "../local-worker.js";

const names = ["Player 1", "Player 2", "Player 3", "Player 4"];
const players = names.map((name, index) => ({ id: String(index + 1), name }));
const bids = { 1: 3, 2: 3, 3: 3, 4: 3 };
const ranks = ["2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K", "A"];
const tricks = ranks.map((rank, trick) => {
  const leader = trick === 0 ? 1 : 0;
  return {
    winner: 0,
    plays: [0, 1, 2, 3].map((offset) => {
      const seat = (leader + offset) % 4;
      return { seat, ...players[seat], card: "SHCD"[seat] + rank };
    }),
  };
});

function historyFixture() {
  const game = createGame("replay-ledger", {
    name: "Replay fixture", players: names, weights: [1, 2, 3], rulesVersion: 2, mode: "online",
    autoAwardEnabled: true,
  }, 100);
  game.gameIndex = 1;
  game.gameId = "1";
  game.displayNumber = 1;
  applyCommand(game, "record-online-bids", { round: 1, players: game.players, bids }, 101);
  applyCommand(game, "record-online-round", {
    round: 1, players: game.players, bids, actuals: { 1: 13, 2: 0, 3: 0, 4: 0 }, tricks,
  }, 102);
  applyCommand(game, "award-online-round", {
    round: 2, players: game.players, bids: { 1: 2, 2: 2, 3: 2, 4: 3 },
  }, 103);
  return { game, entries: historyEntries(game), record: historyFor(game, "1") };
}

test("phone visitors can replay public game history without writing to the ledger", async ({ browser }) => {
  const worker = await localWorker();
  const phone = devices[browser.browserType().name() === "webkit" ? "iPhone SE" : "Pixel 7"];
  const context = await mutedContext(browser, phone);
  let visitorContext;
  const page = await context.newPage();
  const fixture = historyFixture();
  const requests = [];
  try {
    await worker.start();
    await page.goto(`${worker.origin}/ledger`);
    await page.getByRole("button", { name: "Create Ledger" }).click();
    await expect(page).toHaveURL(/\/ledger\/\d{6}$/);
    const ledgerUrl = page.url();
    const code = ledgerUrl.split("/").at(-1);
    const { id } = await (await fetch(worker.origin + "/api/rooms/" + code)).json();
    expect(id).toMatch(/^[a-f0-9]{32}$/);
    await context.close();

    visitorContext = await mutedContext(browser, { ...phone, colorScheme: browser.browserType().name() === "webkit" ? "dark" : "light" });
    const visitor = await visitorContext.newPage();
    visitor.setDefaultTimeout(6000);
    visitor.on("request", (request) => {
      if (request.url().includes(`/api/ledger/${id}/`) && request.method() !== "GET") requests.push(request.method());
    });
    await visitor.route(`**/api/ledger/${id}/history**`, async (route) => {
      const url = new URL(route.request().url());
      if (url.pathname.endsWith("/history/1")) return route.fulfill({ json: fixture.record });
      return route.fulfill({ json: { currentGameId: "1", games: fixture.entries, nextBefore: null } });
    });
    await visitor.goto(`${ledgerUrl}#game-history`);
    await visitor.getByRole("button", { name: "Game Log", exact: true }).tap();
    const log = visitor.getByRole("dialog", { name: "Game 1 log" });
    await expect(log.getByRole("heading", { name: "Round 2" })).toBeVisible();
    await expect(log.getByText("Bids totaled 9. Everyone received their bid + 0.1 without playing.")).toBeVisible();
    await log.getByRole("button", { name: "Previous round" }).tap();
    await expect(log.getByRole("heading", { name: "Round 1" })).toBeVisible();
    const logScroll = log.getByRole("region", { name: "Cards by trick" });
    await expect(log.getByRole("table", { name: "Round 1 cards" })).toBeVisible();
    const portrait = { width: 320, height: 568 };
    const landscape = { width: 667, height: 320 };
    for (const size of [portrait, { width: 568, height: 260 }, landscape]) {
      await visitor.setViewportSize(size);
      await expect(log).toBeVisible();
      expect(await log.evaluate(node => node.scrollWidth <= innerWidth + 1 && node.scrollHeight <= innerHeight + 1),
        `the log dialog should fit in ${size.width} × ${size.height}`).toBe(true);
      if (process.env.TABLE_SCREENSHOTS) await visitor.screenshot({
        path: ".tooling/dec22/log-" + browser.browserType().name() + "-" + size.width + ".png", animations: "disabled", scale: "css",
      });
      const scrollable = await logScroll.evaluate(node => node.scrollWidth > node.clientWidth);
      expect(scrollable, "all thirteen tricks fit on wider landscape phones").toBe(size.width < 667);

      const suitColors = await log.locator(".record-card[data-suit]").evaluateAll(cards => {
        const colors = Object.fromEntries(["S", "H", "D", "C"].map(suit => {
          const card = cards.find(item => item.dataset.suit === suit);
          return [suit, getComputedStyle(card).color];
        }));
        const firstHeader = document.querySelector('.game-log .log-scroll th:first-child');
        const region = document.querySelector('.game-log .log-scroll');
        region.scrollLeft = region.scrollWidth;
        return { colors, scrolledHeaderLeft: firstHeader.getBoundingClientRect().left,
          regionLeft: region.getBoundingClientRect().left, scrollLeft: region.scrollLeft };
      });
      expect(new Set(Object.values(suitColors.colors)).size, "each suit should have its own readable color").toBe(4);
      expect(suitColors.colors.H).not.toBe(suitColors.colors.S);
      expect(suitColors.colors.D).not.toBe(suitColors.colors.S);
      expect(suitColors.colors.C).not.toBe(suitColors.colors.S);
      if (scrollable) expect(suitColors.scrollLeft).toBeGreaterThan(0);
      else expect(suitColors.scrollLeft).toBe(0);
      expect(Math.abs(suitColors.scrolledHeaderLeft - suitColors.regionLeft)).toBeLessThanOrEqual(12);

      const lastTrick = log.getByRole("button", { name: "Replay Player 1, A of spades, lead, winner" });
      await lastTrick.scrollIntoViewIfNeeded();
      await expect(lastTrick).toBeVisible();
      await lastTrick.tap();
      const jumpReplay = visitor.getByRole("dialog", { name: "Game replay" });
      await expect(jumpReplay.getByLabel("Replay position")).toHaveValue("61");
      await expect(jumpReplay.getByRole("img", { name: "Player 1 played A of spades" })).toBeVisible();
      for (let card = 2; card <= 4; card++) await jumpReplay.getByRole("button", { name: "Next card" }).tap();
      await expect(jumpReplay.getByLabel("Replay position")).toHaveValue("64");
      await expect(jumpReplay.getByText("Player 1 won trick 13", { exact: true })).toBeVisible();
      await jumpReplay.getByRole("button", { name: "Close replay" }).tap();
      await logScroll.evaluate(node => { node.scrollLeft = 0; });
      await visitor.setViewportSize(portrait);
    }
    await log.getByRole("button", { name: "Replay", exact: true }).tap();

    const replay = visitor.getByRole("dialog", { name: "Game replay" });
    await expect(replay).toBeVisible();
    const roundSelect = replay.getByLabel("Replay round");
    await expect(roundSelect).toHaveValue("1");
    for (const name of names) {
      await expect(replay.getByRole("group", { name: `${name}’s hand` })).toBeVisible();
    }
    await expect(replay.getByRole("group", { name: "Player 1’s hand" }).locator("[data-card]")).toHaveCount(13);
    await roundSelect.selectOption("2");
    await expect(replay.getByText("No cards were played.")).toBeVisible();
    await expect(replay.getByRole("group", { name: "Player 1’s hand" })).toHaveCount(0);
    await roundSelect.selectOption("1");

    const trickSelect = replay.getByLabel("Replay trick");
    await trickSelect.selectOption("3");
    await expect(replay.getByLabel("Replay position")).toHaveValue("10");
    await trickSelect.selectOption("1");
    await replay.getByRole("button", { name: "Next card" }).tap();
    await expect(replay.getByLabel("Replay position")).toHaveValue("1");
    await replay.getByRole("button", { name: "Previous card" }).tap();
    await expect(replay.getByLabel("Replay position")).toHaveValue("0");
    await replay.getByLabel("Replay position").fill("4");
    await expect(replay.getByText("Player 1 won trick 1", { exact: true })).toBeVisible();
    await expect(replay.getByRole("group", { name: "Player 1’s hand" }).locator("[data-card]")).toHaveCount(12);
    const original = visitor.viewportSize();
    for (const size of [original, landscape, { width: 568, height: 260 }]) {
      await visitor.setViewportSize(size);
      expect(await replay.evaluate(d => d.scrollWidth <= d.clientWidth && d.scrollHeight <= d.clientHeight)).toBe(true);
      if (process.env.TABLE_SCREENSHOTS) await visitor.screenshot({
        path: ".tooling/dec21/replay-" + browser.browserType().name() + "-" + size.width + ".png",
        animations: "disabled", scale: "css",
      });
    }
    await visitor.setViewportSize(original);
    await replay.getByRole("button", { name: "Play replay" }).tap();
    await expect(replay.getByRole("button", { name: "Pause replay" })).toBeVisible();
    await replay.getByRole("button", { name: "Pause replay" }).tap();
    await replay.getByLabel("Replay position").fill("64");
    await expect(replay.getByText("Player 1 won trick 13", { exact: true })).toBeVisible();
    await replay.getByLabel("Replay speed").selectOption("4");
    await replay.getByRole("button", { name: "Play replay" }).tap();
    await expect(roundSelect).toHaveValue("2");
    await expect(replay.getByText("No cards were played.")).toBeVisible();
    await replay.getByRole("button", { name: "Previous card" }).tap();
    await expect(roundSelect).toHaveValue("1");
    await expect(replay.getByLabel("Replay position")).toHaveValue("64");
    await replay.getByRole("button", { name: "Close replay" }).tap();
    await expect(log).toBeVisible();
    await log.getByRole("button", { name: "Replay Player 1, 2 of spades, winner" }).tap();
    await expect(replay.getByLabel("Replay position")).toHaveValue("4");
    await replay.getByRole("button", { name: "Close replay" }).tap();
    await log.getByRole("button", { name: "Close game log" }).tap();
    await visitor.getByRole("button", { name: "Replay game", exact: true }).tap();
    await expect(replay.getByLabel("Replay round")).toHaveValue("1");
    await expect(replay.getByLabel("Replay position")).toHaveValue("0");
    await replay.getByRole("button", { name: "Close replay" }).tap();
    expect(requests).toEqual([]);
    await visitorContext.close();
  } finally {
    await context.close().catch(() => {});
    await visitorContext?.close().catch(() => {});
    await worker.dispose();
  }
});
