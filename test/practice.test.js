import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { test } from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import { winningPlay } from "../server/src/services/callbreakCards.js";
import { localWorker } from "./local-worker.js";
import { waitFor } from "./wait-for.js";

const hex = bytes => randomBytes(bytes).toString("hex");

test("three bots finish a practice game without changing the group's outstanding balances @extended",
  { timeout: 150_000 }, async t => {
    const worker = await localWorker();
    t.after(() => worker.dispose());
    await worker.start();
    const id = hex(16);
    const ledger = worker.origin + "/api/ledger/" + id;
    const table = worker.origin + "/api/table/" + id;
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

    const { view: manual } = await request(ledger + "/setup", editor, {
      expectedRevision: 0, action: "create", recoveryKey: hex(32),
      payload: { players: ["A", "B", "C", "D"], name: "Friday", rulesVersion: 2, weights: [5, 10, 15] },
    }, 201);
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
    const settings = { bidSeconds: 0, playSeconds: 0, botDelayMs: 100, showBacks: false, cardCounter: true };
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
    assert.equal(host.view.scores.game.practice, true);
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
        if (host.view.phase === "bidding") await act("bid", 3);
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
    assert.equal(side.status, "Practice");
    assert.ok(Object.values(side.payouts).every(n => n === 0));
    assert.equal(side.logs.length, 1);
    assert.equal(side.logs[0].tricks.length, 13);
    assert.deepEqual((await request(ledger + "/history/2", phone)).logs, []);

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
      await finishDeal();
    }
    assert.equal(host.view.phase, "finished");
    assert.equal(host.view.nextDealAt, undefined);
    if (host.view.scores.summary.pendingTie.length) await act("settle", { splitTie: true });
    const [nextDealer, nextBidder] = host.view.scores.game.roundInfo[5].bidderOrder;
    await advance("rematch");
    assert.equal(host.view.seats[host.view.regularDealer].id, nextDealer);
    assert.equal(host.view.scores.game.roundInfo[1].bidderOrder[0], nextBidder);
    assert.equal(host.view.scores.game.practice, true);
    assert.equal(host.view.scores.game.displayNumber, 5);
    const archived = await request(ledger + "/history/2", phone);
    assert.equal(archived.logs.length, 5);
    for (const log of archived.logs) {
      assert.equal(log.players.filter(p => p.bot).length, 3);
      assert.equal(new Set(log.tricks.flatMap(trick => trick.plays.map(play => play.card))).size, 52);
      for (const trick of log.tricks) assert.equal(winningPlay(trick.plays).seat, trick.winner);
    }
    const summary = host.view.scores.summary;
    assert.ok(Object.values(archived.ledger.summary.gamePayouts).every(n => n === 0));
    for (const [playerId, amount] of Object.entries(balances)) assert.equal(summary.payouts[playerId], amount);
    assert.deepEqual(summary.transfersDue, financial.summary.transfersDue);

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
