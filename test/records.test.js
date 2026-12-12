import assert from "node:assert/strict";
import { test } from "node:test";
import { tableStandings } from "../server/src/services/tableStandings.js";
import {
  applyCommand, createGame, getSummary, historyEntries, historyFor, publicGame, upgradeHistory,
} from "../server/src/services/gameService.js";

const config = { name: "Friday", players: ["A", "B", "C", "D"], weights: [5, 10, 15], rulesVersion: 2 };
const create = (options = {}) => createGame("ledger", { ...config, ...options }, 100);
const bids = { 1: 4, 2: 3, 3: 3, 4: 3 };
const zeros = { 1: 0, 2: 0, 3: 0, 4: 0 };

// Each seat holds one complete suit. Spades take all thirteen tricks.
function makeLog(players, firstSeat) {
  return ["2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K", "A"].map((rank, i) => ({
    winner: 0,
    plays: [0, 1, 2, 3].map(offset => {
      const seat = ((i ? 0 : firstSeat) + offset) % 4;
      return { seat, card: "SHCD"[seat] + rank, ...players[seat] };
    }),
  }));
}

test("side games retain independent numbers, transfers, and rosters across payment and mode changes", () => {
  const game = create();
  for (const [i, bid] of [8, 10, 9].entries()) {
    applyCommand(game, "set-bids", { round: 1, bids: { ...bids, 1: bid } }, 110 + 3 * i);
    assert.equal(game.highBid.displayNumber, i + 2);
    if (bid === 9) {
      applyCommand(game, "cancel-highbid", { round: 1 }, 118);
      continue;
    }
    const result = { round: 1, bidderId: "1", bidderWon: bid === 10 };
    applyCommand(game, "resolve-highbid", result, 111 + 3 * i);
    assert.throws(() => applyCommand(game, "resolve-highbid", result, 112 + 3 * i), /No pending/);
    if (bid === 8) applyCommand(game, "mark-paid", {}, 112);
  }
  assert.deepEqual(historyEntries(game).map(({ displayNumber, gameType, status }) => [displayNumber, gameType, status]), [
    [1, "regular", "In progress"], [2, "eight-bid", "Posted"], [3, "ten-bid", "Posted"], [4, "eight-bid", "Canceled"],
  ]);
  assert.deepEqual(historyFor(game, "1-1").payouts, { 1: -30, 2: 10, 3: 10, 4: 10 });
  const win = historyFor(game, "1-2");
  assert.equal(win.multiplier, 2);
  assert.deepEqual(win.payouts, { 1: 60, 2: -20, 3: -20, 4: -20 });
  assert.deepEqual(getSummary(game).payouts, win.payouts);
  assert.deepEqual(getSummary(game).regularPayouts, zeros);
  assert.deepEqual(historyFor(game, "1-3").logs, []);
  assert.throws(() => historyFor(game, "1-4"), /not found/);
  applyCommand(game, "substitute", { outgoingPlayerId: "4", incomingName: "E" }, 119);
  assert.equal(historyFor(game, "1-1").players[3].name, "D");
  for (let round = 1; round <= 5; round++) {
    const values = { 1: 4, 2: 3, 3: 3, 5: 3 };
    applyCommand(game, "set-bids", { round, bids: values }, 120 + 2 * round);
    applyCommand(game, "set-actuals", { round, actuals: values }, 121 + 2 * round);
  }
  applyCommand(game, "settle-game", {}, 132);
  const summary = getSummary(game);
  assert.deepEqual(summary.regularPayouts, { 1: 30, 2: -5, 3: -10, 4: 0, 5: -15 });
  assert.deepEqual(summary.payouts, { 1: 90, 2: -25, 3: -30, 4: -20, 5: -15 });
  const online = applyCommand(game, "group-next", {
    mode: "online", players: game.players, dealerId: "5", settings: { weights: [1, 2, 3] },
  }, 133);
  assert.equal(online.displayNumber, 5);
  assert.equal(online.gameId, "2");
  assert.deepEqual(getSummary(online).payouts, summary.payouts);
  assert.deepEqual(historyFor(game, "1-2").settlementConfig.weights, config.weights);
});

