import assert from "node:assert/strict";
import { test } from "node:test";
import { legalCards, winningPlay } from "../server/src/services/callbreakCards.js";
import { forecastBid, worlds } from "../server/src/services/botInference.js";
import { publicState, rollout } from "../server/src/services/botSearch.js";
import { decideBid, decidePlay, possibleOwners } from "../server/src/services/tableBots.js";
import { calcPoints } from "../server/src/utils/gameLogic.js";

const ranks = ["2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K", "A"];
const deck = ["S", "H", "C", "D"].flatMap(suit => ranks.map(rank => suit + rank));
const base = (overrides = {}) => ({
  seat: 0, hand: ["SA", "SK", "SQ", "S8", "S4", "HA", "H7", "C9", "C5", "D8", "D6", "D4", "D2"],
  bids: [null, null, null, null], wins: [0, 0, 0, 0], trick: [], tricks: [], round: 1,
  totals: [0, 0, 0, 0], previousPoints: [[], [], [], []], dealer: 3, minimumBid: 9,
  weights: [5, 10, 15], stake: 1, ...overrides,
});

function checkDecision(decision, { kind, hand, legal } = {}) {
  assert.equal(typeof decision, "object");
  assert.ok(Number.isInteger(decision.samples) && decision.samples >= 0);
  assert.equal(typeof decision.reason, "string");
  assert.ok(decision.reason.trim().length > 0);
  if (kind === "bid") assert.ok(Number.isInteger(decision.value) && decision.value >= 1 && decision.value <= 13);
  if (kind === "play") {
    assert.ok(hand.includes(decision.value), `${decision.value} must be from the acting hand`);
    assert.ok(legal.includes(decision.value), `${decision.value} must be legal`);
  }
  if (decision.alternative !== undefined) assert.notEqual(decision.alternative, decision.value);
}

test("bids are bounded, explained, deterministic, and strong hands support high calls", () => {
  const weak = base({ hand: ["S2", "H2", "H3", "H4", "C2", "C3", "C4", "D2", "D3", "D4", "D5", "D6", "D7"] });
  const strong = base({ hand: ["SA", "SK", "SQ", "SJ", "S10", "S9", "S8", "S7", "S6", "S5", "S4", "S3", "S2"] });
  const low = decideBid(weak);
  const high = decideBid(strong);
  checkDecision(low, { kind: "bid" });
  checkDecision(high, { kind: "bid" });
  assert.ok(high.value > low.value, `all-spade hand (${high.value}) should outbid weak hand (${low.value})`);
  assert.ok(high.value >= 8, `a near-certain 13-trick hand should support a high call, received ${high.value}`);
  assert.deepEqual(decideBid(strong), high);
});

test("the last bot covers the shortfall in rounds one to four and can bid one in round five", () => {
  const weakHand = ["S2", "H2", "H3", "H4", "C2", "C3", "C4", "D2", "D3", "D4", "D5", "D6", "D7"];
  const ordinaryBids = [1, 1, 1, null];
  const early = decideBid(base({ seat: 3, hand: weakHand, bids: ordinaryBids, dealer: 3, round: 1 }));
  checkDecision(early, { kind: "bid" });
  assert.equal(ordinaryBids.reduce((sum, value) => sum + (value ?? 0), 0) + early.value, 9);
  assert.match(early.reason, /auto-award/i);
  assert.equal(early.value, 6, "the last bidder may intentionally complete the guaranteed low-payout award");

  const final = decideBid(base({ seat: 3, hand: weakHand, bids: ordinaryBids, dealer: 3, round: 5 }));
  checkDecision(final, { kind: "bid" });
  assert.equal(final.value, 1);
  assert.equal(decideBid(base({ seat: 3, hand: weakHand, bids: ordinaryBids, round: 5, minimumBid: 13, fastPolicy: true })).value, 1);
  assert.doesNotMatch(final.reason, /auto-award/i);
});

