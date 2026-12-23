import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { test } from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import { winningPlay } from "../server/src/services/callbreakCards.js";
import { localWorker } from "./local-worker.js";
import { waitFor } from "./wait-for.js";

const hex = bytes => randomBytes(bytes).toString("hex");

test("smart bot games post balances and log their decisions @extended",
  { timeout: 150_000 }, async t => {
    const worker = await localWorker({ botDelayMs: 100 });
    t.after(() => worker.dispose());
    await worker.start();
    const editor = hex(32);
    const phone = hex(32);
    async function request(url, token, body, status = 200, key = randomUUID()) {
      const response = await fetch(url, {
        method: body ? "POST" : "GET",
        headers: { Authorization: "Bearer " + token, "Content-Type": "application/json", "Idempotency-Key": key },
        body: body && JSON.stringify(body), signal: AbortSignal.timeout(5000),
      });
      const data = await response.json();
      assert.equal(response.status, status, JSON.stringify([url, body, data.error]));
      return data;
    }

    const { id, view: manual } = await request(worker.origin + "/api/ledger/setup", editor, {
      expectedRevision: 0, action: "create", recoveryKey: hex(32),
      payload: { players: ["A", "B", "C", "D"], name: "Friday", rulesVersion: 2, weights: [5, 10, 15] },
    }, 201);
    assert.equal(id, manual.game.seriesId);
    const ledger = worker.origin + "/api/ledger/" + id;
    const table = worker.origin + "/api/table/" + id;
    let revision = manual.revision;
    async function book(action, payload) {
      const { view } = await request(ledger + "/command", editor, { action, payload, expectedRevision: revision });
      revision = view.revision;
      return view;
    }
    await book("set-bids", { round: 1, bids: { 1: 8, 2: 1, 3: 1, 4: 1 } });
    await book("resolve-highbid", { round: 1, bidderId: "1", bidderWon: false });
    const financial = await book("finish-group-game", {});
    const balances = { 1: -30, 2: 10, 3: 10, 4: 10 };
    assert.deepEqual(financial.summary.payouts, balances);
    const settings = { bidSeconds: 0, playSeconds: 0, showBacks: false, cardCounter: true };
    await book("group-next", { mode: "online", players: manual.game.players, hostId: "1", dealerId: "4", settings });

    async function connect(token) {
      const socket = new WebSocket(table.replace("http", "ws") + "/socket", ["callbreak", token]);
      const player = { socket, token };
      socket.onmessage = ({ data }) => {
        if (data !== "pong") player.view = JSON.parse(data);
      };
      const timer = setInterval(() => {
        if (socket.readyState === WebSocket.OPEN) socket.send("ping");
      }, 4000);
      t.after(() => { clearInterval(timer); socket.close(); });
      await waitFor(() => player.view);
      return player;
    }

    let host = await connect(editor);
    async function act(action, value) {
      const { revision, turnVersion } = host.view;
      const key = randomUUID();
      const body = { revision, action, value, turnVersion };
      await request(table + "/command", host.token, body, 200, key);
      await waitFor(() => host.view.revision > revision);
      return { body, key };
    }
    await request(table + "/command", hex(32), { action: "bots", revision: host.view.revision }, 403);
    await request(table + "/command", editor, { action: "settings", value: { currency: "EUR" },
      revision: host.view.revision }, 409);
    assert.equal(host.view.settings.currency, "USD");
    await act("bots");
    assert.equal(host.view.seats.filter(p => p.bot).length, 3);
    await act("bots");
    assert.deepEqual(host.view.seats.map(p => p.name), ["A", "B", "C", "D"]);
    await act("bots");
    await act("start");
    assert.equal(host.view.scores.game.practice, false);
    assert.equal(host.view.turn, host.view.seat);
    assert.equal(host.view.hand.length, 13);
    assert.ok(host.view.seats.every(p => !p.bot || p.cards === undefined));
    const old = host;
    const hand = old.view.hand;
    await request(ledger + "/claim", phone, { name: "a" }, 400);
    await request(ledger + "/claim", phone, { name: "A" }, 409);
    await request(table + "/join", phone, { name: "A" }, 409);
    const second = await connect(phone);
    assert.equal(second.view.seat, -1);
    assert.deepEqual(old.view.hand, hand);
    assert.deepEqual(second.view.hand, []);
    await request(table + "/command", phone, { action: "pause", revision: host.view.revision }, 403);
    await act("leave");
    await request(ledger + "/claim", phone, { name: "A" });
    await waitFor(() => old.view.seat === -1 && second.view.host);
    host = second;
    assert.deepEqual(host.view.hand, hand);
    assert.deepEqual(old.view.hand, []);
    await request(ledger + "/editor", editor, undefined, 403);
    assert.deepEqual(host.view.playedCards, []);
    await request(table + "/command", phone, { action: "react", value: "💋", target: host.view.seats.length,
      revision: host.view.revision }, 400);
    const target = (host.view.seat + 1) % 4;
    await request(table + "/command", phone, { action: "react", value: "👏", target,
      revision: host.view.revision });
    await waitFor(() => host.view.reactions?.["1"]);
    assert.equal(host.view.reactions["1"].targetId, host.view.seats[target].id);
    assert.equal(host.view.reactions["1"].value, "👏");
    await request(table + "/command", phone, { action: "react", value: "🔥", revision: host.view.revision }, 429);

    const { body, key } = await act("bid", 10);
    assert.equal(host.view.seats[host.view.turn].bot, true);
    assert.equal(Object.hasOwn(host.view, "botDecisions"), false);
    assert.equal(Object.hasOwn(host.view.scores.game, "logs"), false, "private decision notes stay out of live table state");
    await act("pause");
    const paused = host.view.revision;
    await request(table + "/command", phone, body, 200, key);
    await wait(350);
    assert.equal(host.view.revision, paused);
    assert.equal(host.view.seats.filter(p => p.bid !== null).length, 1);
    await act("resume");

    async function finishDeal() {
      while (true) {
        await waitFor(() => !["bidding", "playing"].includes(host.view.phase) || host.view.turn === host.view.seat, 8000);
        // A seven call keeps the combined total above the nine auto-award rule.
        if (host.view.phase === "bidding") await act("bid", 7);
        else if (host.view.phase === "playing") {
          assert.ok(host.view.legal.length);
          await act("play", host.view.legal[0]);
        } else return;
      }
    }
    async function advance(action) {
      await wait(Math.max(0, host.view.revealUntil - Date.now()) + 50);
      await act(action);
    }
    await finishDeal();
    assert.equal(host.view.phase, "side-result");
    assert.equal(host.view.nextDealAt - host.view.revealUntil, 12_000);
    const side = await request(ledger + "/history/2-1", phone);
    assert.equal(side.gameType, "ten-bid");
    assert.equal(side.status, "Posted");
    assert.ok(Object.values(side.payouts).some(n => n !== 0));
    assert.equal(side.logs.length, 1);
    assert.equal(side.logs[0].tricks.length, 13);
    assertBotDecisions(side.logs[0]);

    async function finishRegularDeal() {
      while (true) {
        await finishDeal();
        if (host.view.phase === "between" || host.view.phase === "finished") return;
        assert.equal(host.view.phase, "side-result");
        await waitFor(() => host.view.phase !== "side-result", 22_000);
      }
    }
    for (let round = 1; round <= 5; round++) {
      if (round === 1) {
        const due = host.view.nextDealAt;
        await waitFor(() => host.view.phase === "bidding", 22_000);
        assert.ok(host.view.now >= due);
        assert.equal(host.view.nextDealAt, undefined);
        assert.deepEqual(host.view.playedCards, []);
      } else await advance("next");
      assert.equal(host.view.round, round);
      assert.equal(host.view.regularDealer, (round + 2) % 4);
      await finishRegularDeal();
    }
    assert.equal(host.view.phase, "finished");
    assert.equal(host.view.nextDealAt, undefined);
    if (host.view.scores.summary.pendingTie.length) await act("settle", { splitTie: true });
    const [nextDealer, nextBidder] = host.view.scores.game.roundInfo[5].bidderOrder;
    const priorHistory = await request(ledger + "/history", phone);
    const nextDisplayNumber = Math.max(...priorHistory.games.map(game => game.displayNumber)) + 1;
    const beforeRematch = host.view.seats.map(p => p.id);
    await advance("rematch");
    assert.equal(host.view.phase, "lobby");
    assert.deepEqual(host.view.seats.map(p => p.id), beforeRematch);
    assert.equal(host.view.nextDealerId, nextDealer);
    assert.deepEqual(host.view.hand, []);
    await act("start");
    assert.equal(host.view.seats[host.view.regularDealer].id, nextDealer);
    assert.equal(host.view.scores.game.roundInfo[1].bidderOrder[0], nextBidder);
    assert.equal(host.view.scores.game.practice, false);
    assert.equal(host.view.scores.game.displayNumber, nextDisplayNumber);
    const archived = await request(ledger + "/history/2", phone);
    assert.equal(archived.logs.length, 5);
    for (const log of archived.logs) {
      assert.equal(log.players.filter(p => p.bot).length, 3);
      assert.equal(new Set(log.tricks.flatMap(trick => trick.plays.map(play => play.card))).size, 52);
      for (const trick of log.tricks) assert.equal(winningPlay(trick.plays).seat, trick.winner);
      assertBotDecisions(log);
    }
    const summary = host.view.scores.summary;
    assert.ok(Object.values(archived.ledger.summary.gamePayouts).some(n => n !== 0));
    assert.notDeepEqual(summary.payouts, balances, "regular and side payouts change balances");
    assert.ok(summary.transfersDue.length, "bot payouts contribute payment transfers");
    const botIds = new Set(archived.logs.flatMap(log => log.players.filter(player => player.bot).map(player => player.id)));
    assert.equal(botIds.size, 3);
    assert.ok(summary.transfersDue.some(transfer => botIds.has(transfer.from) || botIds.has(transfer.to)));
    assert.ok(summary.botTransfers.some(transfer => botIds.has(transfer.from) || botIds.has(transfer.to)));
    assert.ok(Array.isArray(summary.transfersWithoutBots), "ledger offers a bot-free settlement preview");
    assert.ok(summary.transfersWithoutBots.every(transfer => !botIds.has(transfer.from) && !botIds.has(transfer.to)));
    await request(ledger + "/command", phone, {
      expectedRevision: host.view.scores.revision, action: "mark-paid", payload: { withoutBots: true },
    });
    const afterPaid = await request(ledger + "/snapshot", phone);
    assert.deepEqual(afterPaid.summary.transfersDue, []);
    const receipt = afterPaid.game.payments.at(-1);
    assert.equal(receipt.withoutBots, true);
    assert.ok(Array.isArray(receipt.waivedBotTransfers));
    assert.deepEqual(receipt.waivedBotTransfers, summary.botTransfers);

    const backup = await request(table + "/export", phone);
    const copy = await request(worker.origin + "/api/ledger/setup", hex(32), {
      expectedRevision: 0, action: "restore", recoveryKey: hex(32), payload: backup,
    }, 201);
    assert.deepEqual(copy.view.game.payments.at(-1), receipt);
    assert.deepEqual(copy.view.summary.transfersDue, []);
    assert.deepEqual((await request(worker.origin + "/api/ledger/" + copy.id + "/history/2", phone)).logs, archived.logs);

    // Older shared table links also support claims and invalidate the former seat.
    await waitFor(() => host.view.turn === host.view.seat);
    const nextHand = host.view.hand;
    const returning = hex(32);
    await request(table + "/join", returning, { name: "A" }, 409);
    await act("leave");
    await request(table + "/join", returning, { name: "A" });
    const again = await connect(returning);
    await waitFor(() => host.view.seat === -1);
    assert.equal(again.view.owner, true);
    assert.equal(again.view.host, true);
    assert.deepEqual(again.view.hand, nextHand);
    assert.deepEqual(host.view.hand, []);
    await request(ledger + "/editor", phone, undefined, 403);
    await request(ledger + "/editor", returning);
  });

function assertBotDecisions(log) {
  assert.ok(Array.isArray(log.botDecisions));
  const botSeats = new Set(log.players.flatMap((player, seat) => player.bot ? [seat] : []));
  assert.ok(log.botDecisions.length > 0);
  assert.ok(log.botDecisions.every(decision =>
    botSeats.has(decision.seat) && Number.isInteger(decision.trick) && decision.trick >= 0 &&
    decision.trick <= 13 && (typeof decision.value === "number" || typeof decision.value === "string") &&
    typeof decision.reason === "string" && decision.reason.length > 0 &&
    Number.isInteger(decision.samples) && decision.samples >= 0));
  assert.ok(log.botDecisions.some(decision => decision.trick === 0), "bot decisions include bidding");
  assert.ok(log.botDecisions.some(decision => decision.trick > 0), "bot decisions include card play");
}