test("completed online logs validate every card and keep side deals out of regular history and live snapshots", () => {
  const game = create({ mode: "online" });
  const players = game.players;
  applyCommand(game, "start-online-side", { round: 1, players, bids: { ...bids, 2: 8 }, bidderId: "2" }, 101);
  applyCommand(game, "score-online-side", { round: 1, won: 0, remaining: 7 }, 102);
  assert.deepEqual(historyFor(game, "1-1").logs, []);
  const tricks = makeLog(players, 1);
  applyCommand(game, "close-online-side", { round: 1, tricks }, 103);
  assert.deepEqual(historyFor(game, "1-1").logs[0].tricks, tricks);
  assert.deepEqual(historyFor(game).logs, []);
  const actuals = { 1: 13, 2: 0, 3: 0, 4: 0 };
  for (let round = 1; round <= 5; round++) {
    const fields = { round, players, bids };
    applyCommand(game, "record-online-bids", fields, 104 + 2 * round);
    const log = makeLog(players, round % 4);
    if (round === 1) {
      for (const corrupt of [
        rows => rows.pop(),
        rows => { rows[0].winner = 1; },
        rows => { rows[0].plays[0].card = "S2"; },
        rows => { rows[0].plays[0].name = "Wrong"; },
        rows => rows[0].plays.reverse(),
      ]) {
        const copy = structuredClone(log);
        corrupt(copy);
        assert.throws(() => applyCommand(structuredClone(game), "record-online-round",
          { ...fields, actuals, tricks: copy }, 106), /Invalid completed trick log/);
      }
      log[2].plays[2] = { ...log[2].plays[2], name: "Sub", id: "5" };
    }
    applyCommand(game, "record-online-round", { ...fields, actuals, tricks: log }, 105 + 2 * round);
  }
  const persisted = JSON.parse(JSON.stringify(game));
  const regular = historyFor(persisted);
  assert.equal(regular.logs.length, 5);
  assert.equal(regular.logs[0].tricks[2].plays[2].name, "Sub");
  assert.equal(regular.logs[0].players[2].name, "C");
  assert.equal(regular.logs[4].tricks[12].plays[3].card, "DA");
  assert.equal(historyFor(persisted, "1-1").logs.length, 1);
  assert.equal("logs" in publicGame(game), false);
  assert.equal("sideGames" in publicGame(game), false);
});

test("practice games isolate both regular and high-call payouts from prior human balances", () => {
  const game = create();
  applyCommand(game, "set-bids", { round: 1, bids: { ...bids, 3: 8 } }, 101);
  applyCommand(game, "resolve-highbid", { round: 1, bidderId: "3", bidderWon: true }, 102);
  applyCommand(game, "finish-group-game", {}, 103);
  const practice = applyCommand(game, "group-next", {
    mode: "online", players: game.players, dealerId: "1", settings: game.settlementConfig,
  }, 104);
  const players = [game.players[0], ...["5", "6", "7"].map(id => ({ id, name: "Bot " + id, bot: true }))];
  applyCommand(practice, "seat-online-game", { players, dealerId: "1", practice: true, settings: config }, 105);
  const before = getSummary(practice).payouts;
  assert.equal(before["3"], 30);
  applyCommand(practice, "start-online-side", {
    round: 1, players, bids: { 1: 10, 5: 2, 6: 2, 7: 2 }, bidderId: "1",
  }, 106);
  applyCommand(practice, "score-online-side", { round: 1, won: 10, remaining: 3 }, 107);
  applyCommand(practice, "close-online-side", { round: 1 }, 108);
  for (let round = 1; round <= 5; round++) {
    const values = { 1: 4, 5: 3, 6: 3, 7: 3 };
    applyCommand(practice, "record-online-round", { round, players, bids: values, actuals: values }, 110 + round);
  }
  const summary = getSummary(practice);
  assert.deepEqual(summary.payouts, before);
  assert.deepEqual(summary.settlement.payouts, []);
  assert.ok(Object.values(summary.gamePayouts).every(value => value === 0));
  assert.ok(historyEntries(practice).every(record => record.practice && !record.settlementApplied));
  assert.equal(historyFor(practice, "2-1").players[1].bot, true);
  assert.deepEqual(historyFor(practice, "2-1").payouts, { 1: 0, 5: 0, 6: 0, 7: 0 });
  const paid = applyCommand(practice, "group-next", {
    mode: "manual", players: game.players, dealerId: "2", settings: game.settlementConfig,
  }, 116);
  assert.equal(paid.practice, false);
  assert.equal(paid.displayNumber, 5);
  assert.deepEqual(getSummary(paid).payouts, before);
});

