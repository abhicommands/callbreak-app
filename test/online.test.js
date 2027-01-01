import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { setTimeout as wait } from "node:timers/promises";
import { test } from "node:test";
import { dealHands, legalCards, nextSeat, seatPosition, winningPlay } from "../server/src/services/callbreakCards.js";
import { applyCommand, createGame, getSummary, sideGamePayout } from "../server/src/services/gameService.js";
import { calcPoints } from "../server/src/utils/gameLogic.js";
import { localWorker } from "./local-worker.js";
import { waitFor } from "./wait-for.js";

const hex = (size) => randomBytes(size).toString("hex");

test("Callbreak enforces following suit, overtaking and trump", () => {
  const hands = dealHands();
  assert.deepEqual(hands.map((hand) => hand.length), [13, 13, 13, 13]);
  assert.equal(new Set(hands.flat()).size, 52);
  const order = ["S", "H", "C", "D"].flatMap((suit) =>
    ["2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K", "A"].reverse().map((rank) => suit + rank));
  for (const hand of hands) assert.deepEqual(hand, order.filter((card) => hand.includes(card)));
  const hearts = [{ seat: 0, card: "H10" }];
  assert.deepEqual(legalCards(["H3", "HJ", "HQ", "SA"], hearts), ["HJ", "HQ"]);
  assert.deepEqual(legalCards(["H3", "SA"], hearts), ["H3"]);
  assert.deepEqual(legalCards(["DA", "S2", "SA"], hearts), ["S2", "SA"]);
  const trumped = [...hearts, { seat: 1, card: "SK" }];
  assert.deepEqual(legalCards(["DA", "S2", "SA"], trumped), ["SA"]);
  assert.deepEqual(legalCards(["DA", "S2"], trumped), ["DA", "S2"]);
  assert.deepEqual(legalCards(["HA", "H3", "SA"], trumped), ["HA", "H3"]);
  assert.deepEqual(legalCards(["DA", "CJ"], hearts), ["DA", "CJ"]);
  assert.deepEqual(legalCards(["S3", "SA", "D3"], [{ seat: 0, card: "S10" }]), ["SA"]);
  assert.deepEqual(legalCards(["S3", "D3"], [{ seat: 0, card: "S10" }]), ["S3"]);
  assert.equal(winningPlay([...trumped, { seat: 2, card: "HA" }]).seat, 1);
  assert.equal(winningPlay([...trumped, { seat: 2, card: "SA" }]).seat, 2);
  for (let seat = 0; seat < 4; seat++) {
    assert.equal(seatPosition(seat, seat), "south");
    assert.equal(seatPosition(nextSeat(seat), seat), "east");
    assert.equal(seatPosition(nextSeat(nextSeat(seat)), seat), "north");
    assert.equal(seatPosition(nextSeat(nextSeat(nextSeat(seat))), seat), "west");
  }
});

test("both ledgers require a first-place decision and split or award the payout consistently", () => {
  for (const mode of [undefined, "online"]) {
    const game = createGame("table", { name: "Friday", players: ["A", "B", "C", "D"], weights: [1, 2, 3],
      mode, autoAwardEnabled: false }, 1000);
    const bids = { 1: 4, 2: 4, 3: 2, 4: 2 };
    const actuals = { 1: 5, 2: 5, 3: 2, 4: 1 };
    for (let round = 1; round <= 5; round++) {
      if (mode === "online") {
        applyCommand(game, "record-online-bids", { round, players: game.players, bids }, 1000 + round);
        applyCommand(game, "record-online-round", { round, players: game.players, bids, actuals }, 1000 + round);
      } else {
        applyCommand(game, "set-bids", { round, bids }, 1000 + round);
        applyCommand(game, "set-actuals", { round, actuals }, 1000 + round);
      }
    }
    assert.deepEqual(getSummary(game).pendingTie.map(({ id }) => id), ["1", "2"]);
    assert.throws(() => applyCommand(game, "settle-game", {}, 1006), /split the tie/);
    assert.throws(() => applyCommand(game, "settle-game", { winnerId: "3" }, 1006), /tied players/);
    const split = structuredClone(game);
    applyCommand(split, "settle-game", { splitTie: true }, 1006);
    assert.deepEqual(getSummary(split).settlement.winnerIds, ["1", "2"]);
    assert.deepEqual(getSummary(split).gamePayouts, { 1: 8, 2: 8, 3: -4, 4: -12 });
    assert.deepEqual(getSummary(split).pendingTie, []);
    applyCommand(game, "settle-game", { winnerId: "2" }, 1006);
    assert.deepEqual(getSummary(game).settlement.winnerIds, ["2"]);
    assert.deepEqual(getSummary(game).payouts, { 1: -2, 2: 18, 3: -4, 4: -12 });
  }
});

test("legacy online high-bid records still replay with the original opponent transfers", () => {
  for (const won of [true, false]) {
    const settings = { name: "Friday", players: ["A", "B", "C", "D"], weights: [1, 2, 3], stake: 2 };
    const bids = { 1: 8, 2: 2, 3: 2, 4: 2 };
    const manual = createGame("manual", settings, 1000);
    const online = createGame("online", { ...settings, mode: "online" }, 1000);
    applyCommand(manual, "set-bids", { round: 1, bids }, 1001);
    applyCommand(manual, "resolve-highbid", { round: 1, bidderId: "1", bidderWon: won }, 1002);
    applyCommand(online, "record-online-bids", { round: 1, players: online.players, bids }, 1001);
    assert.throws(() => applyCommand(online, "record-online-highbid", { round: 1, bidderId: "1", won: 4, remaining: 4 }, 1001),
      /undecided/);
    const locked = { round: 1, bidderId: "1", won: won ? 8 : 3, remaining: 4 };
    applyCommand(online, "record-online-highbid", locked, 1002);
    assert.deepEqual(getSummary(online).gamePayouts, getSummary(manual).gamePayouts);
    assert.equal(getSummary(online).totalsPoints[1], 0);
    assert.throws(() => applyCommand(online, "record-online-highbid", locked, 1002), /already scored/);
    applyCommand(online, "abandon-online-round", { round: 1 }, 1003);
    assert.deepEqual(getSummary(online).gamePayouts, getSummary(manual).gamePayouts);
    assert.equal(getSummary(online).projectedPoints[1], 0);
  }
});

test("online side games settle both outcomes at the pooled rate without spending the regular deal", () => {
  for (const [bid, payout] of [[8, 60], [9, 60], [10, 120], [13, 120]]) {
    for (const won of [true, false]) {
      const game = createGame("side", { name: "Friday", players: ["A", "B", "C", "D"],
        weights: [10, 20, 30], mode: "online" }, 1000);
      const regular = structuredClone(game.roundInfo);
      const side = { round: 1, players: game.players, bids: { 1: 1, 2: 1, 3: bid, 4: 1 }, bidderId: "3" };
      applyCommand(game, "start-online-side", side, 1001);
      assert.deepEqual(game.roundInfo, regular);
      assert.throws(() => applyCommand(game, "close-online-side", { round: 1 }, 1002), /Finish the side game/);
      assert.throws(() => applyCommand(game, "score-online-side", { round: 1, won: 0, remaining: 13 }, 1002), /undecided/);
      const result = { round: 1, won: won ? bid : 0, remaining: won ? 13 - bid : bid - 1 };
      applyCommand(game, "score-online-side", result, 1003);
      assert.throws(() => applyCommand(game, "score-online-side", result, 1003), /undecided/);
      applyCommand(game, "close-online-side", { round: 1 }, 1004);
      const sign = won ? 1 : -1;
      const opponent = -sign * payout / 3;
      const summary = getSummary(game);
      assert.deepEqual(summary.gamePayouts, { 1: opponent, 2: opponent, 3: sign * payout, 4: opponent });
      assert.deepEqual(summary.totalsPoints, { 1: 0, 2: 0, 3: 0, 4: 0 });
      assert.equal(summary.highBids[0].dealerId, "3");
      assert.deepEqual(game.roundInfo, regular);
      assert.deepEqual(game.roundData, {});

      applyCommand(game, "start-online-side", side, 1005);
      applyCommand(game, "close-online-side", { round: 1, canceled: true }, 1006);
      assert.equal(getSummary(game).highBids.length, 1);
      assert.deepEqual(getSummary(game).gamePayouts, summary.gamePayouts);
      assert.equal(game.onlineSide, undefined);
    }
  }
  assert.deepEqual(sideGamePayout({ weights: [0.001, 0, 0], stake: 0.001 }, 10), { total: 0.000002, shares: [1, 1, 0] });
});

test("online scoring finishes five deals and settles only when the roster stayed intact", () => {
  for (const substitute of [false, true]) {
    const game = createGame("table", { name: "Friday", players: ["A", "B", "C", "D"], weights: [1, 2, 3],
      mode: "online", autoAwardEnabled: false }, 1000);
    let players = game.players;
    for (let round = 1; round <= 5; round++) {
      if (substitute && round === 2) players = [...players.slice(0, 3), { id: "5", name: "E" }];
      const last = players[3].id;
      applyCommand(game, "record-online-round", {
        round, players, bids: { 1: 3, 2: 3, 3: 2, [last]: 2 }, actuals: { 1: 4, 2: 4, 3: 3, [last]: 2 },
      }, 1000 + round);
    }
    assert.deepEqual(Object.keys(game.roundData), ["1", "2", "3", "4", "5"]);
    assert.equal(getSummary(game).totalsPoints[1], 15.5);
    if (substitute) {
      assert.equal(game.settlementSkipped, true);
      assert.equal(game.settlementApplied, false);
      assert.equal(getSummary(game).totalsPoints[4], 2);
      assert.equal(getSummary(game).totalsPoints[5], 8);
    } else {
      assert.equal(game.settlementApplied, true);
      assert.equal(getSummary(game).settlement.ranking.length, 4);
      assert.equal(Object.values(game.balanceUnits).reduce((sum, balance) => sum + balance), 0);
      const rematch = applyCommand(game, "next-online-game", { players: [...game.players].reverse(), startDealerIndex: 2 }, 1006);
      assert.equal(rematch.gameIndex, 2);
      assert.deepEqual(getSummary(rematch).payouts, getSummary(game).payouts);
      assert.deepEqual(rematch.roundData, {});
      assert.equal(rematch.roundInfo[1].dealerId, rematch.players[2].id);
    }
  }
});

