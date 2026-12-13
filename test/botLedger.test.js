import assert from "node:assert/strict";
import { test } from "node:test";
import { gameLogExport } from "../client/src/pages/game/components/gameLogExport.js";
import { applyCommand, createGame, getSummary, historyFor, publicGame } from "../server/src/services/gameService.js";
import { transfer } from "../server/src/utils/gameLogic.js";

const settings = {
  name: "Friday", players: ["A", "B", "C", "D"], mode: "online", botIds: ["3", "4"],
  rulesVersion: 2, weights: [5, 10, 15], practice: false,
};
const create = options => createGame("ledger", { ...settings, ...options }, 1);

function finish(game, bids) {
  for (let round = 1; round <= 5; round++) {
    const deal = { round, bids, players: game.players };
    applyCommand(game, "record-online-bids", deal, 10 + 2 * round);
    applyCommand(game, "record-online-round", { ...deal, actuals: bids }, 11 + 2 * round);
  }
}

test("bot payouts post normally and a later human-only settlement recovers the original human debts", () => {
  const game = create();
  applyCommand(game, "start-online-side", { round: 1, players: game.players, bidderId: "2",
    bids: { 1: 2, 2: 8, 3: 1, 4: 1 } }, 2);
  applyCommand(game, "score-online-side", { round: 1, won: 8, remaining: 5 }, 3);
  applyCommand(game, "close-online-side", { round: 1 }, 4);
  finish(game, { 1: 4, 2: 3, 3: 3, 4: 3 });
  const summary = getSummary(game);
  assert.equal(historyFor(game, "1-1").status, "Posted");
  assert.deepEqual(historyFor(game, "1-1").payouts, { 1: -10, 2: 30, 3: -10, 4: -10 });
  assert.deepEqual(summary.regularPayouts, { 1: 30, 2: -5, 3: -10, 4: -15 });
  assert.deepEqual(summary.payouts, { 1: 20, 2: 25, 3: -20, 4: -25 });
  assert.deepEqual(summary.gamePayouts, summary.payouts);
  assert.equal("botTransferUnits" in publicGame(game), false);

  // Both people are creditors after netting. Dropping bots from that list
  // would erase A's 10 owed to B and B's 5 owed to A.
  assert.deepEqual(summary.transfersDue, [
    { from: "3", to: "1", amount: 20 }, { from: "4", to: "2", amount: 25 },
  ]);
  const people = [{ from: "1", to: "2", amount: 5 }];
  assert.deepEqual(summary.transfersWithoutBots, people);
  const players = [...game.players.slice(0, 2), { id: "5", name: "E" }, { id: "6", name: "F" }];
  const next = applyCommand(game, "group-next", { mode: "manual", players, dealerId: "1" }, 22);
  assert.deepEqual(getSummary(next).transfersWithoutBots, people);
  assert.throws(() => applyCommand(next, "mark-paid", { withoutBots: "yes" }, 23), /exclude bots/);
  applyCommand(next, "mark-paid", { withoutBots: true }, 24);
  const [receipt] = historyFor(next).ledger.game.payments;
  assert.equal(receipt.withoutBots, true);
  assert.deepEqual(receipt.transfers, people);
  assert.equal(receipt.waivedBotTransfers.length, 4);
  assert.deepEqual(receipt.waivedBotTransfers, summary.botTransfers);
  assert.equal(getSummary(next).transfersWithoutBots, undefined);
  assert.ok(Object.values(getSummary(next).payouts).every(value => value === 0));
  assert.throws(() => applyCommand(next, "mark-paid", { withoutBots: true }, 25), /already paid/);
  assert.deepEqual(getSummary(game).transfersWithoutBots, people);
});

