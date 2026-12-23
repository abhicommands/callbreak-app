import assert from "node:assert/strict";
import { test } from "node:test";
import { gameLogExport } from "../client/src/pages/game/components/gameLogExport.js";
import { reviewGame } from "../server/src/services/analysis/reviewGame.js";
import { projection } from "../server/src/services/analysis/projections.js";
import { ledgerCode, ledgerInput, ledgerReader } from "../client/src/pages/analyzer/sources.js";
import { calcPoints } from "../server/src/utils/gameLogic.js";
import { applyCommand, createGame, historyFor } from "../server/src/services/gameService.js";

function makeRoundLog({ autoAward = false, round = 1, substitute = false } = {}) {
  const game = createGame("analysis-fixture", {
    name: "Review", players: ["A", "B", "C", "D"], weights: [5, 10, 15], mode: "online", rulesVersion: 2,
  }, 100);
  const players = game.players;
  const awardBids = { 1: 3, 2: 2, 3: 2, 4: 2 };
  const bids = autoAward ? awardBids : { 1: 4, 2: 2, 3: 2, 4: 2 };
  if (round === 5 && !autoAward) {
    for (let completedRound = 1; completedRound < 5; completedRound += 1) {
      applyCommand(game, "award-online-round", { round: completedRound, players, bids: awardBids }, 100 + completedRound);
    }
  }
  if (autoAward) {
    applyCommand(game, "award-online-round", { round, players, bids }, 101);
    return gameLogExport(historyFor(game));
  }
  const ranks = ["2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K", "A"];
  const tricks = Array.from({ length: 13 }, (_, index) => ({
    winner: 0,
    plays: (index === 0 ? [1, 2, 3, 0] : [0, 1, 2, 3]).map(seat => ({
      ...players[seat], seat, card: "SHCD"[seat] + ranks[index],
    })),
  }));
  applyCommand(game, "record-online-round", {
    round, players, bids, actuals: { 1: 13, 2: 0, 3: 0, 4: 0 }, tricks,
  }, 101);
  if (substitute) Object.assign(game.logs.at(-1).tricks[0].plays[3], { id: "5", name: "Substitute" });
  return gameLogExport(historyFor(game));
}

test("review reconstructs recorded rounds and exposes legal bid and play choices", () => {
  const review = reviewGame(makeRoundLog());
  assert.equal(review.rounds.length, 1);
  assert.equal(review.rounds[0].decisions.length, 56);
  const bids = review.rounds[0].decisions.filter(decision => decision.kind === "bid");
  assert.deepEqual(bids.map(decision => decision.seat), [1, 2, 3, 0]);
  assert.ok(bids.every(decision => decision.options.length > 0));
  const firstBidValues = bids.find(decision => decision.seat === 1).options.map(option => option.value);
  assert.deepEqual(firstBidValues, [...new Set(firstBidValues)].sort((a, b) => a - b));
  assert.ok(firstBidValues.includes(1) && firstBidValues.includes(13));
  const lastBidValues = bids.at(-1).options.map(option => option.value);
  assert.ok(lastBidValues.every(value => value >= 3), "the last bidder must keep the total at nine");
  const last = bids.at(-1);
  assert.ok(last.options[0].award > .999);
  assert.ok(Math.abs(last.options[0].effects[0].points - 3.1) < 1e-6);
  assert.deepEqual(last.bids, [null, 2, 2, 2]);
  assert.equal(last.grade, "review");
  assert.equal(last.best, 10, "thirteen spades can secure the doubled side payout");
  const firstPlay = review.rounds[0].decisions.find(decision => decision.kind === "play");
  assert.equal(firstPlay.trick, 1);
  assert.equal(firstPlay.actual, "H2");
  assert.ok(firstPlay.options.some(option => option.value === firstPlay.actual));
  assert.equal(firstPlay.hand.length, 13);
  assert.equal(firstPlay.options[0].effects.length, 4);
  assert.ok(Math.abs(firstPlay.options[0].effects.reduce((sum, effect) => sum + effect.net, 0)) < 1e-7);
  assert.equal(Object.keys(firstPlay.unseen).length, 39);
  assert.deepEqual(firstPlay.options[0].winners, [0]);
  assert.equal(firstPlay.options[0].replay[0].wins, 13);
  assert.ok(review.rounds[0].decisions.slice(-4).every(d => d.grade === "forced"));
  assert.ok(review.rounds[0].decisions.some(d => d.searched));
});