function harness(t, origin) {
  const recovery = hex(32);
  let path;
  let ledger;
  const sockets = new Set();
  t.after(() => { for (const socket of sockets) socket.close(); });

  function actor(name, token = hex(32)) {
    const player = { name, token, view: null };
    player.connect = async () => {
      player.view = null;
      const socket = new WebSocket(new URL(`${path}/socket`, origin.replace("http", "ws")), ["callbreak", token]);
      player.socket = socket;
      sockets.add(socket);
      player.replies = new Map();
      socket.addEventListener("message", (event) => {
        if (event.data === "pong") return;
        const body = JSON.parse(event.data);
        if ("ack" in body) player.replies.set(body.ack, body);
        else if ("sync" in body) player.synced = body;
        else if ("presence" in body) {
          if (player.view?.revision === body.revision) player.view.canTakeHost = body.canTakeHost;
        } else player.view = body;
      });
      const ping = setInterval(() => {
        if (socket.readyState === WebSocket.OPEN) {
          socket.send("ping");
          socket.send("presence-v2");
        }
      }, 4000);
      socket.addEventListener("close", () => clearInterval(ping), { once: true });
      await waitFor(() => player.view);
    };
    return player;
  }

  const players = ["Host", "Arun", "Bina", "Cory"].map((name) => actor(name));
  async function request(url, { player, body, key = randomUUID() } = {}) {
    const headers = body ? { "Content-Type": "application/json", "Idempotency-Key": key } : {};
    if (player) headers.Authorization = `Bearer ${player.token}`;
    const response = await fetch(new URL(url, origin), {
      method: body ? "POST" : "GET", body: body && JSON.stringify(body), headers,
      signal: AbortSignal.timeout(5000),
    });
    return { status: response.status, data: await response.json() };
  }

  const command = (player, action, data = {}, key) =>
    request(`${path}/command`, { player, key, body: { revision: player.view.revision, action, ...data } });

  async function apply(player, action, data = {}) {
    if (action === "next" || action === "rematch") {
      await wait(Math.max(0, (player.view.revealUntil ?? 0) - Date.now()) + 25);
    }
    const previous = player.view.revision;
    const result = await command(player, action, data);
    assert.equal(result.status, 200, JSON.stringify({ action, ...result.data,
      online: player.view.seats?.map((seat) => seat && [seat.name, seat.online]) }));
    await waitFor(() => player.view.revision > previous);
    return player.view;
  }

  async function createTable(options) {
    const result = await request("/api/table/setup", options);
    assert.match(result.data.id, /^[1-9]\d{5}$/);
    if (path) assert.equal(path, "/api/table/" + result.data.id);
    path = "/api/table/" + result.data.id;
    ledger = "/api/ledger/" + result.data.id;
    return result;
  }

  async function setup(settings = { bidSeconds: 0, playSeconds: 0 }) {
    const result = await createTable({ player: players[0],
      body: { name: "Friday", player: players[0].name, recovery, settings } });
    assert.equal(result.status, 201);
    await players[0].connect();
  }

  async function join(player) {
    const result = await request(`${path}/join`, { player, body: { name: player.name } });
    assert.equal(result.status, 200, JSON.stringify(result.data));
    await player.connect();
  }

  async function bidAll(seats, values) {
    for (const value of values) {
      const host = seats[0];
      const revision = host.view.revision;
      const turn = seats.find((player) => player.view.seat === host.view.turn);
      await waitFor(() => turn.view.revision === revision);
      await apply(turn, "bid", { value });
      await waitFor(() => host.view.revision > revision);
    }
  }

  async function playDeal(seats, onMove) {
    let played = 0;
    const host = seats[0];
    while (host.view.phase === "playing") {
      const revision = host.view.revision;
      const turn = seats.find((player) => player.view.seat === host.view.turn);
      await waitFor(() => turn.view.revision === revision && turn.view.legal.length);
      await apply(turn, "play", { value: turn.view.legal[0] });
      await waitFor(() => host.view.revision > revision);
      played++;
      if (onMove) onMove(host.view, played);
      assert.ok(played <= 48);
    }
    return played;
  }

  return { get path() { return path; }, get ledger() { return ledger; },
    recovery, players, actor, request, command, apply, setup, createTable, join, bidAll, playDeal };
}

test("the Worker rollback starts score-only bot games without changing the online rules", async t => {
  const worker = await localWorker({ practiceBots: true, botDelayMs: 100 });
  t.after(() => worker.dispose());
  await worker.start();
  const game = harness(t, worker.origin);
  const [host] = game.players;
  await game.setup();
  await game.apply(host, "bots");
  assert.equal(host.view.practiceBots, true);
  await game.apply(host, "start");
  assert.equal(host.view.scores.game.practice, true);
  await waitFor(() => host.view.turn === host.view.seat);
  await game.apply(host, "bid", { value: 7 });
  await waitFor(() => host.view.phase === "playing");
  assert.ok(host.view.seats.every(player => player.bid > 0));
});

for (const finalBids of [[3, 2, 2, 2], [1, 1, 1, 1]]) {
  const finalTotal = finalBids.reduce((sum, bid) => sum + bid);
  test(`online totals of exactly nine auto-award the first four rounds and round five plays a total of ${finalTotal}`, async t => {
    const worker = await localWorker();
    t.after(() => worker.dispose());
    await worker.start();
    const game = harness(t, worker.origin);
    const [host, ...guests] = game.players;
    await game.setup({ bidSeconds: 0, playSeconds: 0, minimumBid: 9 });
    for (const player of guests) await game.join(player);
    await game.apply(host, "start");

    for (let round = 1; round <= 4; round++) {
      if (round > 1) await game.apply(host, "next");
      const firstBidder = host.view.turn;
      await game.bidAll(game.players, [3, 2, 2, 2]);
      assert.equal(host.view.scores.game.roundInfo[round].bidderOrder[0], host.view.seats[firstBidder].id);
      await waitFor(() => host.view.phase === "between");
      const saved = host.view.scores.game.roundData[round];
      assert.equal(saved.status, "AUTO_AWARDED");
      assert.deepEqual(Object.values(saved.bids).sort(), [2, 2, 2, 3]);
      assert.deepEqual(saved.actuals, {});
      assert.deepEqual(saved.points, Object.fromEntries(Object.entries(saved.bids).map(([id, bid]) => [id, bid + 0.1])));
      assert.equal(Object.values(saved.points).reduce((sum, value) => sum + Math.round(value * 10), 0), 94);
      assert.deepEqual(host.view.hand, []);
      assert.deepEqual(host.view.seats.map(player => player.wins), [0, 0, 0, 0]);
    }

    await game.apply(host, "next");
    await game.bidAll(game.players, finalBids.slice(0, 3));
    assert.equal(host.view.minimumCall, 1);
    await game.bidAll(game.players, finalBids.slice(3));
    assert.equal(host.view.round, 5);
    assert.equal(host.view.phase, "playing");
    assert.deepEqual(Object.values(host.view.scores.game.roundData[5].bids).sort(), finalBids.toSorted());
    assert.equal(Object.values(host.view.scores.game.roundData[5].bids).reduce((sum, bid) => sum + bid, 0), finalTotal);
    assert.equal(await game.playDeal(game.players), 48);
    assert.equal(host.view.scores.game.roundData[5].status, "PLAYED");

    const archive = await game.request(game.path + "/export", { player: host });
    assert.equal(archive.status, 200);
    assert.equal(archive.data.events.filter(event => event.action === "award-online-round").length, 4);
    const restored = await game.request("/api/ledger/setup", {
      player: game.actor("Restore"),
      body: { expectedRevision: 0, action: "restore", recoveryKey: hex(32), payload: archive.data },
    });
    assert.equal(restored.status, 201);
    const history = await game.request("/api/ledger/" + restored.data.id + "/history/1");
    assert.deepEqual(history.data.ledger.game.roundData, host.view.scores.game.roundData);
    assert.deepEqual(history.data.logs.map(log => log.round), [1, 2, 3, 4, 5]);
    assert.deepEqual(history.data.logs.filter(log => log.tricks.length).map(log => log.round), [5]);
    if (host.view.scores.summary.pendingTie.length) await game.apply(host, "settle", { value: { splitTie: true } });
    const saved = host.view;
    const [dealer, opener] = saved.scores.game.roundInfo[5].bidderOrder;
    await game.apply(host, "rematch");
    assert.equal(host.view.phase, "lobby");
    assert.deepEqual(host.view.hand, []);
    assert.deepEqual(host.view.seats.map(p => p.id), saved.seats.map(p => p.id));
    assert.deepEqual(host.view.settings, saved.settings);
    assert.equal(host.view.nextDealerId, dealer);
    assert.equal((await game.request(game.ledger + "/history")).data.games.length, 1);
    await game.apply(host, "settings", { value: { ...saved.settings, weights: [10, 20, 30], cardCounter: true } });
    const openingSeat = saved.seats.findIndex(p => p.id === opener);
    if (finalTotal === 4) {
      // Move registered guests through the spectator list.
      // The earlier ledger roster must not undo those moves at Start.
      const [a, b] = saved.seats.map((_, i) => i).filter(i => i !== saved.seat && saved.seats[i].id !== dealer);
      await game.apply(host, "spectate", { target: a });
      await game.apply(host, "approve", { target: b, replace: true, requestId: host.view.requests[0].id });
      await game.apply(host, "approve", { target: a, requestId: host.view.requests[0].id });
      assert.equal(host.view.seats[a].id, saved.seats[b].id);
      assert.equal(host.view.seats[b].id, saved.seats[a].id);
    }
    const readySeats = host.view.seats.map(p => p.id);
    await game.apply(host, "start");
    assert.equal(host.view.gameIndex, 2);
    assert.deepEqual(host.view.seats.map(p => p.id), readySeats);
    assert.equal(host.view.seats[host.view.turn].id, readySeats[openingSeat]);
    assert.deepEqual(host.view.scores.game.settlementConfig.weights, [10, 20, 30]);
    assert.deepEqual(host.view.playedCards, []);
    assert.deepEqual((await game.request(game.ledger + "/history/1")).data.logs, history.data.logs);
    for (const log of history.data.logs.slice(0, 4)) {
      assert.equal(log.autoAward, true);
      assert.deepEqual(log.tricks, []);
      assert.deepEqual(log.wins, []);
      assert.equal(log.players.length, 4);
      assert.ok(log.players.every(player => !player.token && !player.hand));
    }
  });
}

