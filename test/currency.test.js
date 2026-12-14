import assert from "node:assert/strict";
import { test } from "node:test";
import {
  applyCommand, createGame, getSummary, historyFor, publicGame, sideGamePayout,
} from "../server/src/services/gameService.js";
import { payoutAmounts, REACTIONS, tableSettings } from "../server/src/services/tableSettings.js";
import { money } from "../client/src/pages/game/components/ui.js";
import { payoutLabel, readPayoutSettings, readTableSettings } from "../client/src/pages/online/readTableSettings.js";

const config = { name: "Friday", players: ["A", "B", "C", "D"], weights: [5, 10, 15], rulesVersion: 2 };
const create = options => createGame("series", { ...config, ...options }, 1);

test("legacy defaults and exact weighted amounts survive display and unchanged form submissions", () => {
  const legacy = tableSettings();
  assert.deepEqual(legacy.weights, [1, 2, 3]);
  assert.equal(legacy.showBacks, true);
  assert.equal(legacy.cardCounter, false);
  assert.equal(legacy.currency, "USD");
  assert.equal(payoutLabel(legacy), "$1 / $2 / $3");
  const original = { weights: [0.001, 2.123, 10000], stake: 1.123 };
  const game = create(original);
  delete game.currency;
  assert.equal(publicGame(game).currency, "USD");
  assert.equal(getSummary(game).currency, "USD");
  assert.equal(historyFor(game).currency, "USD");
  assert.deepEqual(payoutAmounts(game.settlementConfig), [0.001123, 2.384129, 11230]);
  assert.equal(payoutLabel(game.settlementConfig), "$0.001123 / $2.384129 / $11230");
  const form = new FormData();
  original.weights.forEach((weight, i) => form.set("weight" + i, weight));
  form.set("stake", original.stake);
  assert.deepEqual(readPayoutSettings(form), { ...original, currency: "USD" });
  assert.equal(sideGamePayout(readPayoutSettings(form), 10).total, 22464.770504);
});

test("new direct payouts, currency and explicit counter toggles are parsed independently", () => {
  const form = new FormData();
  [5, 10, 15].forEach((weight, i) => form.set("weight" + i, weight));
  form.set("currency", "EUR");
  assert.equal(readTableSettings(form).minimumBid, 9);
  assert.equal(readTableSettings(form, 11).minimumBid, 11);
  assert.deepEqual(readPayoutSettings(form), { currency: "EUR", weights: config.weights, stake: 1 });
  assert.equal(readTableSettings(form).cardCounter, undefined);
  form.set("bidSeconds", 0);
  assert.equal(readTableSettings(form).cardCounter, false);
  form.set("cardCounter", "on");
  const settings = tableSettings(readTableSettings(form));
  assert.equal(settings.cardCounter, true);
  assert.equal(settings.showBacks, true);
  assert.equal(payoutLabel(settings), "€5 / €10 / €15");
  assert.equal(money(0), "$0.0");
  assert.equal(money(-0.000001, "GBP"), "-£0.000001");
  assert.equal(money(10, "INR", true), "+₹10.0");
  assert.equal(money(15, "NPR"), "रु15.0");
  assert.deepEqual(REACTIONS, ["👏", "🔥", "😂", "😮", "🤝", "💔", "💋", "💣"]);
});