test("review records exact-nine automatic awards without fabricating decisions", () => {
  const log = makeRoundLog({ autoAward: true });
  log.rounds[0].players[1].bot = true;
  log.rounds[0].botDecisions = [{ seat: 1, trick: 0, value: 2, reason: "Bidding two" }];
  const review = reviewGame(log);
  assert.equal(review.rounds.length, 1);
  assert.equal(review.rounds[0].decisions.length, 0);
  assert.equal(review.rounds[0].bidNotes[1], "Bidding two");
});

test("review rejects duplicate logged cards", () => {
  const log = makeRoundLog();
  log.rounds[0].tricks[0].plays[1].card = log.rounds[0].tricks[0].plays[0].card;
  assert.throws(() => reviewGame(log));
});

test("review keeps the logged seat when a substitute played the card", () => {
  const log = makeRoundLog({ substitute: true });
  assert.equal(log.rounds[0].tricks[0].plays[3].id, "5");
  const review = reviewGame(log);
  const play = review.rounds[0].decisions.find(decision => decision.kind === "play" && decision.trick === 1 && decision.seat === 0);
  assert.deepEqual(play.actor, { id: "5", name: "Substitute" });
});

test("review allows every bid in the final round and reconstructs its trick order", () => {
  const review = reviewGame(makeRoundLog({ round: 5 }));
  assert.equal(review.rounds.length, 5);
  const bids = review.rounds.at(-1).decisions.filter(decision => decision.kind === "bid");
  assert.ok(bids.at(-1).options.some(option => option.value === 1));
  assert.equal(bids.at(-1).options.find(option => option.value === 3).award, 0);
  const plays = review.rounds.at(-1).decisions.filter(decision => decision.kind === "play");
  assert.equal(plays[0].seat, 1);
  assert.equal(plays[1].seat, 2);
});

test("the grade cannot see later bids, notes, other hands or the order the hand was played", () => {
  const log = makeRoundLog();
  const baseline = reviewGame(log).rounds[0].decisions;
  const changed = structuredClone(log);
  const row = changed.rounds[0];
  row.players[0].bid = 5;
  row.players[0].points = calcPoints(5, 13);
  row.players[1].bot = true;
  row.botDecisions = [{ seat: 1, trick: 0, value: 2, reason: "Always play this card." }];
  for (const trick of row.tricks) {
    for (const play of trick.plays) {
      if (play.seat === 2 || play.seat === 3) play.card = (play.seat === 2 ? "D" : "C") + play.rank;
    }
  }
  const last = row.tricks[12].plays[1];
  const first = row.tricks[0].plays[0];
  [first.card, last.card] = [last.card, first.card];
  const next = reviewGame(changed).rounds[0].decisions;
  assert.equal(next[0].botNote, "Always play this card.");
  assert.deepEqual(next[0].options, baseline[0].options);
  assert.notDeepEqual(next[4].bids, baseline[4].bids);
  row.players[0] = log.rounds[0].players[0];
  const played = reviewGame(changed).rounds[0].decisions[4];
  assert.notEqual(played.actual, baseline[4].actual);
  assert.deepEqual(played.options.map(o => o.effects), baseline[4].options.map(o => o.effects));
});