test("only the table deals cards and records the result of an online high call", async t => {
  const worker = await localWorker();
  t.after(() => worker.dispose());
  await worker.start();
  const game = harness(t, worker.origin);
  const [host, ...guests] = game.players;
  await game.setup();
  for (const player of guests) await game.join(player);
  await waitFor(() => host.view.seats.every(seat => seat?.online));
  assert.equal((await game.command(host, "start", { value: { hands: [] } })).status, 400);
  assert.equal((await game.command(host, "start", { seed: 1 })).status, 400);
  await game.apply(host, "start");
  await waitFor(() => game.players.every(player => player.view.hand.length === 13));
  const hands = game.players.map(player => player.view.hand);
  assert.equal(new Set(hands.flat()).size, 52);
  await game.bidAll(game.players, [10, 1, 1, 1]);
  await waitFor(() => game.players.every(player => player.view.phase === "playing"));
  const revision = host.view.scores.revision;
  const rejected = await game.request(game.ledger + "/command", {
    player: host, body: { expectedRevision: revision, action: "score-online-side", payload: { round: 1, won: 10, remaining: 3 } },
  });
  assert.equal(rejected.status, 409);
  assert.match(rejected.data.error, /updated by the online table/);
  assert.equal((await game.command(host, "start")).status, 409);
  assert.equal((await game.command(host, "next")).status, 409);
  const turn = game.players.find(p => p.view.seat === host.view.turn);
  const other = game.players.find(p => p !== turn);
  assert.equal((await game.command(other, "play", { value: other.view.hand[0] })).status, 409);
  assert.equal((await game.command(turn, "play", { value: other.view.hand[0] })).status, 400);
  assert.equal((await game.request(game.ledger + "/snapshot")).data.revision, revision);
  assert.deepEqual(game.players.map(player => player.view.hand), hands);
  assert.equal(host.view.side.outcome, null);
  await game.apply(turn, "play", { value: turn.view.legal[0] });
  assert.equal(turn.view.hand.length, 12);
});

test("a final bidder who times out must still bring three ones up to nine", async t => {
  const worker = await localWorker();
  t.after(() => worker.dispose());
  await worker.start();
  const game = harness(t, worker.origin);
  const [host, ...guests] = game.players;
  await game.setup({ bidSeconds: 3, playSeconds: 0, minimumBid: 4 });
  for (const player of guests) await game.join(player);
  await game.apply(host, "start");
  await game.bidAll(game.players, [1, 1, 1]);
  const last = game.players.find(player => player.view.seat === host.view.turn);
  await waitFor(() => last.view.minimumCall === 6);
  assert.equal((await game.command(last, "bid", { value: 5 })).status, 400);
  await waitFor(() => host.view.phase === "between", 8000);
  const saved = host.view.scores.game.roundData[1];
  assert.equal(saved.status, "AUTO_AWARDED");
  assert.deepEqual(Object.values(saved.points).sort(), [1.1, 1.1, 1.1, 6.1]);
});

test("the final bidder must cover a higher table minimum without clearing earlier bids", async t => {
  const worker = await localWorker();
  t.after(() => worker.dispose());
  await worker.start();
  const game = harness(t, worker.origin);
  const [host, ...guests] = game.players;
  await game.setup({ bidSeconds: 0, playSeconds: 0, minimumBid: 10 });
  for (const player of guests) await game.join(player);
  await game.apply(host, "start");
  const initialHands = game.players.map(player => [...player.view.hand]);
  await game.bidAll(game.players, [3, 2, 2]);
  const last = game.players.find(player => player.view.seat === host.view.turn);
  await waitFor(() => last.view.revision === host.view.revision);
  const { revision, turn, seats } = last.view;
  assert.equal(last.view.minimumCall, 3);
  const rejected = await game.command(last, "bid", { value: 2 });
  assert.equal(rejected.status, 400);
  assert.match(rejected.data.error, /at least 3.*total of 10/);
  assert.equal(host.view.phase, "bidding");
  assert.equal(host.view.revision, revision);
  assert.equal(host.view.turn, turn);
  assert.deepEqual(game.players.map(player => player.view.hand), initialHands);
  assert.deepEqual(host.view.seats.map(p => p.bid), seats.map(p => p.bid));
  await game.bidAll(game.players, [3]);
  assert.equal(host.view.phase, "playing");
  assert.equal(host.view.round, 1);
  assert.equal(host.view.scores.game.roundData[1]?.status, "BIDS_SET");
});

