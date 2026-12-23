import { mutedContext } from "./muted.js";
import { devices, expect, test } from "@playwright/test";
import { createGame, applyCommand, historyEntries, historyFor } from "../../server/src/services/gameService.js";
import { gameLogExport } from "../../client/src/pages/game/components/gameLogExport.js";
import { localWorker } from "../local-worker.js";

const players = ["1", "2", "3", "4"].map((id, seat) => ({ id, name: `Player ${seat + 1}` }));
const bids = { 1: 4, 2: 3, 3: 3, 4: 3 };
const tricks = Array.from({ length: 13 }, (_, number) => {
  const lead = number === 0 ? 1 : 0;
  const order = [0, 1, 2, 3].map((_, offset) => (lead + offset) % 4);
  return {
    winner: 0,
    plays: order.map((seat) => ({
      seat,
      ...players[seat],
      card: "SHCD"[seat] + ["2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K", "A"][number],
    })),
  };
});

function playedGame(number) {
  const game = createGame("table", {
    name: "Analyzer fixture",
    players: players.map(({ name }) => name),
    weights: [1, 2, 3],
    rulesVersion: 2,
    mode: "online",
  }, number * 100);
  game.gameIndex = number;
  game.gameId = String(number);
  game.displayNumber = number;
  applyCommand(game, "record-online-bids", { round: 1, players: game.players, bids }, number * 100 + 1);
  applyCommand(game, "record-online-round", {
    round: 1, players: game.players, bids, actuals: { 1: 13, 2: 0, 3: 0, 4: 0 }, tricks,
  }, number * 100 + 2);
  return game;
}

test("mobile analyzer imports a game log and reads paged public ledger history", async ({ browser }) => {
  const worker = await localWorker();
  const phone = devices[browser.browserType().name() === "webkit" ? "iPhone SE" : "Pixel 7"];
  const context = await mutedContext(browser, phone);
  const page = await context.newPage();
  const first = playedGame(1);
  const second = playedGame(2);
  const entries = [...historyEntries(first), ...historyEntries(second)];
  const allGets = [];
  try {
    await worker.start();
    await page.route("**/api/ledger/*/history**", async (route) => {
      const url = new URL(route.request().url());
      allGets.push({ method: route.request().method(), path: `${url.pathname}${url.search}` });
      if (url.pathname.endsWith("/history/2")) {
        return route.fulfill({ json: historyFor(second, "2") });
      }
      if (url.pathname.endsWith("/history/1")) {
        return route.fulfill({ json: historyFor(first, "1") });
      }
      if (url.searchParams.has("before")) {
        return route.fulfill({ json: { currentGameId: "2", games: [entries[0]], nextBefore: null } });
      }
      return route.fulfill({ json: { currentGameId: "2", games: [entries.find(({ gameIndex }) => gameIndex === 2)], nextBefore: 1 } });
    });
    await page.goto(worker.origin);
    const shot = async label => {
      if (process.env.TABLE_SCREENSHOTS) await page.screenshot({
        path: ".tooling/screens/analyzer-" + browser.browserType().name() + "-" + label + ".png", fullPage: true, scale: "css",
      });
    };
    await expect(page.getByRole("link", { name: "Callbreak Analyzer" })).toBeVisible();
    await page.getByRole("link", { name: "Callbreak Analyzer" }).tap();
    await expect(page).toHaveURL(/\/analyzer$/);
    await expect(page.getByRole("tab", { name: "Game log" })).toHaveAttribute("aria-selected", "true");
    await page.getByLabel("Game log JSON").setInputFiles({
      name: "game.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(gameLogExport(historyFor(first, "1")))),
    });
    await shot("input");
    await page.getByRole("button", { name: "Analyze game" }).tap();
    await expect(page.getByRole("heading", { name: "Game 1" })).toBeVisible();
    await expect(page.getByText("56 decisions", { exact: true })).toBeVisible();
    const player = page.getByRole("combobox", { name: "Player", exact: true });
    await expect(player).toBeVisible();
    await expect(page.getByRole("table", { name: "Estimated outcomes" })).toBeVisible();
    await shot("bid");
    await player.selectOption("2");
    await page.getByRole("combobox", { name: "Show", exact: true }).selectOption("play");
    const choices = page.getByRole("combobox", { name: "Decision", exact: true });
    await expect(choices.getByRole("option")).toHaveCount(13);
    const replay = page.getByRole("dialog", { name: "Game replay" });
    const replayMove = page.getByRole("button", { name: "Replay this move" });
    await replayMove.tap();
    await expect(replay.getByLabel("Replay position")).toHaveValue("1");
    await expect(replay.getByRole("img", { name: "Player 2 played 2 of hearts" })).toBeVisible();
    await replay.getByRole("button", { name: "Close replay" }).tap();
    await page.getByRole("combobox", { name: "Compare with" }).selectOption("HA");
    await page.getByText("Effect on other players").tap();
    await page.getByText("Hindsight · Who could win this trick?").tap();
    await expect(page.getByRole("table", { name: "Replay with recorded hands" }).getByText("A♥")).toBeVisible();
    await page.getByText("Card count · 39 unseen").tap();
    await expect(page.getByRole("combobox", { name: "Possible cards" })).toBeVisible();
    await shot("play");
    await choices.selectOption({ index: 12 });
    await expect(page.getByRole("region", { name: "Decision review" }).getByText("Forced", { exact: true })).toBeVisible();
    await replayMove.tap();
    await expect(replay.getByLabel("Replay position")).toHaveValue("62");
    await expect(replay.getByRole("img", { name: "Player 2 played A of hearts" })).toBeVisible();
    await replay.getByRole("button", { name: "Close replay" }).tap();
    await expect(choices).toHaveValue("1/53");
    expect(allGets).toHaveLength(0);
    await page.getByRole("button", { name: "New analysis" }).tap();

    await page.getByLabel("Game log JSON").setInputFiles({
      name: "bad.json", mimeType: "application/json", buffer: Buffer.from("{bad json"),
    });
    await page.getByRole("button", { name: "Analyze game" }).tap();
    await expect(page.getByRole("alert")).toBeVisible();

    await page.getByRole("tab", { name: "Ledger" }).tap();
    await page.getByRole("textbox", { name: "Ledger link or code" }).fill(`${worker.origin}/ledger/${"a".repeat(32)}`);
    await page.getByRole("button", { name: "Analyze ledger" }).tap();
    await expect(page.getByRole("heading", { name: "Game 2" })).toBeVisible();
    await expect(page.getByLabel("Game", { exact: true })).toHaveValue("2");
    await page.getByLabel("Game", { exact: true }).selectOption("1");
    await expect(page.getByRole("heading", { name: "Game 1" })).toBeVisible();
    await expect(page.getByRole("button", { name: "New analysis" })).toBeVisible();
    expect(allGets.every(({ method }) => method === "GET")).toBe(true);
    expect(allGets.some(({ path }) => path.includes("/history?"))).toBe(true);
    expect(allGets.some(({ path }) => path.includes("before="))).toBe(true);
    expect(allGets.some(({ path }) => path.endsWith("/history/2"))).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);
    await page.setViewportSize({ width: 320, height: 640 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);
  } finally {
    await context.close();
    await worker.dispose();
  }
});