test("side-game history reads only earlier scores, keeps the caller lead and models the defenders", async t => {
  const game = createGame("fixture", {
    name: "Review", players: ["A", "B", "C", "D"], mode: "online", weights: [5, 10, 15], rulesVersion: 2,
  }, 1);
  const { players } = game;
  const award = { 1: 3, 2: 2, 3: 2, 4: 2 };
  applyCommand(game, "award-online-round", { round: 1, players, bids: award }, 2);
  applyCommand(game, "start-online-side", { round: 2, players, bidderId: "2", bids: { ...award, 2: 10 } }, 3);
  applyCommand(game, "score-online-side", { round: 2, won: 0, remaining: 9 }, 4);
  const tricks = makeRoundLog().rounds[0].tricks.map(t => ({ plays: t.plays, winner: t.winnerSeat }));
  applyCommand(game, "close-online-side", { round: 2, tricks }, 5);
  applyCommand(game, "award-online-round", { round: 2, players, bids: award }, 6);
  const code = "765432";
  const mocked = t.mock.method(globalThis, "fetch", async (path, options) => {
    assert.equal(options.method, "GET");
    assert.equal(options.headers.Authorization, undefined);
    assert.ok(path.startsWith("/api/ledger/" + code + "/history/"));
    return Response.json(historyFor(game, path.split("/").at(-1)));
  });
  const read = ledgerReader(code);
  const { log, settings } = await read("1-1");
  assert.equal(settings.previousRounds.length, 1);
  await read("1");
  assert.equal(mocked.mock.calls.length, 2);
  const round = reviewGame(log, settings).rounds[0];
  assert.deepEqual(round.totals, [3.1, 2.1, 2.1, 2.1]);
  assert.deepEqual(round.order, [2, 3, 0, 1]);
  assert.equal(round.decisions[4].seat, 1);
  assert.deepEqual(round.decisions[4].bids, [null, 10, null, null]);
  const play = round.decisions.find(d => d.trick === 9 && d.seat === 0);
  const result = play.options[0].effects;
  assert.ok(Math.abs(result[0].net - 20) < 1e-6);
  assert.ok(Math.abs(result[1].loss - 60) < 1e-6);
  assert.ok(result[0].made > .999 && result[1].made === 0);
  delete log.rounds[0].bidderOrder;
  const standalone = reviewGame(log).rounds[0];
  assert.equal(standalone.missingScores, true);
  assert.ok(standalone.decisions.slice(0, 4).every(d => d.grade === "record"));
  assert.equal(standalone.decisions[4].options.length, 13);
});

test("final payouts reflect both doubles, losing less and the non-monetary side objective", () => {
  const view = { weights: [5, 10, 15], stake: 1, round: 5, totals: [19, 10, 8, 1],
    previousPoints: [[4, 5, 4, 6], [2, 3, 2, 3], [2, 2, 1, 3], [2, 2, -1, -2]] };
  const score = projection(view);
  const bids = [4, 3, 3, 3];
  const drop = score.regular(bids, [4, 4, 3, 2]);
  assert.deepEqual(drop.map(e => e.net), [90, -10, -20, -60]);
  const save = score.regular(bids, [4, 3, 3, 3]);
  assert.equal(save[3].first, drop[3].first);
  assert.equal(save[3].loss, 30);
  assert.ok(save[3].value > drop[3].value);
  const practice = projection({ ...view, practice: true });
  const high = bid => practice.sideGame({ bid, bidder: 0 }, [8, 2, 2, 1], true);
  assert.ok(high(8)[0].value > high(13)[0].value);
  assert.ok(high(8)[1].value < high(13)[1].value);
});

test("older rules and score-only ledger entries are not graded as live card choices", () => {
  const old = makeRoundLog();
  old.rounds[0].players[0].bid = 3;
  old.rounds[0].players[0].points = calcPoints(3, 13);
  assert.ok(reviewGame(old).rounds[0].decisions.slice(0, 4).every(d => d.grade === "record"));
  const game = createGame("fixture", {
    name: "Manual", players: ["A", "B", "C", "D"], weights: [1, 2, 3], rulesVersion: 2,
  }, 1);
  const bids = { 1: 4, 2: 3, 3: 3, 4: 3 };
  applyCommand(game, "set-bids", { round: 1, bids }, 2);
  applyCommand(game, "set-actuals", { round: 1, actuals: bids }, 3);
  const { log, settings } = ledgerInput(historyFor(game));
  const row = reviewGame(log, settings).rounds[0];
  assert.equal(row.scoreOnly, true);
  assert.equal(row.decisions.length, 0);
  assert.deepEqual(row.players.map(p => p.points), [3, 3, 3, 4]);
  assert.throws(() => reviewGame({ format: "callbreak-ledger" }), /ledger backup/);
  const key = "546123";
  assert.equal(ledgerCode(" " + key + " "), key);
  assert.throws(() => ledgerCode("a".repeat(32)));
  assert.equal(ledgerCode("https://example.org/ledger/" + key + "?q=1#editor"), key);
  assert.equal(ledgerCode("/play/" + key), key);
  assert.equal(ledgerCode(" 123 456 "), "123456");
  assert.equal(ledgerCode("https://example.org/ledger/654321"), "654321");
  assert.throws(() => ledgerCode("12345"));
  assert.throws(() => ledgerCode("https://example.org/api/ledger/" + key + "/history"));
});