test("four authenticated players keep prior bids, recover seats, substitute, and populate a restorable ledger @extended", { timeout: 120_000 }, async (t) => {
  const worker = await localWorker();
  t.after(() => worker.dispose());
  await worker.start();
  const game = harness(t, worker.origin);
  const [host, arun, bina, cory] = game.players;
  await game.setup({ bidSeconds: 0, playSeconds: 0, weights: [10, 20, 30] });
  assert.equal((await game.command(host, "start")).status, 409);
  for (const guest of [arun, bina, cory]) await game.join(guest);
  await waitFor(() => host.view.seats.every((seat) => seat?.online));
  await waitFor(() => arun.view.revision === host.view.revision);
  assert.equal((await game.command(arun, "start")).status, 403);
  await game.apply(host, "start");
  await waitFor(() => game.players.every((player) => player.view.hand.length === 13));
  const original = game.players.map((player) => player.view.hand);
  assert.equal(new Set(original.flat()).size, 52);
  const originalSeatIds = host.view.seats.map((seat) => seat.id);
  const corySeat = cory.view.seat;
  const coryId = String(corySeat + 1);
  const hostSeat = host.view.seat;
  assert.equal(host.view.seats.findIndex((seat) => seat.host), hostSeat);
  assert.equal(host.view.turn, (host.view.dealer + 1) % 4);

  const visitor = game.actor("Visitor");
  await visitor.connect();
  assert.deepEqual(visitor.view.hand, []);
  assert.equal(Object.hasOwn(visitor.view, "hands"), false);
  assert.equal((await game.request(`${game.path}/export`, { player: visitor })).status, 403);
  assert.equal((await game.command(game.players.find((player) => player.view.seat !== host.view.turn),
    "bid", { value: 3 })).status, 409);
  await game.bidAll(game.players, [2, 2, 2]);
  await waitFor(() => game.players.every(player => player.view.minimumCall === 3));
  const lastBidder = game.players.find(player => player.view.seat === host.view.turn);
  assert.equal((await game.command(lastBidder, "bid", { value: 2 })).status, 400);
  assert.deepEqual(game.players.map(player => player.view.hand), original);
  assert.deepEqual(host.view.seats.map(seat => seat.bid).sort(), [2, 2, 2, null]);
  await game.bidAll(game.players, [4]);
  assert.equal(host.view.phase, "playing");

  cory.socket.close();
  await waitFor(() => host.view.seats[corySeat].online === false);
  assert.equal(arun.view.clock, null);
  const attemptedTakeover = game.actor("Cory on another phone");
  assert.equal((await game.request(game.path + "/join", {
    player: attemptedTakeover, body: { name: "Cory" },
  })).status, 409);
  assert.equal((await game.request(game.ledger + "/claim", {
    player: attemptedTakeover, body: { name: "Cory" },
  })).status, 409);
  await cory.connect();
  await waitFor(() => host.view.seats[corySeat].online);
  assert.deepEqual(cory.view.hand, original[3]);
  const newBrowser = game.actor("Cory on another phone");
  await game.join(newBrowser);
  assert.deepEqual(newBrowser.view.hand, []);
  await waitFor(() => host.view.requests.length === 1);
  const { id: requestId } = host.view.requests[0];
  assert.equal((await game.command(host, "approve", { requestId, target: arun.view.seat })).status, 409);
  await game.apply(host, "approve", { requestId, target: corySeat, replace: true });
  await waitFor(() => newBrowser.view.seat === corySeat && cory.view.seat === -1);
  assert.deepEqual(newBrowser.view.hand, original[3]);
  assert.equal(newBrowser.view.seats[corySeat].name, newBrowser.name);
  assert.equal(cory.view.spectating, true);
  assert.equal((await game.command(cory, "play", { value: original[3][0] })).status, 403);
  await game.apply(cory, "leave");
  host.socket.close();
  await waitFor(() => arun.view.seats[hostSeat].online === false);
  assert.equal((await game.command(arun, "start")).status, 403);
  const recoveredHost = game.actor("Recovered host");
  const recovery = await game.request(`${game.path}/recover`, {
    player: { token: game.recovery }, body: { newToken: recoveredHost.token },
  });
  assert.equal(recovery.status, 200);
  await recoveredHost.connect();
  const seats = [recoveredHost, arun, bina, newBrowser];
  const turn = seats.find((player) => player.view.seat === recoveredHost.view.turn);
  await waitFor(() => turn.view.legal.length);
  const otherCard = seats.find((player) => player !== turn).view.hand[0];
  assert.equal((await game.command(turn, "play", { value: otherCard })).status, 400);
  assert.equal(await game.playDeal(seats), 48);
  assert.equal(Object.hasOwn(recoveredHost.view, "taken"), false);
  const { penultimate, lastTrick: finalTrick, revealUntil } = recoveredHost.view;
  assert.equal(penultimate.number, 12);
  assert.equal(finalTrick.number, 13);
  assert.equal(finalTrick.automatic, true);
  assert.equal(finalTrick.plays[0].seat, penultimate.winner);
  assert.deepEqual(finalTrick.plays.map(({ seat }) => seat), [0, 1, 2, 3].map((offset) => (penultimate.winner + offset) % 4));
  assert.equal(finalTrick.winner, winningPlay(finalTrick.plays).seat);
  assert.equal(recoveredHost.view.lastWinnerId, finalTrick.winnerId);
  assert.equal(revealUntil - finalTrick.completedAt, 4200);
  assert.equal((await game.command(recoveredHost, "next")).data.error, "The final trick is still being shown.");
  assert.equal(recoveredHost.view.clock, null);
  assert.equal(recoveredHost.view.nextDealAt - revealUntil, 12_000);
  await waitFor(() => seats.every((player) => player.view.phase === "between" && !player.view.hand.length));

  const first = (await game.request(`${game.ledger}/snapshot`)).data;
  const scores = first.game.roundData[1];
  for (const [id, tricks] of Object.entries(scores.actuals)) {
    const originalSeat = originalSeatIds.indexOf(id);
    assert.notEqual(originalSeat, -1);
    assert.equal(recoveredHost.view.seats[originalSeat].wins, tricks);
  }
  assert.equal(scores.status, "PLAYED");
  assert.equal(Object.values(scores.actuals).reduce((a, b) => a + b), 13);
  assert.deepEqual(scores.points, Object.fromEntries(Object.keys(scores.bids).map((id) =>
    [id, calcPoints(scores.bids[id], scores.actuals[id])])));
  assert.equal(first.game.players[corySeat].id, originalSeatIds[corySeat]);
  assert.equal(first.game.players[corySeat].name, "Cory");
  await wait(Math.max(0, revealUntil - Date.now()) + 25);
  await visitor.connect();
  assert.equal(visitor.view.lastTrick, null);
  assert.equal(Object.hasOwn(visitor.view, "penultimate"), false);
  assert.equal(Object.hasOwn(visitor.view, "taken"), false);

  await worker.stop();
  await worker.start();
  await Promise.all(seats.map((player) => player.connect()));
  await waitFor(() => recoveredHost.view.seats.every((seat) => seat?.online));
  assert.equal(recoveredHost.view.phase, "between");
  assert.deepEqual((await game.request(`${game.ledger}/snapshot`)).data.game.roundData, first.game.roundData);

  await game.apply(recoveredHost, "remove", { target: corySeat });
  assert.equal(recoveredHost.view.nextDealAt, undefined);
  assert.equal((await game.command(recoveredHost, "next")).status, 409);
  const returning = game.actor("Cory");
  const claim = await game.request(game.ledger + "/claim", { player: returning, body: { name: returning.name } });
  assert.equal(claim.data.playerId, coryId);
  await returning.connect();
  assert.equal(returning.view.seat, corySeat);
  assert.equal(returning.view.seats[corySeat].id, coryId);
  assert.ok(returning.view.nextDealAt > returning.view.now);
  await waitFor(() => recoveredHost.view.seats[corySeat]?.online);
  await game.apply(recoveredHost, "remove", { target: corySeat });
  const replacement = game.actor("Dev");
  await game.join(replacement);
  await waitFor(() => recoveredHost.view.requests.length === 1);
  await game.apply(recoveredHost, "approve", { requestId: recoveredHost.view.requests[0].id, target: corySeat, replace: true });
  seats[3] = replacement;
  await waitFor(() => recoveredHost.view.seats[corySeat]?.online);
  await game.apply(recoveredHost, "next");
  assert.equal(recoveredHost.view.nextDealAt, undefined);
  assert.equal(recoveredHost.view.settings.cardCounter, false);
  assert.equal(recoveredHost.view.playedCards, undefined);
  const regularDealer = recoveredHost.view.dealer;
  const firstBidder = recoveredHost.view.turn;
  for (const [attempt, bids] of [[8, 8, 1, 1], [8, 10, 1, 1]].entries()) {
    const bidder = (firstBidder + attempt) % 4;
    const bidderId = recoveredHost.view.seats[bidder].id;
    const payout = attempt === 0 ? 60 : 120;
    await game.bidAll(seats, bids);
    assert.equal(recoveredHost.view.dealer, bidder);
    assert.equal(recoveredHost.view.turn, bidder);
    assert.equal(recoveredHost.view.regularDealer, regularDealer);
    assert.equal(recoveredHost.view.side.bid, bids[attempt]);
    assert.equal(recoveredHost.view.scores.game.roundData[2], undefined);
    const before = recoveredHost.view.scores.summary.gamePayouts;
    assert.equal(await game.playDeal(seats, (view) => {
      const outcome = view.scores.summary.highBids[attempt];
      if (!outcome) return;
      assert.equal(outcome.bidderId, bidderId);
      assert.equal(outcome.total, payout);
      const sign = outcome.outcome === "WIN" ? 1 : -1;
      for (const { id } of view.seats) {
        const difference = view.scores.summary.gamePayouts[id] - before[id];
        assert.equal(difference, id === bidderId ? sign * payout : -sign * payout / 3);
      }
    }), 48);
    assert.equal(recoveredHost.view.phase, "side-result");
    assert.deepEqual(recoveredHost.view.side.wins, recoveredHost.view.seats.map(player => player.wins));
    assert.equal(recoveredHost.view.side.wins.reduce((total, won) => total + won, 0), 13);
    assert.equal(recoveredHost.view.scores.summary.highBids.length, attempt + 1);
    assert.equal(recoveredHost.view.scores.game.roundData[2], undefined);
    await game.apply(recoveredHost, "next");
    assert.equal(recoveredHost.view.round, 2);
    assert.equal(recoveredHost.view.dealer, regularDealer);
    assert.equal(recoveredHost.view.turn, firstBidder);
  }
  await game.bidAll(seats, [3, 3, 2, 2]);
  assert.equal(await game.playDeal(seats), 48);
  const final = (await game.request(`${game.ledger}/snapshot`)).data;
  const second = final.game.roundData[2];
  const newId = final.game.players[corySeat].id;
  assert.equal(final.game.players[corySeat].name, "Dev");
  assert.equal(final.game.inactivePlayers[0].name, "Cory");
  assert.equal(final.summary.totalsPoints[coryId], scores.points[coryId]);
  assert.equal(final.summary.totalsPoints[newId], second.points[newId]);
  assert.equal(Object.hasOwn(second.points, coryId), false);
  assert.equal(final.game.roundInfo[2].dealerId, recoveredHost.view.seats[regularDealer].id);
  assert.equal(final.game.highBid, null);

  for (let round = 3; round <= 5; round++) {
    await game.apply(recoveredHost, "next");
    await game.bidAll(seats, [3, 3, 2, 2]);
    assert.equal(await game.playDeal(seats), 48);
  }
  assert.equal(recoveredHost.view.phase, "finished");
  const completed = (await game.request(`${game.ledger}/snapshot`)).data;
  assert.equal(completed.game.settlementSkipped, true);
  await game.apply(recoveredHost, "rematch");
  assert.equal(recoveredHost.view.phase, "lobby");
  await game.apply(recoveredHost, "start");
  assert.equal(recoveredHost.view.gameIndex, 2);
  const [nextDealer, nextBidder] = completed.game.roundInfo[5].bidderOrder;
  assert.equal(recoveredHost.view.seats[recoveredHost.view.regularDealer].id, nextDealer);
  assert.equal(recoveredHost.view.seats[recoveredHost.view.turn].id, nextBidder);
  assert.equal(recoveredHost.view.hand.length, 13);
  const history = await game.request(`${game.ledger}/history`);
  assert.equal(history.data.currentGameId, "2");
  assert.deepEqual(history.data.games.map((entry) => [entry.gameIndex, entry.settlementApplied]), [[1, false], [1, true], [1, true], [2, false]]);
  assert.deepEqual(history.data.games.map(entry => entry.displayNumber), [1, 2, 3, 4]);
  for (const record of history.data.games.slice(1, 3)) {
    const side = (await game.request(game.ledger + "/history/" + record.gameId)).data;
    assert.equal(side.logs.length, 1);
    assert.equal(side.logs[0].tricks.length, 13);
    assert.equal(new Set(side.logs[0].tricks.flatMap(trick => trick.plays.map(play => play.card))).size, 52);
    assert.equal(Object.values(side.payouts).reduce((sum, value) => sum + value, 0), 0);
  }
  const archived = await game.request(`${game.ledger}/history/1`);
  assert.deepEqual(archived.data.ledger.game.roundData, completed.game.roundData);
  assert.deepEqual(archived.data.logs.map(log => log.tricks.length), [13, 13, 13, 13, 13]);
  await game.apply(recoveredHost, "end");
  await waitFor(() => replacement.view.phase === "ended");
  assert.equal(Object.hasOwn(replacement.view, "hand"), false);
  assert.equal((await game.request(`${game.path}/join`, { player: visitor, body: { name: visitor.name } })).status, 410);
  const archive = await game.request(`${game.path}/export`, { player: recoveredHost });
  assert.equal(archive.status, 200);
  assert.equal(archive.data.ownerId, completed.game.players.find(p => p.name === "Host").id);
  for (const command of ["start-online-side", "score-online-side", "close-online-side"]) {
    assert.equal(archive.data.events.filter(({ action }) => action === command).length, 2);
  }
  assert.equal(archive.data.events.filter(({ action }) => action === "record-online-round").length, 5);
  const restored = await game.request("/api/ledger/setup", {
    player: game.actor("Restore"), body: { expectedRevision: 0, action: "restore", recoveryKey: hex(32), payload: archive.data },
  });
  assert.equal(restored.status, 201);
  assert.deepEqual(restored.data.view.game.roundData, {});
  const restoredHistory = await game.request(`/api/ledger/${restored.data.id}/history/1`);
  assert.deepEqual(restoredHistory.data.ledger.game.roundData, completed.game.roundData);
  assert.deepEqual(restoredHistory.data.ledger.summary.gamePayouts, completed.summary.gamePayouts);
  assert.equal((await game.request(`${game.ledger}/snapshot`)).status, 200);
});