test("legacy event migration assigns numbers once without inventing deals or repeating transfers", () => {
  const game = create({ rulesVersion: 1 });
  applyCommand(game, "set-bids", { round: 1, bids: { ...bids, 1: 10 } }, 101);
  applyCommand(game, "resolve-highbid", { round: 1, bidderId: "1", bidderWon: false, stake: 0.125 }, 102);
  delete game.sideGames;
  delete game.displayNumber;
  const before = { ...game.balanceUnits };
  assert.equal(upgradeHistory(game, 7), 9);
  assert.equal(upgradeHistory(game, 1), 9);
  const side = historyFor(game, "1-1");
  assert.equal(side.displayNumber, 8);
  assert.equal(side.multiplier, 1);
  assert.deepEqual(side.payouts, { 1: -0.375, 2: 0.125, 3: 0.125, 4: 0.125 });
  assert.deepEqual(side.logs, []);
  assert.deepEqual(game.balanceUnits, before);
});

test("name uniqueness, switching guards and tie previews remain authoritative", () => {
  assert.throws(() => create({ players: ["A", "B", "C", " A "] }), /different name/);
  const game = create();
  assert.throws(() => applyCommand(game, "substitute", { outgoingPlayerId: "4", incomingName: "A" }, 101), /different name/);
  const online = applyCommand(structuredClone(game), "open-online", { settings: { ...config, showBacks: false } }, 102);
  assert.equal(online.displayNumber, 1);
  assert.equal(online.mode, "online");
  assert.equal(online.tableOptions.showBacks, false);
  assert.deepEqual(online.players, game.players);
  assert.throws(() => applyCommand(online, "open-online", {}, 103), /Finish the current game/);
  for (let round = 1; round <= 5; round++) {
    applyCommand(game, "set-bids", { round, bids: { ...bids, 2: 4 } }, 105 + 2 * round);
    applyCommand(game, "set-actuals", { round, actuals: { 1: 5, 2: 5, 3: 2, 4: 1 } }, 106 + 2 * round);
  }
  assert.throws(() => applyCommand(game, "open-online", {}, 120), /Finish the current game/);
  const summary = getSummary(game);
  assert.equal(historyEntries(game)[0].status, "Awaiting tie decision");
  for (const [id, choice] of [["1", { winnerId: "1" }], ["2", { winnerId: "2" }], ["split", { splitTie: true }]]) {
    const settled = applyCommand(structuredClone(game), "settle-game", choice, 121);
    assert.deepEqual(summary.tiePreviews[id].perPlayerDelta, getSummary(settled).payouts);
    assert.equal(getSummary(settled).pendingTie.length, 0);
  }
});

test("a side-only substitute does not invalidate the regular game's payout or reset timers", () => {
  const game = create({ mode: "online", pace: { bidSeconds: 0, playSeconds: 35 } });
  const players = game.players;
  const regular = round => applyCommand(game, "record-online-round", { players, round, bids, actuals: bids }, 10 * round + 100);
  regular(1);
  const other = [...players.slice(0, 3), { id: "5", name: "E" }];
  applyCommand(game, "start-online-side", { players: other, round: 2, bidderId: "5",
    bids: { 1: 2, 2: 1, 3: 1, 5: 8 } }, 111);
  applyCommand(game, "score-online-side", { round: 2, won: 0, remaining: 7 }, 112);
  applyCommand(game, "close-online-side", { round: 2 }, 113);
  for (let round = 2; round <= 5; round++) regular(round);
  assert.equal(game.settlementApplied, true);
  assert.deepEqual(getSummary(game).regularPayouts, { 1: 30, 2: -5, 3: -10, 4: -15, 5: 0 });
  assert.deepEqual(getSummary(game).payouts, { 1: 40, 2: 5, 3: 0, 4: -15, 5: -30 });
  const next = applyCommand(game, "group-next", { mode: "manual", players, dealerId: "4", settings: {} }, 170);
  assert.deepEqual(next.pace, game.pace);
});