test("one currency follows side payouts, receipts and mode changes through event replay", () => {
  const settings = { weights: config.weights, currency: "NPR", cardCounter: true };
  const players = create().players;
  const events = [
    ["open-online", { settings }],
    ["seat-online-game", { players, dealerId: "1", settings: { weights: config.weights } }],
    ["start-online-side", { round: 1, players, bidderId: "2", bids: { 1: 2, 2: 10, 3: 1, 4: 1 } }],
    ["score-online-side", { round: 1, won: 10, remaining: 3 }],
    ["close-online-side", { round: 1 }],
    ["close-group-game", {}],
  ];
  for (const restoring of [false, true]) {
    const game = createGame("series", { ...config, currency: "NPR" }, 1, restoring);
    for (const [index, [action, payload]] of events.entries()) applyCommand(game, action, payload, index + 2, restoring);
    assert.equal(game.tableOptions.cardCounter, true);
    const side = historyFor(game, "1-1");
    assert.equal(side.currency, "NPR");
    assert.deepEqual(side.payouts, { 1: -20, 2: 60, 3: -20, 4: -20 });
    const manual = applyCommand(game, "group-next", {
      mode: "manual", players, dealerId: "2", settings: { weights: [1, 2, 3] },
    }, 8, restoring);
    assert.equal(publicGame(manual).currency, "NPR");
    assert.equal(manual.tableOptions.cardCounter, true);
    const summary = getSummary(manual);
    assert.equal(summary.currency, "NPR");
    assert.deepEqual(summary.payouts, side.payouts);
    applyCommand(manual, "mark-paid", {}, 9, restoring);
    const receipt = historyFor(manual).ledger.game;
    assert.equal(receipt.currency, "NPR");
    assert.deepEqual(receipt.payments[0].transfers, summary.transfersDue);
    assert.deepEqual(getSummary(manual).payouts, { 1: 0, 2: 0, 3: 0, 4: 0 });
  }
});

test("tie previews, the posted settlement and a carried balance use the same currency", () => {
  const game = create({ currency: "INR", weights: [1, 2, 3], stake: 5 });
  for (let round = 1; round <= 5; round++) {
    const bids = { 1: 4, 2: 4, 3: 3, 4: 2 };
    applyCommand(game, "set-bids", { round, bids }, round * 2);
    applyCommand(game, "set-actuals", { round, actuals: bids }, round * 2 + 1);
  }
  const { tiePreviews } = getSummary(game);
  assert.equal(tiePreviews.split.currency, "INR");
  assert.equal(tiePreviews["2"].currency, "INR");
  assert.deepEqual(tiePreviews.split.perPlayerDelta, { 1: 12.5, 2: 12.5, 3: -10, 4: -15 });
  applyCommand(game, "settle-game", { splitTie: true }, 12);
  const next = applyCommand(game, "next-game", {}, 13);
  assert.deepEqual(getSummary(next).payouts, tiePreviews.split.perPlayerDelta);
  assert.equal(getSummary(next).currency, "INR");
  assert.equal(payoutLabel({ ...next.settlementConfig, currency: next.currency }), "₹5 / ₹10 / ₹15");
});

test("unsupported currencies, mixed ledger denominations and invalid counter options are rejected", () => {
  for (const currency of ["", "usd", "constructor", "__proto__", null, ["USD"]]) {
    assert.throws(() => create({ currency }), /currency/);
    assert.throws(() => tableSettings({ currency }), /currency/);
  }
  for (const cardCounter of [1, null, "true"]) {
    assert.throws(() => create({ pace: { cardCounter } }), /counter/);
  }
  const game = create({ currency: "GBP", pace: { cardCounter: true, showBacks: false } });
  assert.equal(game.tableOptions.cardCounter, true);
  assert.equal(game.tableOptions.showBacks, false);
  const settings = { currency: "EUR" };
  const next = { mode: "online", players: game.players, dealerId: "1", settings };
  assert.throws(() => applyCommand(game, "open-online", { settings }, 2), /separate ledger/);
  applyCommand(game, "open-online", { settings: { ...game.settlementConfig, cardCounter: false } }, 3);
  assert.equal(game.tableOptions.cardCounter, false);
  assert.throws(() => applyCommand(game, "seat-online-game", next, 4), /separate ledger/);
  applyCommand(game, "close-group-game", {}, 5);
  assert.throws(() => applyCommand(game, "group-next", next, 6, true), /separate ledger/);
  assert.equal(game.currency, "GBP");
});