test("live moves survive unrelated activity and an HTTP retry cannot duplicate a WebSocket move", { timeout: 30_000 }, async (t) => {
  const worker = await localWorker();
  t.after(() => worker.dispose());
  await worker.start();
  const game = harness(t, worker.origin);
  const [host, ...guests] = game.players;
  await game.setup();
  for (const guest of guests) await game.join(guest);
  await waitFor(() => host.view.seats.every((seat) => seat?.online));
  await game.apply(host, "start");
  const bidder = game.players.find((player) => player.view.seat === host.view.turn);
  await waitFor(() => bidder.view.revision === host.view.revision);
  const body = { revision: bidder.view.revision, turnVersion: bidder.view.turnVersion, action: "bid", value: 3 };
  const guest = game.actor("Waiting guest");
  await game.join(guest);
  await waitFor(() => bidder.view.revision > body.revision);
  const self = bidder.view.seats[bidder.view.seat].id;
  await game.apply(bidder, "react", { target: self, value: "🔥" });
  await waitFor(() => game.players.every(player => player.view.reactions?.[self]?.targetId === self));
  for (const player of game.players) assert.equal(player.view.reactions[self].value, "🔥");
  assert.equal((await game.command(bidder, "react", { target: self, value: "👏" })).status, 429);
  assert.equal(bidder.view.turnVersion, body.turnVersion);
  bidder.socket.send("sync:1");
  await waitFor(() => bidder.synced?.sync === "1");
  assert.ok(Math.abs(Date.now() - bidder.synced.now) < 1000);
  const key = randomUUID();
  bidder.socket.send(JSON.stringify({ ...body, key }));
  await waitFor(() => bidder.replies.has(key));
  assert.deepEqual(bidder.replies.get(key), { ack: key });
  await waitFor(() => host.view.turnVersion > body.turnVersion);
  await game.bidAll(game.players, [2]);
  const after = host.view.revision;
  assert.equal((await game.request(`${game.path}/command`, { body, key, player: bidder })).status, 200);
  const stale = await game.request(`${game.path}/command`, { body, player: bidder });
  assert.equal(stale.status, 409);
  assert.equal(host.view.revision, after);
});

test("watching an idle table does not keep it alive", { timeout: 30_000 }, async (t) => {
  const worker = await localWorker({ idleSeconds: 2 });
  t.after(() => worker.dispose());
  await worker.start();
  const game = harness(t, worker.origin);
  await game.setup();
  const host = game.players[0];
  const expiry = host.view.expiresAt;
  host.socket.send("ping");
  host.socket.send("presence");
  await wait(400);
  assert.equal(host.view.expiresAt, expiry);
  await wait(Math.max(expiry - Date.now(), 0) + 250);
  const response = await game.request(game.path);
  assert.ok([404, 410].includes(response.status));
});

test("reserved offline seats can start, time out, reconnect and explicitly pause or resume @extended", { timeout: 40_000 }, async (t) => {
  const worker = await localWorker();
  t.after(() => worker.dispose());
  await worker.start();
  const game = harness(t, worker.origin);
  const [host, ...guests] = game.players;
  await game.setup({ bidSeconds: 3, playSeconds: 3, weights: [10, 20, 30], stake: 2, minimumBid: 10 });
  for (const guest of guests) await game.join(guest);
  await waitFor(() => host.view.seats.every((seat) => seat?.online));
  guests[0].socket.close();
  await waitFor(() => host.view.seats.some((seat) => !seat.online));
  await game.apply(host, "start");
  assert.equal(host.view.clock.limitMs, 3000);
  await guests[0].connect();
  const offTurn = guests.find(p => p.view.seat !== host.view.turn);
  await game.apply(offTurn, "leave");
  assert.ok(host.view.clock.deadline);
  await game.apply(offTurn, "return");
  assert.equal((await game.command(offTurn, "pause")).status, 403);
  await game.apply(host, "pause");
  await waitFor(() => host.view.clock?.deadline === null);
  const paused = host.view.revision;
  await wait(3300);
  assert.equal(host.view.revision, paused);
  const waiting = game.players.find(p => p.view.seat === host.view.turn);
  assert.equal((await game.command(waiting, "bid", { value: 3 })).status, 409);
  await game.apply(host, "resume");
  await game.apply(waiting, "leave");
  assert.equal(waiting.view.clock.deadline, null);
  await game.apply(waiting, "return");
  await waitFor(() => host.view.clock?.deadline != null);
  const expiry = host.view.expiresAt;
  const bidder = game.players.find((p) => p.view.seat === host.view.turn);
  const observer = game.players.find((p) => p !== bidder);
  bidder.socket.close();
  await waitFor(() => observer.view.lastAuto?.action === "bid", 8000);
  await bidder.connect();
  await waitFor(() => host.view.lastAuto?.action === "bid");
  assert.ok(host.view.lastAuto.value >= 1 && host.view.lastAuto.value <= 4);
  assert.equal(host.view.expiresAt, expiry);
  const initialLedger = (await game.request(`${game.ledger}/snapshot`)).data.game;
  assert.equal(initialLedger.minimumBid, 10);
  assert.deepEqual(initialLedger.pace, { bidSeconds: 3, playSeconds: 3 });
  assert.deepEqual(initialLedger.settlementConfig, { weights: [10, 20, 30], stake: 2 });
  await game.bidAll(game.players, [4, 3, 3]);
  const actor = game.players.find((player) => player.view.seat === host.view.turn);
  await waitFor(() => actor.view.legal.length > 0);
  const legal = actor.view.legal;
  const playingExpiry = host.view.expiresAt;
  const watcher = game.players.find((player) => player !== actor);
  actor.socket.close();
  await waitFor(() => watcher.view.lastAuto?.action === "play", 8000);
  assert.equal(watcher.view.lastAuto.seat, actor.view.seat);
  assert.equal(watcher.view.lastAuto.value, undefined);
  assert.equal(watcher.view.expiresAt, playingExpiry);
  await actor.connect();
  await waitFor(() => actor.view.hand.length === 12);
  assert.ok(legal.includes(actor.view.autoNotice.value));
});

test("a recurring group switches modes, keeps member IDs, confirms payments once, and restores its history", async (t) => {
  const worker = await localWorker();
  t.after(() => worker.dispose());
  await worker.start();
  const game = harness(t, worker.origin);
  const [host, ...guests] = game.players;
  await game.setup({ bidSeconds: 0, playSeconds: 0, weights: [10, 20, 30] });
  for (const guest of guests) await game.join(guest);
  await game.apply(host, "start");
  const hostId = host.view.seats[host.view.seat].id;
  await game.bidAll(game.players, [10, 1, 1, 1]);
  await game.playDeal(game.players);
  await game.apply(host, "end");
  const snapshot = async () => (await game.request(game.ledger + "/snapshot")).data;
  const command = (player, expectedRevision, action, payload = {}, key) =>
    game.request(game.ledger + "/command", { player, key, body: { expectedRevision, action, payload } });
  const side = await snapshot();
  const players = side.game.players;
  const config = { mode: "manual", players, hostId, dealerId: players[0].id,
    settings: { bidSeconds: 0, playSeconds: 0, weights: [5, 10, 15], stake: 1 } };
  assert.equal((await command(guests[0], side.revision, "mark-paid")).status, 403);
  assert.equal((await command(host, side.revision, "group-next", config)).status, 200);
  const manual = await snapshot();
  assert.equal(manual.game.gameIndex, 2);
  assert.equal((await command(host, manual.revision, "open-online")).status, 409);
  assert.deepEqual(manual.summary.payouts, side.summary.payouts);
  assert.equal((await command(host, side.revision, "mark-paid")).status, 409);
  assert.equal((await command(host, side.revision, "group-next", {
    ...config, mode: "online",
  })).status, 409);
  const key = randomUUID();
  assert.equal((await command(host, manual.revision, "mark-paid", {}, key)).status, 200);
  assert.equal((await command(host, manual.revision, "mark-paid", {}, key)).data.replayed, true);
  const paid = await snapshot();
  assert.deepEqual(paid.summary.transfersDue, []);
  assert.equal(paid.game.payments.length, 1);
  assert.deepEqual(paid.game.payments[0].transfers, side.summary.transfersDue);
  assert.equal((await command(host, paid.revision, "finish-group-game")).status, 200);
  const closed = await snapshot();
  const nextGame = { ...config, mode: "online" };
  const wrongSeat = players.find((p) => p.id !== hostId).id;
  assert.equal((await command(host, closed.revision, "group-next", { ...nextGame, hostId: wrongSeat })).status, 409);
  const nextKey = randomUUID();
  assert.equal((await command(host, closed.revision, "group-next", nextGame, nextKey)).status, 200);
  assert.equal((await command(host, closed.revision, "group-next", nextGame, nextKey)).data.replayed, true);
  await Promise.all(game.players.map((p) => p.connect()));
  assert.equal(host.view.phase, "lobby");
  assert.equal(host.view.seats.filter((s) => s.reserved).length, 4);
  await game.apply(host, "start");
  const activeOnline = await game.request(game.ledger + "/snapshot");
  assert.equal((await game.request(game.ledger + "/command", {
    player: host, body: { expectedRevision: activeOnline.data.revision, action: "group-next",
      payload: { mode: "manual", players: activeOnline.data.game.players, hostId: host.view.seats[host.view.seat].id,
        dealerId: activeOnline.data.game.roundInfo[1].dealerId,
        settings: activeOnline.data.game.settlementConfig } },
  })).status, 409);
  assert.equal(host.view.gameIndex, 3);
  assert.equal(host.view.seats[host.view.seat].id, hostId);
  assert.deepEqual(host.view.settings.weights, [5, 10, 15]);
  const file = await game.request(game.path + "/export", { player: host });
  const restored = await game.request("/api/ledger/setup", { player: host, body: { action: "restore",
    expectedRevision: 0, recoveryKey: hex(32), payload: file.data } });
  assert.equal(restored.status, 201);
  const history = await game.request("/api/ledger/" + restored.data.id + "/history/2");
  assert.deepEqual(history.data.ledger.game.payments, paid.game.payments);
});

