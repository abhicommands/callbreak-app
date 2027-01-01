import { mutedContext, mutedPage } from "./muted.js";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { devices, expect, test } from "@playwright/test";
import { localWorker } from "../local-worker.js";
import { waitFor } from "../wait-for.js";

const names = ["Maya", "Kiran", "Ravi", "Nina"];

async function playOnlineGame(origin, id, actors) {
  const host = actors[0];
  async function command(action, value) {
    if (action === "next") await waitFor(() => host.view.revealUntil <= Date.now(), 10_000);
    const { revision, turn, turnVersion } = host.view;
    const actor = ["bid", "play"].includes(action) ? actors.find(({ view }) => view.seat === turn) : host;
    const response = await fetch(`${origin}/api/table/${id}/command`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${actor.token}`, "Idempotency-Key": randomUUID() },
      body: JSON.stringify({ revision, turnVersion, action, value: action === "play" ? actor.view.legal[0] : value }),
    });
    expect(response.status, await response.text()).toBe(200);
    await waitFor(() => actors.every(({ view }) => view.revision > revision));
  }

  // Drive the long sequence of moves with the four browsers' authenticated sessions.
  // The server automatically plays the final trick once all four hands have one card left.
  for (let round = 0; round <= 5; round++) {
    if (round) await command("next");
    expect(host.view.phase).toBe("bidding");
    for (const bid of round ? [3, 3, 3, 3] : [8, 1, 1, 1]) await command("bid", bid);
    expect(host.view.phase).toBe("playing");
    if (!round) expect(host.view.side.bid).toBe(8);
    for (let index = 0; index < 48; index++) await command("play");
    if (!round) {
      const result = host.page.getByRole("region", { name: "Side game results" });
      await expect(result).toBeVisible({ timeout: 10_000 });
      const scorecard = result.getByRole("table", { name: "Scorecard" });
      await expect(scorecard.locator("tbody tr")).toHaveCount(1);
      await expect(scorecard.locator("tbody tr td")).toHaveCount(4);
    }
    expect(host.view.phase).toBe(!round ? "side-result" : round < 5 ? "between" : "finished");
  }
  if (host.view.scores.summary.pendingTie.length) await command("settle", { splitTie: true });
}

test("one ledger keeps manual and online games, identities, history, and balances together", async ({ browser }, info) => {
  test.setTimeout(240_000);
  const worker = await localWorker();
  const phone = devices[browser.browserType().name() === "webkit" ? "iPhone SE" : "Pixel 7"];
  const contexts = [];
  try {
    await worker.start();

    // Create the permanent link, record a complete in-person game, and settle it.
    const creator = await mutedPage(browser, phone);
    await creator.goto(`${worker.origin}/ledger`);
    for (const [index, name] of names.entries()) await creator.getByRole("textbox", { name: `Player ${index + 1}`, exact: true }).fill(name);
    await creator.getByRole("button", { name: "Create Ledger" }).click();
    await expect(creator).toHaveURL(/\/ledger\/\d{6}$/);
    const ledgerUrl = creator.url();
    const id = ledgerUrl.split("/").at(-1);
    expect(id).toMatch(/^[1-9]\d{5}$/);
    const read = (path) => fetch(`${worker.origin}/api/ledger/${id}/${path}`).then((response) => response.json());
    for (let round = 1; round <= 5; round++) {
      const card = creator.getByRole("region", { name: `Round ${round}`, exact: true });
      for (const [index, value] of [4, 3, 3, 3].entries()) {
        await card.getByLabel(`Bid for ${names[index]}`).fill(String(value));
      }
      await card.getByRole("button", { name: "Set Bids", exact: true }).click();
      for (const [index, value] of [4, 3, 3, 3].entries()) {
        await card.getByLabel(`Actual for ${names[index]}`).fill(String(value));
      }
      await card.getByRole("button", { name: "Set Actuals (sum 13)", exact: true }).click();
    }
    await creator.getByRole("button", { name: "Resolve Game (apply payouts)" }).click();
    await creator.getByRole("button", { name: "History", exact: true }).tap();
    await expect(creator.getByRole("heading", { name: "Game payouts" })).toBeVisible();
    const manual = await read("snapshot");
    await creator.close();

    // All four identities move to new devices using the same permanent link.
    const actors = [];
    for (const name of names) {
      const context = await mutedContext(browser, phone);
      contexts.push(context);
      const page = await context.newPage();
      page.setDefaultTimeout(12_000);
      const actor = { page };
      actors.push(actor);
      page.on("websocket", (socket) => {
        if (!socket.url().endsWith(`/api/table/${id}/socket`)) return;
        socket.on("framereceived", ({ payload }) => {
          if (typeof payload !== "string" || !payload.startsWith("{")) return;
          const data = JSON.parse(payload);
          if (data.seats) actor.view = data;
        });
      });
      await page.goto(ledgerUrl);
      await page.getByLabel("Your registered name").fill(name);
      await page.getByRole("button", { name: "Join as player" }).tap();
      if (name === names[0]) {
        await page.getByRole("button", { name: "Play online", exact: true }).tap();
        await page.getByText("Rules & payouts", { exact: true }).tap();
        await page.getByRole("button", { name: "Untimed" }).tap();
        await page.getByRole("button", { name: "Create online game" }).tap();
        await expect(page).toHaveURL(ledgerUrl.replace("/ledger/", "/play/"));
        await expect(page.getByRole("code")).toHaveText(/^\d{6}$/);
      }
      await expect(page).toHaveURL(ledgerUrl.replace("/ledger/", "/play/"));
      await expect(page.getByText("You · Online")).toBeVisible();
      actor.token = await page.evaluate((key) => localStorage.getItem(key), `callbreak:table:seat:${id}`);
    }
    const owner = actors[0].page;
    const reader = actors[1].page;
    const reading = reader.getByRole("dialog", { name: "Table ledger" });
    await reader.getByRole("link", { name: "Open ledger" }).tap();
    await expect(reading.getByRole("button", { name: "Back to lobby" })).toBeVisible();
    await reader.getByLabel("Past game").selectOption("1");
    await owner.getByRole("button", { name: "Start game" }).tap();
    await expect(reading.getByRole("button", { name: "Back to game" })).toBeVisible();
    await expect(reading.getByText(/^(Game started|Your turn)$/)).toBeVisible();
    await expect(reader.getByLabel("Past game")).toHaveValue("1");
    await reading.getByRole("button", { name: "Back to game" }).tap();
    for (const { page } of actors) await expect(page.getByRole("region", { name: "Your hand" }).getByText("13 cards")).toBeVisible();
    await waitFor(() => actors.every(({ view }) => view?.phase === "bidding"));
    const { seats, dealer } = actors[0].view;
    expect(seats[dealer].id).toBe(manual.game.roundInfo[5].bidderOrder[0]);
    await playOnlineGame(worker.origin, id, actors);
    await expect(owner.getByRole("region", { name: "Game results" })).toBeVisible({ timeout: 10_000 });
    const onlineBidderOrder = actors[0].view.scores.game.roundInfo[1].bidderOrder;
    const sideRecord = await read("history/2-1");
    if (process.env.TABLE_SCREENSHOTS) await owner.screenshot({ path: `.tooling/screens/${info.project.name}-finish.png`, scale: "css" });
    const pageCount = owner.context().pages().length;
    await owner.getByRole("link", { name: "Open ledger" }).first().tap();
    const tableLedger = owner.getByRole("dialog", { name: "Table ledger" });
    await expect(tableLedger).toBeVisible();
    await expect(tableLedger.getByRole("button", { name: "Back to results" })).toBeVisible();
    await expect(tableLedger.getByRole("button", { name: "History", exact: true })).toHaveAttribute("aria-pressed", "true");
    await expect(owner.context().pages()).toHaveLength(pageCount);
    for (const [gameId, number, round] of [["2", 2, 5], ["2-1", 3, 1]]) {
      await owner.getByLabel("Past game").selectOption(gameId);
      const article = tableLedger.locator(".game-record");
      await expect(article.getByRole("heading", { name: new RegExp("^Game " + number + " ·") })).toBeVisible();
      const scorecard = article.getByRole("table", { name: "Scorecard" });
      await expect(scorecard.locator("tbody tr")).toHaveCount(round);
      if (round === 5) {
        expect(await scorecard.locator("thead th").evaluateAll(headers =>
          headers.map(({ dataset }) => dataset.playerId))).toEqual(onlineBidderOrder);
      } else {
        await expect(scorecard.locator("thead th").first()).toHaveAttribute("data-player-id", sideRecord.bidderId);
      }
      await article.getByRole("button", { name: "Game Log" }).tap();
      const log = owner.getByRole("dialog", { name: `Game ${number} log` });
      await expect(log.getByRole("table", { name: `Round ${round} cards` }).getByRole("row")).toHaveCount(5);
      await expect(log.locator(".record-card")).toHaveCount(52);
      await expect(log.locator("[data-won]")).toHaveCount(13);
      await expect(log.locator("[data-led]")).toHaveCount(13);
      const logDownload = owner.waitForEvent("download");
      await log.getByRole("button", { name: "Export game log as JSON" }).tap();
      const download = await logDownload;
      expect(download.suggestedFilename()).toBe(`callbreak-game-${number}.json`);
      const downloadPath = await download.path();
      const gameLog = JSON.parse(await readFile(downloadPath, "utf8"));
      expect(gameLog).toMatchObject({
        format: "callbreak-game-log",
        version: 1,
        gameNumber: number,
        gameType: round === 5 ? "regular" : "eight-bid",
      });
      expect(gameLog.rounds).toHaveLength(round === 5 ? 5 : 1);
      expect(gameLog.rounds[0].tricks).toHaveLength(13);
      expect(gameLog.rounds[0].tricks.flatMap(({ plays }) => plays)).toHaveLength(52);
      expect(JSON.stringify(gameLog)).not.toMatch(/seriesId|token|credential|balance/i);
      const checkLogRows = async deal => {
        const rows = log.getByRole("rowheader");
        await expect(rows.locator(".log-player-name")).toHaveText(names);
        await expect(rows.locator(".log-count")).toHaveText(deal.players.map(({ wins, bid }) => `${wins}/${bid}`));
        for (const player of deal.players) {
          expect(player.wins).toBe(deal.tricks.filter(trick => trick.winnerSeat === player.seat).length);
          expect(player.bid).toBe(round === 5 ? 3 : sideRecord.bids[player.id]);
        }
      };
      await checkLogRows(gameLog.rounds.at(-1));
      if (round === 5) {
        const portrait = owner.viewportSize();
        await owner.setViewportSize({ width: 844, height: 390 });
        await expect(log.getByRole("columnheader")).toHaveCount(14);
        await expect(log.getByRole("rowheader").locator(".log-player-name")).toHaveText(names);
        if (process.env.TABLE_SCREENSHOTS) await owner.screenshot({
          path: `.tooling/screens/${info.project.name}-round-five.png`, scale: "css",
        });
        await owner.setViewportSize(portrait);
        await log.getByRole("button", { name: "Previous round" }).tap();
        await expect(log.getByRole("table", { name: "Round 4 cards" })).toBeVisible();
        await checkLogRows(gameLog.rounds[3]);
      }
      await log.getByRole("button", { name: "Close game log" }).tap();
    }
    const history = await read("history");
    expect(history.games.map(({ gameType, mode, status }) => [gameType, mode, status])).toEqual([
      ["regular", "manual", "Posted"], ["regular", "online", "Posted"], ["eight-bid", "online", "Posted"],
    ]);
    const regular = await read("history/2");
    const side = await read("history/2-1");
    expect(regular.logs).toHaveLength(5);
    expect(side.logs).toHaveLength(1);
    for (const log of [...regular.logs, ...side.logs]) {
      expect(log.tricks).toHaveLength(13);
      expect(new Set(log.tricks.flatMap(({ plays }) => plays.map(({ card }) => card))).size).toBe(52);
    }
    const online = await read("snapshot");
    for (const { id } of manual.game.players) {
      expect(online.summary.payouts[id]).toBeCloseTo(
        manual.summary.payouts[id] + side.payouts[id] + regular.ledger.summary.regularPayouts[id]);
    }

    // The host can prepare a rematch without starting a new game or
    // interrupting someone reading the finished game's history.
    await reader.getByRole("link", { name: "Open ledger" }).first().tap();
    await expect(reading.getByRole("button", { name: "Back to results" })).toBeVisible();
    await reading.getByRole("button", { name: "Play", exact: true }).tap();
    await expect(reading.getByRole("button", { name: /Play online|Play in person|Return to game/ })).toHaveCount(0);
    await reading.getByRole("button", { name: "History", exact: true }).tap();
    await tableLedger.getByRole("button", { name: "Play", exact: true }).tap();
    await expect(tableLedger.getByRole("button", { name: "Play in person", exact: true })).toBeVisible();
    await tableLedger.getByRole("button", { name: "Play online", exact: true }).tap();
    await expect(owner.getByRole("button", { name: "Start game" })).toBeEnabled();
    await expect(owner.getByText("Timers & payouts", { exact: true })).toBeVisible();
    await expect(owner.getByText("Manage table", { exact: true })).toBeVisible();
    await expect(reading.getByRole("button", { name: "Back to lobby" })).toBeVisible();
    await expect(reading.getByLabel("Past game")).toHaveValue("2");
    const waiting = actors[2].page.getByRole("region", { name: "Game results" });
    await expect(waiting.getByRole("status")).toHaveText("The host is setting up the next game.");
    await expect(waiting.getByRole("table", { name: "Scorecard" }).locator("tbody tr")).toHaveCount(5);
    expect((await read("history")).games).toHaveLength(3);
    await owner.getByRole("link", { name: "Open ledger" }).tap();
    await tableLedger.getByRole("button", { name: "Play", exact: true }).tap();
    await tableLedger.getByRole("button", { name: "Play in person", exact: true }).tap();
    await tableLedger.getByRole("button", { name: "Create in-person game" }).tap();
    await expect(owner.getByText("Game 4", { exact: true }).first()).toBeVisible();
    await expect(reader).toHaveURL(ledgerUrl);
    await expect(reader.getByRole("link", { name: "Spectate game", exact: true })).toBeVisible();
    expect((await fetch(worker.origin + "/api/table/" + id)).status).toBe(404);
    const resumed = await read("snapshot");
    expect(resumed.game.players).toEqual(manual.game.players);
    expect(resumed.game.roundInfo[1].dealerId).toBe(online.game.roundInfo[5].bidderOrder[0]);
    expect(resumed.summary.payouts).toEqual(online.summary.payouts);
    expect((await read("history")).games.map((entry) => entry.gameId)).toEqual(["1", "2", "2-1", "3"]);
    await owner.getByRole("button", { name: "History", exact: true }).tap();
    await owner.getByLabel("Past game").selectOption("1");
    await expect(owner.locator(".game-record h3").first()).toHaveText(/^Game 1 ·/);
    await expect(owner.locator(".game-record").getByRole("button", { name: "Game Log" })).toHaveCount(0);
  } finally {
    await Promise.all(contexts.map((context) => context.close()));
    await worker.dispose();
  }
});