test("the unseen-card model rules out played cards and honors suit-void and failed-overtrump evidence", () => {
  const view = base({
    hand: ["SA", "SK", "SQ", "SJ", "S9", "S8", "S7", "S6", "S5", "H3", "C4", "D5"],
    tricks: [{ plays: [
      { seat: 0, card: "H2" }, { seat: 1, card: "C2" },
      { seat: 2, card: "S10" }, { seat: 3, card: "S3" },
    ], winner: 2 }],
  });
  const owners = possibleOwners(view);
  assert.equal(typeof owners, "object");
  assert.ok(!Object.hasOwn(owners, "H2"));
  assert.ok(!Object.hasOwn(owners, "C2"));
  assert.ok(!Object.hasOwn(owners, "S10"));
  assert.ok(!Object.hasOwn(owners, "S3"));
  for (const card of view.hand) assert.ok(!Object.hasOwn(owners, card), `${card} is known to the bot`);
  const seat1 = 1 << 1;
  const seat3 = 1 << 3;
  for (const card of deck.filter(card => card[0] === "H" && card !== "H2")) {
    assert.equal(owners[card] & seat1, 0, `seat 1 discarded off suit and cannot hold ${card}`);
  }
  for (const card of deck.filter(card => card[0] === "S" && ["SJ", "SQ", "SK", "SA"].includes(card.slice(1)))) {
    assert.equal(owners[card] & seat3, 0, `seat 3 played under S10 and could not hold ${card}`);
  }
});

test("play choices always follow the engine's legal-card rule", () => {
  const cases = [
    base({ hand: ["H2", "HA", "S3", "C2"], trick: [] }),
    base({ hand: ["H2", "HA", "S3", "C2"], trick: [{ seat: 3, card: "H5" }] }),
    base({ hand: ["H2", "HA", "S3", "C2"], trick: [{ seat: 3, card: "H5" }, { seat: 0, card: "HA" }, { seat: 1, card: "H7" }] }),
    base({ hand: ["S2", "S3", "SA", "C2"], trick: [{ seat: 3, card: "H5" }, { seat: 0, card: "S6" }, { seat: 1, card: "S8" }] }),
    base({ hand: ["S2", "H2"], trick: [{ seat: 3, card: "C5" }, { seat: 0, card: "D6" }, { seat: 1, card: "C7" }] }),
  ];
  for (const view of cases) {
    const legal = legalCards(view.hand, view.trick);
    const choice = decidePlay(view);
    checkDecision(choice, { kind: "play", hand: view.hand, legal });
  }
});

test("intent is calculated from private hand and public events, not supplied opponent hands", () => {
  const view = base({ bids: [null, 3, 2, 2], wins: [2, 1, 2, 0], totals: [3, -4, 12, 7] });
  const play = decidePlay(view);
  const bid = decideBid(view);
  const hostile = {
    ...view,
    hands: [view.hand, ["SA"], ["SK"], ["SQ"]],
    opponentHands: [["HA"], ["HK"], ["HQ"]],
    secret: { winner: 3 },
  };
  assert.deepEqual(decidePlay(hostile), play);
  assert.deepEqual(decideBid(hostile), bid);
});

test("a forced overtrump and a deliberately lost trick remain legal and are explained", () => {
  const overtrump = base({ seat: 3, hand: ["S2", "S9", "SA", "C8"],
    trick: [{ seat: 0, card: "H5" }, { seat: 1, card: "H7" }, { seat: 2, card: "S8" }] });
  const legal = legalCards(overtrump.hand, overtrump.trick);
  const play = decidePlay(overtrump);
  checkDecision(play, { kind: "play", hand: overtrump.hand, legal });
  assert.ok(["S9", "SA"].includes(play.value), `must overtrump S8 if possible, played ${play.value}`);
  assert.ok(play.reason.length > 0);
});

function playedTricks(rows) {
  // Complete tricks in play order, with the leader in the first column.
  return rows.map(row => {
    const [lead, ...cards] = row.split(" ");
    const plays = cards.map((card, n) => ({ card, seat: (Number(lead) + n) % 4 }));
    return { plays, winner: winningPlay(plays).seat };
  });
}

test("the opening lead can keep both aces back and change suits with the closest rival", () => {
  const deal = base({ round: 3, bids: [4, 3, 2, 5] });
  assert.ok(deal.hand.includes("SA") && deal.hand.includes("HA"));
  const third = decidePlay({ ...deal, totals: [7, 1, 7, 1] });
  const fourth = decidePlay({ ...deal, totals: [7, 1, 1, 7] });
  assert.ok(third.value.startsWith("D"));
  assert.match(third.reason, /Seat 3 made its call/);
  assert.ok(fourth.value.startsWith("C"));
});