test("a sleeping table keeps its hand, elects the first returner, and seats four friends on the same ledger @extended", { timeout: 110_000 }, async t => {
  const worker = await localWorker();
  t.after(() => worker.dispose());
  await worker.start();
  const game = harness(t, worker.origin);
  const [owner, b, c, d] = game.players;
  await game.setup({ bidSeconds: 3, playSeconds: 3 });
  for (const guest of [b, c, d]) await game.join(guest);
  await game.apply(owner, "order", { value: owner.view.seats.map(p => p.id).reverse() });
  await game.apply(owner, "start");
  assert.deepEqual(owner.view.seats.map(p => p.name), [d, c, b, owner].map(p => p.name));
  const ids = Object.fromEntries(owner.view.seats.map(p => [p.name, p.id]));
  const hand = b.view.hand;
  const turn = owner.view.turn;
  const visitor = game.actor("E");
  await visitor.connect();
  for (const p of game.players) p.socket.close();
  await waitFor(() => visitor.view.seats.every(p => !p.online));
  assert.equal(visitor.view.clock.deadline, null);
  await waitFor(() => visitor.view.sleeping, 72_000);
  assert.equal(visitor.view.turn, turn);
  assert.ok(visitor.view.seats.every(p => p.bid === null));
  assert.equal(visitor.view.canStartFresh, true);
  await b.connect();
  await waitFor(() => b.view.host);
  assert.deepEqual(b.view.hand, hand);
  assert.equal(b.view.clock.deadline, null);
  assert.equal((await game.command(visitor, "fresh", { value: "E" })).status, 409);
  assert.equal((await game.request(game.ledger + "/editor", { player: b })).status, 403);
  assert.equal((await game.request(game.path + "/export", { player: b })).status, 403);
  assert.equal((await game.request(game.ledger + "/editor", { player: owner })).status, 200);
  await game.apply(b, "fresh", { value: b.name });
  for (const p of [c, d, visitor]) {
    if (p === visitor) p.socket.close();
    await game.join(p);
  }
  await game.apply(b, "start");
  assert.equal(b.view.gameIndex, 2);
  assert.deepEqual(b.view.seats.map(p => p.name), [d, c, b, visitor].map(p => p.name));
  for (const p of b.view.seats.filter(p => p.name !== visitor.name)) assert.equal(p.id, ids[p.name]);
  assert.ok(b.view.scores.game.inactivePlayers.some(p => p.id === ids.Host));
  assert.equal((await game.request(game.ledger + "/history/1")).status, 200);
  await owner.connect();
  assert.equal(owner.view.host, false);
  assert.deepEqual(owner.view.hand, []);
});

test("a seated guest can take over a paused game after the host disconnects @extended", { timeout: 110_000 }, async t => {
  const worker = await localWorker();
  t.after(() => worker.dispose());
  await worker.start();
  const game = harness(t, worker.origin);
  const [host, b, c, d] = game.players;
  await game.setup();
  for (const p of [b, c, d]) await game.join(p);
  await game.apply(host, "start");
  await game.apply(host, "pause");
  host.socket.close();
  await waitFor(() => b.view.seats.some(p => p.host && !p.online));
  assert.equal((await game.command(b, "take-host")).status, 409);
  await waitFor(() => b.view.canTakeHost && c.view.canTakeHost, 72_000);
  const results = await Promise.all([b, c].map(p => game.command(p, "take-host")));
  assert.deepEqual(results.map(r => r.status).sort(), [200, 409], JSON.stringify(results));
  const winner = results[0].status === 200 ? b : c;
  await waitFor(() => winner.view.host);
  await host.connect();
  assert.equal(host.view.host, false);
  assert.equal(host.view.pausedBy, "Host");
  await game.apply(winner, "resume");
  assert.equal((await game.command(host, "pause")).status, 403);
  assert.equal((await game.request(game.ledger + "/editor", { player: winner })).status, 403);
});

test("a substitute plays the remaining hand for its bidder and scores their own subsequent deal", async t => {
  const worker = await localWorker();
  t.after(() => worker.dispose());
  await worker.start();
  const game = harness(t, worker.origin);
  const [host, outgoing, c, d] = game.players;
  await game.setup();
  for (const p of [outgoing, c, d]) await game.join(p);
  await game.apply(host, "start");
  await game.bidAll(game.players, [3, 3, 2, 2]);
  const target = outgoing.view.seat;
  const bidder = host.view.seats[target].id;
  const remaining = outgoing.view.hand;
  await game.apply(outgoing, "leave");
  const sub = game.actor("Substitute");
  await game.join(sub);
  await waitFor(() => host.view.requests.length === 1);
  await game.apply(host, "approve", { requestId: host.view.requests[0].id, target, replace: true });
  await waitFor(() => sub.view.seat === target);
  const subId = sub.view.seats[target].id;
  assert.notEqual(subId, bidder);
  assert.ok(host.view.scores.game.inactivePlayers.some(player => player.id === subId && player.name === sub.name));
  assert.deepEqual(sub.view.hand, remaining);
  const seated = [host, sub, c, d];
  await game.playDeal(seated);
  assert.equal(host.view.scores.game.roundData[1].actuals[bidder], host.view.seats[target].wins);
  assert.equal(host.view.scores.game.roundData[1].actuals[subId], undefined);
  const upcomingDealer = host.view.seats[nextSeat(host.view.regularDealer)].id;
  const order = host.view.seats.map(p => p.id).reverse();
  await game.apply(host, "order", { value: order });
  await game.apply(host, "next");
  assert.deepEqual(host.view.seats.map(p => p.id), order);
  await game.bidAll(seated, [3, 3, 2, 2]);
  assert.equal(host.view.scores.game.roundInfo[2].dealerId, upcomingDealer);
  assert.ok(host.view.scores.game.roundData[2].bids[subId]);
  await game.apply(host, "end");
  await waitFor(() => sub.view.phase === "ended");
  await game.apply(sub, "fresh", { value: sub.name });
  assert.equal(sub.view.host, true);
  assert.equal(sub.view.owner, false);
  assert.equal(sub.view.seats.filter(Boolean).length, 1);
});

test("first returning friend hosts the next lobby after a completed game and carries balances forward @extended", { timeout: 150_000 }, async t => {
  const worker = await localWorker();
  t.after(() => worker.dispose());
  await worker.start();
  const game = harness(t, worker.origin);
  const [a, b, c, d] = game.players;
  await game.setup();
  for (const p of [b, c, d]) await game.join(p);
  await game.apply(a, "start");
  for (let deal = 1; deal <= 5; deal++) {
    if (deal > 1) await game.apply(a, "next");
    await game.bidAll(game.players, [3, 3, 2, 2]);
    await game.playDeal(game.players);
  }
  if (a.view.scores.summary.pendingTie.length) await game.apply(a, "settle", { value: { splitTie: true } });
  const balances = a.view.scores.summary.payouts;
  const openingSeat = a.view.seats.findIndex(p => p.id === a.view.scores.game.roundInfo[1].bidderOrder[0]);
  const e = game.actor("E");
  const returning = a.view.seats.map(p => p.name === a.name ? e.name : p.name);
  await e.connect();
  for (const p of game.players) p.socket.close();
  await waitFor(() => e.view.sleeping, 72_000);
  await b.connect();
  await waitFor(() => b.view.host && b.view.phase === "lobby");
  assert.deepEqual(b.view.seats.map(p => p?.name ?? null), [b.name, null, null, null]);
  await game.join(c);
  await game.join(d);
  e.socket.close();
  await game.join(e);
  await game.apply(b, "settings", { value: { bidSeconds: 0, playSeconds: 0, weights: [5, 10, 15] } });
  await game.apply(b, "start");
  const second = b.view.scores;
  assert.deepEqual(b.view.seats.map(p => p.name), returning);
  assert.equal(b.view.turn, (openingSeat + 1) % 4);
  for (const [id, amount] of Object.entries(balances)) assert.equal(second.summary.payouts[id], amount);
  assert.deepEqual(second.game.settlementConfig.weights, [5, 10, 15]);
  assert.deepEqual((await game.request(game.ledger + "/history/1")).data.ledger.summary.payouts, balances);
});

test("new groups need no backup codes and the same name reclaims a departed lobby host", async t => {
  const worker = await localWorker();
  t.after(() => worker.dispose());
  await worker.start();
  const game = harness(t, worker.origin);
  const [host] = game.players;
  const setup = { key: randomUUID(), player: host, body: { name: "Friday", player: host.name, settings: { currency: "NPR", cardCounter: true } } };
  assert.equal((await game.createTable(setup)).status, 201);
  assert.equal((await game.createTable(setup)).status, 200);
  await host.connect();
  await game.apply(host, "leave");
  const newDevice = game.actor(host.name);
  await game.join(newDevice);
  await waitFor(() => host.view.seat === -1);
  assert.ok(newDevice.view.owner && newDevice.view.host);
  assert.equal((await game.command(host, "bots")).status, 403);
  await game.apply(newDevice, "bots");
  await game.apply(newDevice, "start");
  assert.equal(newDevice.view.scores.game.currency, "NPR");
  assert.equal(newDevice.view.scores.game.tableOptions.cardCounter, true);
  const target = newDevice.view.seats.find(p => p.bot).id;
  await game.apply(newDevice, "react", { target, value: "💣" });
  const sender = newDevice.view.seats[newDevice.view.seat].id;
  assert.equal(newDevice.view.reactions[sender].targetId, target);
  assert.equal((await game.request(game.path + "/recover", { player: host, body: { newToken: hex(32) } })).status, 403);
});

