import assert from "node:assert/strict";
import { test } from "node:test";
import { gameLogExport } from "../client/src/pages/game/components/gameLogExport.js";
import { finalFrame, frameAt, TRICK_FRAMES } from "../client/src/pages/replay/frames.js";
import { applyCommand, createGame, historyFor } from "../server/src/services/gameService.js";

test("analytics JSON keeps side games, scores and actual card players separate from private ledger data", () => {
  const game = createGame("private-invite", {
    name: "Friends", players: ["A", "B", "C", "D"], weights: [5, 10, 15], mode: "online", rulesVersion: 2,
  }, 100);
  const { players } = game;
  const log = first => Array.from("23456789TJQKA", (rank, i) => ({
    winner: 0,
    plays: players.map((_, offset) => {
      const seat = ((i ? 0 : first) + offset) % 4;
      return { ...players[seat], seat, card: "SHCD"[seat] + (rank === "T" ? "10" : rank) };
    }),
  }));
  const bids = { 1: 4, 2: 3, 3: 3, 4: 3 };
  applyCommand(game, "start-online-side", { round: 1, players, bids: { ...bids, 3: 10 }, bidderId: "3" }, 101);
  applyCommand(game, "score-online-side", { round: 1, won: 0, remaining: 9 }, 102);
  applyCommand(game, "close-online-side", { round: 1, tricks: log(2) }, 103);
  const side = gameLogExport(historyFor(game, "1-1"));
  assert.equal(side.gameType, "ten-bid");
  assert.equal(side.callerId, "3");
  assert.equal(side.target, 10);
  assert.equal(side.outcome, "LOSS");
  assert.equal(side.rounds[0].tricks[0].plays[0].id, side.callerId);
  assert.equal(side.rounds[0].players[2].bid, 10);
  assert.deepEqual(side.rounds[0].players.map(p => [p.wins, p.bid]), [[13, 4], [0, 3], [0, 10], [0, 3]]);
  assert.equal(side.rounds[0].dealerId, "1");
  assert.deepEqual(side.rounds[0].bidderOrder, ["2", "3", "4", "1"]);
  assert.equal(side.totals, undefined);

  for (const round of [1, 2]) {
    const tricks = log(round);
    Object.assign(tricks[1].plays[0], { name: "Substitute", id: "5" });
    applyCommand(game, "record-online-round", {
      round, players, bids, actuals: { 1: 13, 2: 0, 3: 0, 4: 0 }, tricks,
    }, 103 + round);
  }
  const record = historyFor(game);
  for (const round of record.logs) {
    assert.deepEqual(frameAt(round, 0).seats.map(seat => seat.cards.length), [13, 13, 13, 13]);
    assert.equal(frameAt(round, TRICK_FRAMES).seats[0].holder.name, "Substitute");
    for (let frame = 0; frame <= finalFrame(round); frame++) {
      const { seats, index, plays, winner } = frameAt(round, frame);
      const played = round.tricks.slice(0, index).flatMap(trick => trick.plays).concat(plays);
      const cards = [...seats.flatMap(seat => seat.cards), ...played.map(p => p.card)];
      assert.equal(cards.length, 52);
      assert.equal(new Set(cards).size, 52);
      assert.equal(seats[0].won, Math.floor(played.length / 4));
      assert.equal(winner?.seat, plays.length === 4 ? 0 : undefined);
    }
  }
  record.logs[0].players[0].token = "private-token";
  const regular = gameLogExport(record);
  assert.deepEqual(regular.rounds.map(r => r.round), [1, 2]);
  assert.equal(regular.rounds[0].players[0].id, "1");
  assert.equal(regular.rounds[0].players[0].points, 4.9);
  assert.deepEqual(regular.rounds[0].players.map(p => [p.wins, p.bid]), [[13, 4], [0, 3], [0, 3], [0, 3]]);
  assert.equal(regular.rounds[0].tricks[1].winnerId, "5");
  assert.equal(regular.rounds[0].tricks[8].plays[0].rank, "10");
  assert.equal(regular.rounds[0].tricks[8].plays[0].suit, "spades");
  assert.equal(regular.totals["2"], -6);
  assert.doesNotMatch(JSON.stringify(regular), /private-|balance|payout|credential|seriesId|token/i);
});

test("an exact-nine human round exports the awarded points without inventing tricks or wins", () => {
  const game = createGame("private-invite", {
    name: "Friends", players: ["A", "B", "C", "D"], weights: [5, 10, 15], mode: "online", rulesVersion: 2,
  }, 100);
  const players = game.players;
  const bids = { 1: 1, 2: 2, 3: 3, 4: 3 };
  applyCommand(game, "award-online-round", { round: 1, players, bids }, 101);
  applyCommand(game, "record-online-bids", { round: 2, players, bids: { ...bids, 1: 5 } }, 102);
  const data = JSON.parse(JSON.stringify(gameLogExport(historyFor(game))));
  assert.equal(data.rounds.length, 1, "exclude the in-progress round");
  const [award] = data.rounds;
  assert.equal(award.autoAward, true);
  assert.deepEqual(award.tricks, []);
  assert.deepEqual(award.players.map(p => [p.name, p.wins, p.bid, p.points]),
    [["A", null, 1, 1.1], ["B", null, 2, 2.1], ["C", null, 3, 3.1], ["D", null, 3, 3.1]]);
  assert.equal(data.totals["1"], 1.1);
  assert.doesNotMatch(JSON.stringify(data), /hands|botDecisions|private-/i);
});