test("lead low to a safe player, cash the ace when needed, and track which rival is close", () => {
  const tricks = playedTricks([
    "0 SJ S9 S6 SK", "3 SQ SA S7 S8", "0 H3 H4 H8 H10", "3 C9 C10 CK CA",
    "2 CQ C3 CJ C2", "2 HQ H9 S3 H7", "0 D3 D6 DK S10", "3 C5 C6 C7 S5",
    "2 DA C8 DQ D9", "2 S4 H5 S2 DJ", "2 D8 C4 D7 D10",
  ]);
  const view = base({ seat: 1, round: 3, tricks, hand: ["HA", "H2"], wins: [2, 1, 5, 3],
    bids: [2, 1, 5, 4], totals: [0, 6, 0, 6] });
  // Seat 0 cut hearts and seat 3 failed to beat the queen. Only seat 2
  // can have the king. Seat 3 is out of diamonds, so holds both other
  // hearts and wins the last trick if the ace strips the king first.
  const layouts = worlds(view, 90);
  assert.equal(layouts.length, 3);
  for (const { hands } of layouts) {
    assert.ok(hands[2].includes("HK"));
    assert.deepEqual(hands[3], ["HJ", "H6"]);
  }
  const gift = decidePlay(view);
  assert.equal(gift.value, "H2");
  assert.equal(gift.alternative, "HA");
  assert.match(gift.reason, /0\.1.*Seat 3 already made.*Seat 4 made its call in 0%.*100%/);
  const needed = decidePlay({ ...view, bids: [2, 2, 5, 4] });
  assert.equal(needed.value, "HA");
  assert.match(needed.reason, /guarantees the call/);

  // Now either opponent could complete a call. Only their scores change.
  const contested = { ...view, round: 4, bids: [2, 1, 6, 4] };
  assert.equal(decidePlay({ ...contested, totals: [0, 12, 12, 0] }).value, "HA");
  assert.equal(decidePlay({ ...contested, totals: [0, 12, 0, 12] }).value, "H2");
});

test("before the final round a guaranteed four beats risking a miss to break a six", () => {
  const tricks = playedTricks([
    "0 HQ HJ HA H2", "2 H6 H10 H9 S5", "1 C6 CQ C10 CA", "0 H3 S8 S9 H5",
    "2 D3 D7 D9 DJ", "1 S2 S10 S7 SQ", "0 S3 S6 SK H7", "2 SJ H8 S4 SA",
    "1 C5 C9 CJ C4", "3 C8 D8 CK C7", "1 C3 D4 C2 H4",
  ]);
  const view = base({ seat: 2, round: 3, tricks, hand: ["DA", "DQ"], wins: [2, 5, 3, 1],
    trick: [{ seat: 1, card: "D2" }], bids: [2, 6, 4, 1], totals: [0, 6, 6, 0] });
  const choice = decidePlay(view);
  assert.equal(choice.samples, 12);
  assert.equal(choice.value, "DA");
  assert.equal(choice.alternative, "DQ");
  assert.match(choice.reason, /guarantees the call/);
});

test("a long shot at first can be too expensive when lower places pay more", () => {
  const tricks = playedTricks([
    "0 D9 DQ DK D2", "2 H3 H9 HK HA", "1 D4 DA D6 D3", "2 HJ H2 HQ H4",
    "0 SJ SK SA S7", "2 D5 S9 DJ D8", "3 CQ CA C6 C7", "0 H5 H6 H10 S3",
    "3 C4 C10 C8 CJ", "2 D10 S10 H8 S8", "3 C5 C3 S4 CK",
  ]);
  const view = base({ seat: 1, round: 5, tricks, hand: ["H7", "S5"], wins: [2, 2, 4, 3],
    bids: [2, 2, 4, 4], totals: [13, 13, 10, 16],
    previousPoints: [[3, 3, 4, 3], [3, 4, 3, 3], [3, 1, 2, 4], [4, 5, 4, 3]] });
  const choice = decidePlay(view);
  assert.equal(choice.samples, 9);
  assert.equal(choice.value, "H7");
  assert.match(choice.reason, /payments averaged 10\.36 versus 13\.50.*10% to 0%/);
  assert.equal(decidePlay({ ...view, weights: [5, 5, 5] }).value, "S5");
  assert.equal(decidePlay({ ...view, weights: [0, 0, 0] }).value, "S5");
});