test("ledger visitors can watch without taking a seat and only the departing device sees its return option", async t => {
  const worker = await localWorker();
  t.after(() => worker.dispose());
  await worker.start();
  const game = harness(t, worker.origin);
  const [host, guest, ...others] = game.players;
  await game.setup();
  const watcher = game.actor("Visitor");
  const watch = player => game.request(game.path + "/join", { player, body: { name: player.name, watch: true } });
  assert.equal((await watch(game.actor(host.name))).status, 409);
  assert.equal((await watch(host)).status, 409);
  assert.equal((await watch(watcher)).status, 200);
  await watcher.connect();
  assert.equal(watcher.view.spectating, true);
  assert.equal(watcher.view.seats.filter(Boolean).length, 1);
  for (const player of [guest, ...others]) await game.join(player);
  await waitFor(() => host.view.seats.every(seat => seat?.online));
  await game.apply(host, "start");
  await waitFor(() => guest.view.hand?.length === 13 && watcher.view.phase === "bidding");
  assert.deepEqual(watcher.view.hand, []);
  assert.equal(watcher.view.seat, -1);
  const hand = guest.view.hand;
  await game.apply(guest, "leave");
  const { data } = await game.request(game.path, { player: guest });
  assert.equal(data.seated, false);
  assert.equal(data.away, true);
  assert.equal(data.revision, guest.view.revision);
  assert.equal((await game.request(game.path)).data.away, undefined);
  assert.equal((await game.request(game.path, { player: watcher })).data.away, undefined);
  assert.equal((await watch(game.actor(guest.name))).status, 409);
  assert.equal((await game.command(watcher, "return")).status, 403);
  await game.apply(guest, "return", { revision: data.revision });
  assert.deepEqual(guest.view.hand, hand);
  assert.equal((await game.request(game.path, { player: guest })).data.seated, true);
});

test("host swaps survive a spectator substitution and cannot move live hands", async t => {
  const worker = await localWorker();
  t.after(() => worker.dispose());
  await worker.start();
  const game = harness(t, worker.origin);
  const [host, a, b, c] = game.players;
  await game.setup({ bidSeconds: 0, playSeconds: 0 });
  await game.join(a);
  await waitFor(() => host.view.seats[1]?.online && a.view.revision === host.view.revision);
  assert.equal((await game.command(a, "swap", { target: 0, value: 1 })).status, 403);
  for (const value of [0, -1, 4, 1.5, "1"]) {
    assert.equal((await game.command(host, "swap", { target: 0, value })).status, 409);
  }
  await game.apply(host, "swap", { target: 0, value: 3 });
  await game.join(b);
  await game.join(c);
  const guest = game.actor("Extra");
  await game.join(guest);
  await waitFor(() => host.view.spectators?.[0]?.online);
  await game.apply(host, "swap", { target: 1, value: 2 });
  await game.apply(host, "dealer", { value: host.view.seats[2].id });
  await game.apply(host, "approve", { requestId: host.view.spectators[0].id, target: 1, replace: true });
  assert.deepEqual(host.view.seatOrder, [3, 2, 1, 0]);
  assert.equal(host.view.spectators[0].name, a.name);
  await game.apply(host, "start");
  assert.deepEqual(host.view.seats.map(p => p.name), [c.name, b.name, guest.name, host.name]);
  assert.equal(host.view.turn, 2);
  assert.equal(host.view.seatOrder, undefined);
  assert.equal((await game.command(host, "swap", { target: 1, value: 2 })).status, 409);
  await waitFor(() => a.view.spectating && a.view.revision === host.view.revision);
  assert.deepEqual(a.view.hand, []);
  assert.deepEqual(a.view.legal, []);
  assert.equal(Object.hasOwn(a.view, "sharedHand"), false);
});

test("host shuffle changes the lobby seat order while keeping the roster and selected dealer", async t => {
  const worker = await localWorker();
  t.after(() => worker.dispose());
  await worker.start();
  const game = harness(t, worker.origin);
  const [host, ...guests] = game.players;
  await game.setup({ bidSeconds: 0, playSeconds: 0 });
  assert.equal((await game.command(host, "shuffle")).status, 409);
  for (const guest of guests) await game.join(guest);
  await waitFor(() => host.view.seats.every(seat => seat?.online));

  assert.equal((await game.command(guests[0], "shuffle")).status, 403);
  const identities = host.view.seats.map(seat => seat.id);
  await game.apply(host, "dealer", { value: identities[2] });
  assert.equal(host.view.nextDealerId, identities[2]);

  let previousOrder = host.view.seatOrder ?? [0, 1, 2, 3];
  for (let shuffle = 0; shuffle < 2; shuffle++) {
    await game.apply(host, "shuffle");
    const order = host.view.seatOrder;
    assert.deepEqual([...order].sort(), [0, 1, 2, 3]);
    assert.notDeepEqual(order, previousOrder);
    assert.deepEqual(order.map(index => host.view.seats[index].id).sort(), [...identities].sort());
    assert.equal(host.view.nextDealerId, identities[2]);
    previousOrder = order;
  }

  // Initial ledger IDs are assigned at Start, so compare names and each
  // original session's seat across that boundary.
  const orderedNames = host.view.seatOrder.map(index => host.view.seats[index].name);
  const dealer = host.view.seatOrder.indexOf(2);
  await game.apply(host, "start");
  assert.deepEqual(host.view.seats.map(seat => seat.name), orderedNames);
  assert.equal(host.view.dealer, dealer);
  for (const player of game.players) {
    await waitFor(() => player.view.phase === "bidding");
    assert.equal(orderedNames[player.view.seat], player.name);
  }
  assert.equal((await game.command(host, "shuffle")).status, 409);
});

test("clearing a named next dealer restores automatic dealer selection", async t => {
  const worker = await localWorker();
  t.after(() => worker.dispose());
  await worker.start();
  const game = harness(t, worker.origin);
  const [host, ...guests] = game.players;
  await game.setup({ bidSeconds: 0, playSeconds: 0 });
  for (const guest of guests) await game.join(guest);
  await waitFor(() => host.view.seats.every(seat => seat?.online));

  await game.apply(host, "dealer", { value: host.view.seats[2].id });
  assert.ok(host.view.nextDealerId);
  await game.apply(host, "dealer", { value: "" });
  assert.equal(Boolean(host.view.nextDealerId), false);
  await game.apply(host, "start");
  assert.equal(host.view.phase, "bidding");
  assert.ok(Number.isInteger(host.view.dealer) && host.view.dealer >= 0 && host.view.dealer < 4);
});

