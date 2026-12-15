import { dealLog } from "../gameRecords.js";
import { highestBidder } from "../gameService.js";
import { calcPoints, validAmount } from "../../utils/gameLogic.js";
import { DEFAULT_MINIMUM_BID, validCurrency, validMinimumBid } from "../tableSettings.js";
import { seats } from "../botInference.js";

function check(ok, message) {
  if (!ok) throw new Error(message || "The game log is incomplete or inconsistent. Export it again from Game Log.");
}

const integer = (n, max) => Number.isInteger(n) && n > 0 && n <= max;

function readRound(row, input, ledger) {
  const { round, tricks, players } = row;
  const side = input.gameType !== "regular";
  const scoreOnly = Boolean(ledger && row.scoreOnly);
  const autoAward = row.autoAward === true;
  check(integer(round, 5) && Array.isArray(players) && players.length === 4 && Array.isArray(tricks));
  const roster = players.map(({ id, name, bid, wins, points, bot, seat }, i) => {
    check(typeof id === "string" && /^[1-9]\d{0,8}$/.test(id) && seat === i &&
      typeof name === "string" && name.trim() && name.length <= 80 && integer(bid, 13));
    if (!side) check(Number.isFinite(points) && Math.abs(points) <= 13.1);
    if (wins != null) check(Number.isInteger(wins) && wins >= 0 && wins <= 13);
    return { id, seat, name, bid, wins: wins ?? null, points, bot: Boolean(bot) };
  });
  const ids = roster.map(p => p.id);
  check(new Set(ids).size === 4);
  const bids = roster.map(p => p.bid);
  const caller = ids.indexOf(input.callerId);
  if (side) {
    check(caller >= 0 && input.target === bids[caller] && input.target >= 8);
    check((input.target >= 10) === (input.gameType === "ten-bid"));
  }
  const order = row.bidderOrder?.map(id => ids.indexOf(id));
  if (order) {
    check(order.length === 4 && order.every(i => i >= 0) && new Set(order).size === 4);
    if (!scoreOnly) {
      check(order.every((seat, i) => seat === (order[0] + i) % 4));
      if (row.dealerId != null) check(ids[order[3]] === row.dealerId);
    }
  }
  const result = { round, players: roster, autoAward, scoreOnly, order, tricks: [], notes: new Map(),
    side: side ? { bidder: caller, bid: input.target } : undefined };
  if (Array.isArray(row.botDecisions)) {
    for (const entry of row.botDecisions.slice(0, 56)) {
      if (!entry || !Number.isInteger(entry.seat) || !Number.isInteger(entry.trick)) continue;
      const player = roster[entry.seat];
      const play = tricks[entry.trick - 1]?.plays?.find(p => p.seat === entry.seat);
      if (player?.bot && typeof entry.reason === "string" && entry.reason.length <= 220 &&
        (entry.trick === 0 ? entry.value === player.bid : play?.id === player.id && play.card === entry.value)) {
        result.notes.set(entry.seat + "/" + entry.trick, entry.reason);
      }
    }
  }
  if (scoreOnly || autoAward) {
    check(!tricks.length);
    if (!scoreOnly) {
      check(!side && round < 5 && bids.reduce((a, b) => a + b, 0) === 9 &&
        roster.every(p => p.wins === null && p.points === p.bid + .1));
    }
    return result;
  }

  check(tricks.length === 13, "A played deal must include all 13 tricks.");
  const first = tricks[0]?.plays?.[0]?.seat;
  // Old side-game files don't identify the first bidder. The first card
  // identifies the high caller only. Never infer the bid order from it.
  if (!side && !order) result.order = seats.map(i => (first + i) % 4);
  if (side && order) check(highestBidder(order, i => bids[i]) === caller);
  const recorded = tricks.map(({ plays, winnerSeat, number, winnerId }, index) => {
    check(number === index + 1 && Array.isArray(plays) && plays.length === 4);
    check(plays.find(p => p.seat === winnerSeat)?.id === winnerId);
    return { plays, winner: winnerSeat };
  });
  const checked = dealLog(round, roster, recorded, side ? caller : result.order[0]);
  check(roster.every((p, i) => checked.wins[i] === p.wins && (side || calcPoints(p.bid, p.wins) === p.points)),
    "Recorded wins or points disagree with the cards played.");
  if (side) check(input.outcome === (roster[caller].wins >= input.target ? "WIN" : "LOSS"));
  result.tricks = checked.tricks;
  return result;
}

export function readLog(input, settings) {
  if (input?.format === "callbreak-ledger") {
    throw new Error("That file is a ledger backup. Use the Ledger tab with its link, or choose a Game Log JSON file.");
  }
  check(input?.format === "callbreak-game-log" && input.version === 1 && input.trump === "spades" &&
    ["regular", "eight-bid", "ten-bid"].includes(input.gameType), "Choose a Callbreak Game Log JSON file.");
  const { gameNumber, gameType, rounds, interruptedRound } = input;
  const side = gameType !== "regular";
  check(integer(gameNumber, Number.MAX_SAFE_INTEGER) && Array.isArray(rounds) &&
    (settings.ledger || rounds.length) && rounds.length <= (side ? 1 : 5));
  if (side) check(integer(interruptedRound, 5));
  const weights = settings.weights ?? [5, 10, 15];
  const stake = settings.stake ?? 1;
  check(Array.isArray(weights) && weights.length === 3 && weights.every(n => validAmount(n)) && validAmount(stake, .001),
    "Enter three valid payout amounts.");
  const results = rounds.map(row => readRound(row, input, settings.ledger));
  check(results.every((row, i) => !i || row.round > results[i - 1].round));
  return {
    gameNumber, gameType, interruptedRound: side ? interruptedRound : undefined,
    status: typeof input.status === "string" ? input.status.slice(0, 70) : "",
    mode: settings.mode ?? "online", practice: input.practice === true, rounds: results,
    outcome: side && ["WIN", "LOSS"].includes(input.outcome) ? input.outcome : undefined,
    weights, stake, currency: validCurrency(settings.currency) ? settings.currency : null,
    minimumBid: validMinimumBid(settings.minimumBid) ? settings.minimumBid : DEFAULT_MINIMUM_BID,
  };
}