test("the same two-card endgame changes with the standings once the bot is safe", () => {
  const tricks = playedTricks([
    "2 S6 S7 S9 SJ", "1 H2 H5 H7 H10", "0 C8 SQ C10 C3", "1 H3 HJ H4 HA",
    "0 C5 SA C2 C4", "1 D3 D8 D10 D4", "3 D2 D5 D6 D9", "2 CJ CK C9 H6",
    "3 DQ D7 DK S8", "2 C7 CA C6 H8", "3 DA S3 DJ S10",
  ]);
  const wins = [0, 0, 0, 0];
  for (const trick of tricks) wins[trick.winner]++;
  assert.deepEqual(wins, [2, 3, 3, 3]);
  function chooseAgainst(rival) {
    const totals = [0, 1, 2, 3].map(i => i === rival || i === 3 ? 12 : 1);
    return decidePlay(base({ seat: 3, dealer: 1, round: 5, hand: ["S5", "S2"], tricks, wins,
      bids: [3, 3, 3, 3], trick: [{ seat: 2, card: "HK" }], totals,
      previousPoints: totals.map(total => total === 12 ? [4, 4, 1, 3] : [3, -1, 1, -2]) }));
  }
  const pressure = chooseAgainst(1);
  const protectLead = chooseAgainst(2);
  assert.equal(pressure.samples, 3, "all three feasible remaining layouts");
  assert.equal(pressure.value, "S5");
  assert.equal(protectLead.value, "S2");
  assert.match(protectLead.reason, /first-place/);
});

test("the bot protects an outright win against every reply even if it misses its own bid", () => {
  const tricks = playedTricks([
    "3 C2 C10 CA C7", "1 H2 H10 H3 H7", "2 H5 S3 H8 H4", "3 C4 C9 C8 S2",
    "2 H9 S5 SQ H6", "0 C3 S6 S7 C5", "2 S4 S9 SK SA", "1 D4 DA D10 D3",
    "2 D9 SJ D5 D8", "3 C6 D6 HJ S8", "2 S10 CJ D7 HQ",
  ]);
  const view = base({ round: 5, dealer: 2, hand: ["DJ", "DK"], tricks, wins: [1, 2, 6, 2],
    bids: [3, 3, 3, 3], trick: [{ seat: 2, card: "D2" }, { seat: 3, card: "CQ" }],
    totals: [12, 11, 2, 2], previousPoints: [[4, 3, 3, 2], [2, 3, 3, 3], [4, -4, 5, -3], [-4, 4, -4, 6]] });
  const choice = decidePlay(view);
  assert.equal(choice.value, "DK");
  assert.equal(choice.alternative, "DJ");
  assert.equal(choice.samples, 3);
  assert.match(choice.reason, /locks in first/);
  // Independently play out the three possible deals. The queen is the
  // only missing diamond and the fourth player must follow when able.
  const outcomes = { DK: new Set(), DJ: new Set() };
  for (const hidden of ["DQ", "HK", "HA"]) {
    const rival = ["DQ", "HK", "HA"].filter(card => card !== hidden);
    for (const card of view.hand) {
      const trick = [...view.trick, { seat: 0, card }];
      for (const reply of legalCards(rival, trick)) {
        const wins = view.wins.slice();
        const leader = winningPlay([...trick, { seat: 1, card: reply }]).seat;
        wins[leader]++;
        const last = [view.hand.find(c => c !== card), rival.find(c => c !== reply), hidden, "CK"];
        const plays = last.map((_, i) => ({ seat: (leader + i) % 4, card: last[(leader + i) % 4] }));
        wins[winningPlay(plays).seat]++;
        const scores = wins.map((n, i) => view.totals[i] + calcPoints(view.bids[i], n));
        outcomes[card].add(scores[0] > Math.max(...scores.slice(1)) ? "win" : "lose");
        if (card === "DK" && wins[0] < 3) outcomes.DK.add("missed bid");
      }
    }
  }
  assert.deepEqual(outcomes.DK, new Set(["win", "missed bid"]));
  assert.ok(outcomes.DJ.has("lose"));
});

test("with three cards left and four feasible layouts the bot can prove a win by saving the ten of spades", () => {
  const tricks = playedTricks([
    "1 C2 C4 C6 C8", "0 H4 H6 H8 S5", "3 C3 C5 C7 CJ", "2 D2 D3 D5 D6",
    "1 H2 H3 S9 H5", "3 D7 D8 D10 DJ", "2 CQ CK C9 S2", "1 D4 S3 D9 DQ",
    "2 HQ SJ HJ H7", "3 C10 SQ H9 SK",
  ]);
  const view = base({ seat: 1, round: 5, dealer: 0, hand: ["H10", "S6", "S10"], tricks,
    wins: [1, 2, 4, 3], bids: [3, 3, 3, 3], totals: [2, 12, 11, 2],
    previousPoints: [[4, -4, 5, -3], [4, 3, 3, 2], [2, 3, 3, 3], [-4, 4, -4, 6]],
    trick: [{ seat: 2, card: "S4" }, { seat: 3, card: "SA" }, { seat: 0, card: "HK" }] });
  const choice = decidePlay(view);
  assert.equal(choice.value, "S6");
  assert.equal(choice.samples, 4);
  assert.match(choice.reason, /locks in first/);
  assert.doesNotMatch(decidePlay({ ...view, rosterChanged: true }).reason, /locks in first/);
});