test("a bot's ten-bid loss can be waived with zero payments and replays in exact units", () => {
  const config = { ...settings, botIds: ["2", "3", "4"], weights: [0.001, 0, 0], stake: 0.001 };
  for (const restoring of [false, true]) {
    const game = createGame("ledger", config, 1, restoring);
    const run = (action, payload, at) => applyCommand(game, action, payload, at, restoring);
    run("start-online-side", { round: 1, players: game.players, bidderId: "2", bids: { 1: 1, 2: 10, 3: 1, 4: 1 } }, 2);
    run("score-online-side", { round: 1, won: 0, remaining: 9 }, 3);
    run("close-online-side", { round: 1 }, 4);
    assert.deepEqual(game.balanceUnits, { 1: 1, 2: -2, 3: 1, 4: 0 });
    assert.deepEqual(getSummary(game).transfersWithoutBots, []);
    run("mark-paid", { withoutBots: true }, 5);
    assert.deepEqual(game.payments, [{ at: 5, withoutBots: true, transfers: [], waivedBotTransfers: [
      { from: "2", to: "1", amount: 0.000001 }, { from: "2", to: "3", amount: 0.000001 },
    ] }]);
    assert.deepEqual(game.balanceUnits, { 1: 0, 2: 0, 3: 0, 4: 0 });
  }
});

test("bot transfers can cancel the entire net ledger without canceling person-to-person debts", () => {
  const game = create();
  transfer(game, "1", "2", 5_000_000);
  transfer(game, "2", "3", 5_000_000);
  transfer(game, "3", "1", 5_000_000);
  assert.deepEqual(getSummary(game).transfersDue, []);
  assert.deepEqual(getSummary(game).transfersWithoutBots, [{ from: "1", to: "2", amount: 5 }]);
  const copy = structuredClone(game);
  applyCommand(copy, "mark-paid", {}, 5);
  assert.deepEqual(copy.payments, [{ at: 5, transfers: [] }]);
  assert.equal(getSummary(copy).transfersWithoutBots, undefined);
  transfer(game, "1", "3", 5_000_000);
  transfer(game, "3", "2", 5_000_000);
  assert.equal(getSummary(game).transfersWithoutBots, undefined);
  assert.throws(() => applyCommand(game, "mark-paid", { withoutBots: true }, 6), /no bot balances/);
  assert.deepEqual(getSummary(game).transfersDue, [{ from: "1", to: "2", amount: 5 }]);
});

test("a bot tied for first can split the payout and normal payment clears both ledgers", () => {
  const game = create({ botIds: ["2"] });
  finish(game, { 1: 4, 2: 4, 3: 3, 4: 2 });
  assert.deepEqual(getSummary(game).pendingTie.map(player => player.id), ["1", "2"]);
  applyCommand(game, "settle-game", { splitTie: true }, 22);
  const summary = getSummary(game);
  assert.deepEqual(summary.payouts, { 1: 12.5, 2: 12.5, 3: -10, 4: -15 });
  assert.deepEqual(summary.transfersWithoutBots, [
    { from: "3", to: "1", amount: 5 }, { from: "4", to: "1", amount: 7.5 },
  ]);
  applyCommand(game, "mark-paid", {}, 23);
  assert.deepEqual(game.payments, [{ at: 23, transfers: summary.transfersDue }]);
  assert.equal(getSummary(game).transfersWithoutBots, undefined);
  assert.ok(Object.values(getSummary(game).payouts).every(value => value === 0));
});

test("auto-awards expose only the completed bid explanations and export no unplayed cards", () => {
  const game = create();
  const bids = { 1: 3, 2: 2, 3: 2, 4: 2 };
  const botDecisions = [2, 3].map(seat => ({
    seat, trick: 0, value: 2, samples: 36, reason: "Projected a safe call.", alternative: 3,
  }));
  const event = { round: 1, players: game.players, bids, botDecisions };
  applyCommand(game, "award-online-round", event, 2);
  const current = publicGame(game);
  assert.equal(current.hasGameLog, true);
  assert.ok(!("logs" in current));
  assert.ok(!JSON.stringify(current).includes("Projected a safe call."));
  const [round] = gameLogExport(historyFor(game)).rounds;
  assert.equal(round.autoAward, true);
  assert.deepEqual(round.botDecisions, botDecisions);
  assert.deepEqual(round.tricks, []);
  assert.deepEqual(round.players.map(p => p.points), [3.1, 2.1, 2.1, 2.1]);
  for (const invalid of [{ seat: 0 }, { trick: 1 }, { value: 3 }, { samples: -2 }, { reason: "" }]) {
    assert.throws(() => applyCommand(create(), "award-online-round", {
      ...event, botDecisions: [{ ...botDecisions[0], ...invalid }],
    }, 2, true), /Invalid bot decision log/);
  }
});