test("spectators see public cards but never private hands, and hosts can lock and manage the table", async t => {
  const worker = await localWorker();
  t.after(() => worker.dispose());
  await worker.start();
  const game = harness(t, worker.origin);
  const [host, ...guests] = game.players;
  await game.setup({ bidSeconds: 0, playSeconds: 0 });
  assert.equal((await game.command(host, "lock", { value: true })).status, 409);
  for (const player of guests) await game.join(player);
  await waitFor(() => host.view.seats.every(seat => seat?.online));
  await game.apply(host, "start");

  const activeDuplicate = game.actor(guests[0].name);
  assert.equal((await game.request(game.path + "/join", {
    player: activeDuplicate, body: { name: guests[0].name },
  })).status, 409);
  assert.equal((await game.request(game.ledger + "/claim", {
    player: activeDuplicate, body: { name: guests[0].name },
  })).status, 409);
  const duplicateSeat = guests[0].view.seat;
  guests[0].socket.close();
  await waitFor(() => host.view.seats[duplicateSeat]?.online === false);
  const reconnectDuplicate = game.actor(guests[0].name);
  assert.equal((await game.request(game.path + "/join", {
    player: reconnectDuplicate, body: { name: guests[0].name },
  })).status, 409);
  assert.equal((await game.request(game.ledger + "/claim", {
    player: reconnectDuplicate, body: { name: guests[0].name },
  })).status, 409);
  await guests[0].connect();
  await waitFor(() => host.view.seats[duplicateSeat]?.online);

  const spectator = game.actor("Table watcher");
  await game.join(spectator);
  await waitFor(() => host.view.requests.length === 1 && host.view.spectators?.length === 1);
  let request = host.view.requests[0];
  assert.equal(request.name, spectator.name);
  assert.equal(request.id, spectator.view.spectatorId);
  assert.equal(spectator.view.spectating, true);
  assert.equal(spectator.view.seat, -1);
  assert.deepEqual(spectator.view.hand, []);
  assert.deepEqual(spectator.view.legal, []);
  for (const key of ["watch", "sharedHand", "canRequestHand", "handRequests"]) {
    assert.equal(Object.hasOwn(spectator.view, key), false, `spectator view must omit ${key}`);
  }

  const target = guests[0];
  const targetId = target.view.seats[target.view.seat].id;
  assert.equal((await game.command(spectator, "request-hand", { target: targetId })).status, 403);
  assert.equal((await game.command(spectator, "request-hand", {
    target: targetId, gameIndex: spectator.view.gameIndex,
  })).status, 403);
  assert.equal((await game.command(target, "answer-hand", {
    requestId: spectator.view.spectatorId, value: "approve",
  })).status, 403);
  assert.equal((await game.command(target, "answer-hand", {
    requestId: spectator.view.spectatorId, value: "approve", gameIndex: target.view.gameIndex,
  })).status, 403);
  await game.bidAll(game.players, [3, 3, 3, 3]);
  for (let play = 0; play < 4; play++) {
    const seat = host.view.turn;
    const player = game.players.find(candidate => candidate.view.seat === seat);
    await waitFor(() => player.view.turn === seat && player.view.legal.length > 0);
    await game.apply(player, "play", { value: player.view.legal[0] });
  }
  await waitFor(() => spectator.view.publicTricks?.length === 1);
  assert.equal(spectator.view.publicTricks[0].plays.length, 4);
  assert.ok(spectator.view.publicTricks[0].plays.every(play => play.id && play.name && play.card));
  for (const player of [...game.players, spectator]) {
    for (const key of ["watch", "sharedHand", "canRequestHand", "handRequests"]) {
      assert.equal(Object.hasOwn(player.view, key), false, `${player.name} view must omit ${key}`);
    }
  }
  assert.equal(request.seatLimit, undefined);
  assert.equal((await game.command(host, "approve", {
    requestId: request.id, target: guests[1].view.seat,
  })).status, 409);

  await game.apply(host, "lock", { value: true });
  assert.equal(host.view.locked, true);
  await waitFor(() => spectator.view.phase === "blocked");
  assert.equal(spectator.view.publicTricks, undefined);
  assert.equal(spectator.view.playedCards, undefined);
  assert.equal(spectator.view.sharedHand, undefined);
  assert.equal((await game.command(host, "spectate", { target: guests[0].view.seat })).status, 403);
  assert.equal((await game.command(host, "bots")).status, 409);
  const outsider = game.actor("Locked visitor");
  await outsider.connect();
  assert.equal((await game.request(game.path + "/join", { player: outsider, body: { name: outsider.name } })).status, 403);
  assert.ok(outsider.view.blocked);
  assert.equal(Object.hasOwn(outsider.view, "hand"), false);
  assert.equal(Object.hasOwn(outsider.view, "seats"), false);

  await game.apply(host, "lock", { value: false });
  spectator.socket.close();
  await game.join(spectator);
  await waitFor(() => host.view.requests.length === 1 &&
    host.view.requests[0].id !== request.id);
  request = host.view.requests[0];
  await game.apply(host, "transfer-host", { target: guests[0].view.seat });
  await waitFor(() => guests[0].view.host);
  assert.equal(guests[0].view.owner, false);
  assert.equal((await game.request(game.path + "/export", { player: guests[0] })).status, 403);
  assert.equal((await game.request(game.path + "/export", { player: host })).status, 200);
  await game.apply(host, "spectate");
  await waitFor(() => host.view.spectating);
  assert.equal(host.view.seat, -1);
  await game.apply(guests[0], "spectate", { target: guests[1].view.seat });
  await waitFor(() => guests[1].view.spectating);
  assert.equal(guests[1].view.seat, -1);
  await game.apply(guests[0], "ban", { target: request.id });
  await waitFor(() => spectator.view.blocked);
  assert.equal(Object.hasOwn(spectator.view, "seats"), false);
  await game.apply(guests[0], "unban", { target: request.id });
});

test("face-up card counter is opt-in for seated players and admitted spectators", { timeout: 30_000 }, async t => {
  const worker = await localWorker();
  t.after(() => worker.dispose());
  await worker.start();
  const game = harness(t, worker.origin);
  const [host, ...guests] = game.players;
  await game.setup({ bidSeconds: 0, playSeconds: 0, cardCounter: true });
  for (const player of guests) await game.join(player);
  await waitFor(() => host.view.seats.every(seat => seat?.online));
  await game.apply(host, "start");
  const spectator = game.actor("Visitor");
  await game.join(spectator);
  await waitFor(() => spectator.view.spectating && host.view.spectators?.some(entry => entry.id === spectator.view.spectatorId));
  await game.bidAll(game.players, [3, 3, 3, 3]);

  const dropped = [];
  async function checkCounter() {
    const participants = [...game.players, spectator];
    await waitFor(() => participants.every(player => player.view.playedCards?.length === dropped.length));
    for (const player of participants) assert.deepEqual(player.view.playedCards, dropped);
    assert.deepEqual(spectator.view.hand, []);
    assert.deepEqual(spectator.view.legal, []);
  }
  await checkCounter();
  for (let count = 1; count <= 5; count++) {
    const turn = game.players.find(player => player.view.seat === host.view.turn);
    if (count === 5) {
      assert.equal(spectator.view.publicTricks.length, 1);
      assert.equal(spectator.view.publicTricks[0].plays.length, 4);
      spectator.socket.close();
      await waitFor(() => !host.view.spectators[0].online);
      await spectator.connect();
      await checkCounter();
    }
    await waitFor(() => turn.view.legal.length > 0);
    const card = turn.view.legal[0];
    await game.apply(turn, "play", { value: card });
    dropped.push(card);
    await checkCounter();
  }
  const visitor = game.actor("Outside");
  await visitor.connect();
  assert.equal(visitor.view.playedCards, undefined);
  await game.apply(host, "kick", { target: spectator.view.spectatorId });
  await waitFor(() => spectator.view.kicked);
  assert.equal(spectator.view.spectating, undefined);
  assert.equal(spectator.view.publicTricks, undefined);
  assert.equal(spectator.view.playedCards, undefined);
  assert.equal((await game.command(spectator, "request-hand", { target: host.view.seats[host.view.seat].id })).status, 403);
  assert.equal((await game.request(game.path + "/join", { player: spectator, body: { name: spectator.name } })).status, 200);
  await waitFor(() => spectator.view.spectating);
  await checkCounter();
});

test("a previous player cannot see another hand through seating or either join path", async t => {
  const worker = await localWorker();
  t.after(() => worker.dispose());
  await worker.start();
  const game = harness(t, worker.origin);
  const [host, first, second, fourth] = game.players;
  await game.setup();
  for (const player of [first, second, fourth]) await game.join(player);
  await game.apply(host, "start");
  await waitFor(() => game.players.every(player => player.view.hand.length === 13));
  for (const player of game.players) assert.equal(Object.hasOwn(player.view, "playedCards"), false);
  const originalSeat = first.view.seat;
  await game.apply(host, "spectate", { target: originalSeat });
  await waitFor(() => first.view.spectating);
  assert.equal(first.view.playedCards, undefined);
  assert.equal(host.view.spectators[0].seatLimit, originalSeat);
  assert.deepEqual(first.view.hand, []);
  const result = await game.command(host, "approve", {
    requestId: first.view.spectatorId, target: second.view.seat, replace: true,
  });
  assert.equal(result.status, 409);
  assert.match(result.data.error, /seen another hand/);
  await game.apply(first, "leave");
  await game.apply(second, "leave");
  for (const endpoint of [game.path + "/join", game.ledger + "/claim"]) {
    const result = await game.request(endpoint, { player: first, body: { name: second.name } });
    assert.equal(result.status, 409);
    assert.equal(result.data.error, endpoint.endsWith("/join")
      ? "Use your own registered human name." : "Use a fresh session for this player.");
  }
  assert.deepEqual(first.view.hand, []);
  assert.equal(first.view.sharedHand, undefined);
});

test("a duplicate device can reclaim the reserved seat after disconnect grace expires @extended", { timeout: 90_000 }, async t => {
  const worker = await localWorker();
  t.after(() => worker.dispose());
  await worker.start();
  const game = harness(t, worker.origin);
  const [host, guest] = game.players;
  await game.setup({ bidSeconds: 0, playSeconds: 0 });
  await game.join(guest);
  await game.apply(host, "bots");
  await waitFor(() => host.view.seats.every(seat => seat?.online));
  await game.apply(host, "start");
  guest.socket.close();
  await waitFor(() => host.view.seats[guest.view.seat]?.online === false);
  const seat = guest.view.seat;
  const hand = [...guest.view.hand];
  await wait(61_000);
  const replacement = game.actor(guest.name);
  assert.equal((await game.request(game.ledger + "/claim", {
    player: replacement, body: { name: guest.name },
  })).status, 200);
  await game.join(replacement);
  assert.equal(replacement.view.seat, seat);
  assert.deepEqual(replacement.view.hand, hand);
  assert.equal((await game.command(guest, "play", { value: hand[0] })).status, 409);
});

test("locked and banned tables stay read-only while the group ledger remains public", async t => {
  const worker = await localWorker();
  t.after(() => worker.dispose());
  await worker.start();
  const game = harness(t, worker.origin);
  const [host, ...guests] = game.players;
  await game.setup({ bidSeconds: 0, playSeconds: 0 });
  for (const player of guests) await game.join(player);
  await game.apply(host, "start");
  await game.apply(host, "lock", { value: true });
  const outsider = game.actor("Outside");
  const locked = await game.request(game.path + "/join", { player: outsider, body: { name: outsider.name } });
  assert.equal(locked.status, 403);
  await outsider.connect();
  assert.ok(outsider.view.blocked);
  assert.equal(Object.hasOwn(outsider.view, "seats"), false);
  assert.ok((await game.request(game.ledger + "/snapshot")).data.game);
  await game.apply(host, "lock", { value: false });
  await game.join(outsider);
  assert.equal(outsider.view.spectating, true);
  const spectatorId = outsider.view.spectatorId;
  await game.apply(host, "ban", { target: spectatorId });
  await waitFor(() => outsider.view.blocked);
  assert.ok(outsider.view.blocked);
  assert.equal(Object.hasOwn(outsider.view, "seats"), false);
  assert.equal((await game.request(game.path + "/join", {
    player: game.actor("Banned return"), body: { name: outsider.name },
  })).status, 403);
  await game.apply(host, "unban", { target: spectatorId });
  const replacement = game.actor(outsider.name);
  await game.join(replacement);
  assert.equal(replacement.view.spectating, true);
});