test("a high call retains the regular-game lead when comparing the double pool to a normal bid", () => {
  const view = base({ seat: 3, dealer: 1, round: 5, hand: deck.filter(card => card[0] === "S"),
    previousPoints: [[3, 3, 3, 2], [3, 3, 2, 3], [3, 3, 3, 3], [4, 4, 5, 5]],
    totals: [11, 11, 12, 18], bids: [null, null, 3, null] });
  const bid = decideBid(view);
  assert.equal(bid.value, 10);
  assert.match(bid.reason, /double pool/);
  assert.equal(decideBid({ ...view, dealer: 3, bids: [3, 2, 10, null] }).value, 11,
    "matching an earlier ten would leave that player in control");
});

test("simulated rivals may take either legal line with identical cards while the bot stays deterministic", () => {
  const samples = worlds(base(), 36);
  assert.deepEqual(samples, worlds(base(), 36));
  assert.ok(samples.every(world => world.styles[0] === 0 && world.styles.slice(1).every(Boolean)));
  const calls = new Set(Array.from({ length: 4096 }, (_, seed) => forecastBid(base().hand, seed)));
  assert.deepEqual(calls, new Set(Array.from({ length: 13 }, (_, i) => i + 1)));
  const view = base({ hand: ["H7", "SA"], bids: [3, 3, 3, 3] });
  const hands = [view.hand, ["H8", "HA"], ["H10", "S2"], ["H2", "H3"]];
  const winners = new Set();
  for (let seed = 1; seed <= 128; seed++) {
    const world = { hands, styles: [0, seed, 0, 0] };
    const play = rollout(view, world, publicState(view), 0, view.bids, null, "H7");
    winners.add(play.firstWinner);
  }
  assert.deepEqual(winners, new Set([1, 2]), "the rival can cash the ace or play low and lose to the ten");
});

test("bots avoid voluntary high calls with no side pool and can finish on the rollback policy", () => {
  const hand = deck.filter(card => card[0] === "S");
  assert.ok(decideBid(base({ hand, weights: [0, 0, 0] })).value < 8);
  const view = base({ fastPolicy: true, hand, bids: [null, 1, 1, 1] });
  const bid = decideBid(view);
  assert.equal(bid.samples, 0);
  assert.ok(bid.value + 3 >= view.minimumBid);
  const play = decidePlay({ ...view, bids: [bid.value, 1, 1, 1] });
  assert.equal(play.samples, 0);
  assert.ok(hand.includes(play.value));
});

test("tracking a complete deal never excludes the actual holder of an unseen card", () => {
  // A coprime step gives four mixed, reproducible hands without sharing
  // the shuffle with the code that decides the next move.
  const hands = [0, 1, 2, 3].map(i =>
    ranks.map((_, n) => deck[((13 * i + n) * 17 + 5) % deck.length]));
  const view = base({ bids: [3, 2, 4, 3] });
  for (let turn = 0; turn < 52; turn++) {
    view.hand = hands[view.seat].slice();
    const owners = possibleOwners(view);
    for (const [i, hand] of hands.entries()) if (i !== view.seat) {
      for (const card of hand) assert.ok(owners[card] & (1 << i), card + " must still be possible for seat " + i);
    }
    const legal = legalCards(view.hand, view.trick);
    const { value, samples } = decidePlay(view);
    assert.ok(legal.includes(value));
    if (legal.length > 1) assert.ok(samples > 0 && samples <= (view.hand.length <= 2 ? 90 : 44));
    const hand = hands[view.seat];
    hand.splice(hand.indexOf(value), 1);
    view.trick.push({ seat: view.seat, card: value });
    view.seat = (view.seat + 1) % 4;
    if (view.trick.length === 4) {
      view.seat = winningPlay(view.trick).seat;
      view.wins[view.seat]++;
      view.tricks.push({ plays: view.trick, winner: view.seat });
      view.trick = [];
    }
  }
  assert.equal(view.tricks.length, 13);
});