test("the table shows earned points, misses only when certain, and credits the original bidder once", () => {
  const game = create({ mode: "online" });
  const players = game.players;
  const seats = players.map((player, i) => ({ ...player, bid: bids[player.id], wins: [5, 2, 0, 4][i] }));
  const standings = (phase) => tableStandings({
    seats, phase, round: 2, scores: { game: publicGame(game), summary: getSummary(game) },
  }).rows;
  applyCommand(game, "record-online-round", { players, round: 1, bids, actuals: bids }, 101);
  applyCommand(game, "record-online-bids", { players, round: 2, bids }, 102);
  Object.assign(seats[0], { id: "5", name: "E", bidderId: "1", bidderName: "A" });
  const live = standings("playing");
  assert.deepEqual(live.map(p => [p.name, p.points]), [["A", 8.1], ["D", 6.1], ["B", 3], ["C", 0]]);
  assert.equal(live[2].deal, undefined);
  assert.equal(live[3].deal, -3);
  applyCommand(game, "record-online-round", { players, round: 2, bids, actuals: { 1: 5, 2: 4, 3: 0, 4: 4 } }, 103);
  assert.equal(standings("between")[0].points, 8.1);
});

test("an eight or ten call shows only its own tricks and posted payout, even in the same round", () => {
  const game = create({ mode: "online" });
  const players = game.players;
  const seats = players.map((player, i) => ({ ...player, wins: i === 0 ? 13 : 0 }));
  for (const bid of [8, 10]) {
    const side = { bidder: 1, bid, outcome: null };
    const live = () => tableStandings({ seats, round: 1, side, scores: { game: publicGame(game), summary: getSummary(game) } });
    applyCommand(game, "start-online-side", { players, round: 1, bids: { ...bids, 2: bid }, bidderId: "2" }, 101);
    assert.ok(live().rows.every(p => p.payout === undefined && !("points" in p)));
    applyCommand(game, "score-online-side", { round: 1, won: 0, remaining: 0 }, 102);
    side.outcome = "LOSS";
    applyCommand(game, "close-online-side", { round: 1, tricks: makeLog(players, 1) }, 103);
    const { caller, number, rows, pool } = live();
    assert.equal(number, bid === 8 ? 2 : 3);
    assert.equal(caller.name, "B");
    assert.equal(pool, bid === 8 ? 30 : 60);
    assert.deepEqual(rows.map(p => p.payout), [pool / 3, pool / 3, pool / 3, -pool]);
  }
});

test("posted standings survive a vacant seat and a new occupant between deals", () => {
  const game = create({ mode: "online" });
  const players = game.players;
  const seats = [null, { id: "5", name: "E" }, ...players.slice(2)];
  const board = side => tableStandings({ seats, round: 1, side, phase: side ? "side-result" : "between",
    scores: { game: publicGame(game), summary: getSummary(game) } });
  applyCommand(game, "start-online-side", { players, round: 1, bids: { ...bids, 1: 10 }, bidderId: "1" }, 101);
  applyCommand(game, "score-online-side", { round: 1, won: 13, remaining: 0 }, 102);
  applyCommand(game, "close-online-side", { round: 1, tricks: makeLog(players, 0) }, 103);
  const side = board({ bidder: 0, bid: 10, outcome: "WIN", wins: [13, 0, 0, 0] });
  assert.equal(side.caller.name, "A");
  assert.equal(side.caller.wins, 13);
  assert.equal(side.remaining, 0);
  assert.deepEqual(side.rows.map(p => [p.id, p.payout]), [["1", 60], ["2", -20], ["3", -20], ["4", -20]]);
  applyCommand(game, "record-online-round", { players, round: 1, bids, actuals: bids }, 104);
  assert.deepEqual(board().rows.map(p => [p.name, p.wins, p.points]), [["A", 4, 4], ["B", 3, 3], ["C", 3, 3], ["D", 3, 3]]);
});
