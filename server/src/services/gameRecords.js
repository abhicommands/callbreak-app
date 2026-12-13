import { assert } from "../utils/errors.js";
import { balanceFromUnits, pendingSettlementTie } from "../utils/gameLogic.js";
import { legalCards, nextSeat, winningPlay } from "./callbreakCards.js";
import { DEFAULT_CURRENCY } from "./tableSettings.js";

export function highBidTransfers({ bidderId, stake, outcome, opponentIds, shares }) {
  return opponentIds.map((opponent, index) => {
    const units = shares?.[index] ?? Math.round(stake * 1_000_000);
    return outcome === "WIN" ? [opponent, bidderId, units] : [bidderId, opponent, units];
  });
}

function sideType(bid) {
  return bid >= 10 ? "ten-bid" : "eight-bid";
}

// Reserve the number before a high call is decided. The regular game retains its
// own number even though its payout is posted after the side game's payout.
export function beginSide(game, round, bidderId, bids, at, players = game.players) {
  const index = game.sideGames.length + 1;
  const bid = bids[bidderId];
  const record = {
    gameId: `${game.gameId}-${index}`,
    displayNumber: game.displayNumber + index,
    gameType: sideType(bid),
    players: players.map(player => ({ ...player })),
    round,
    bids: { ...bids },
    bidderId,
    bid,
    outcome: null,
    createdAt: at,
    payouts: Object.fromEntries(players.map(({ id }) => [id, 0])),
  };
  game.sideGames.push(record);
  return record;
}

export function scoreSide(record, event, at, practice) {
  const bid = event.bid ?? record.bids[event.bidderId];
  Object.assign(record, {
    bid, gameType: sideType(bid), bidderId: event.bidderId, outcome: event.outcome,
    stake: event.stake, multiplier: event.bid >= 10 ? 2 : 1, resolvedAt: at,
  });
  if (practice) return;
  const units = { ...record.payouts };
  for (const [from, to, amount] of highBidTransfers(event)) {
    units[from] -= amount;
    units[to] += amount;
  }
  record.payouts = Object.fromEntries(Object.entries(units).map(([id, amount]) => [id, balanceFromUnits(amount)]));
}

export function finishSide(record, at) {
  if (!record.outcome) record.canceled = true;
  record.completedAt = at;
}

// Old ledgers stored high calls only as round events. Never debit the series
// again during migration, and never derive cards from scores.
export function upgradeHistory(game, displayNumber = 1) {
  game.displayNumber ??= displayNumber;
  if (!game.sideGames) {
    game.sideGames = [];
    const players = [...game.players, ...game.inactivePlayers];
    const events = Object.values(game.roundEvents).flat().sort((a, b) => a.at - b.at);
    const bids = {};
    let active;
    for (const event of events) {
      const { round, at, type, bidderOrder } = event;
      if (event.bids) bids[round] = event.bids;
      if (type === "HIGH_BID_TRIGGERED" || (type === "HIGH_BID_RESOLVED" && !active)) {
        const bidderId = event.bidderId ?? bidderOrder.reduce((best, id) =>
          bids[round][id] > bids[round][best] ? id : best);
        const roster = [bidderOrder.at(-1), ...bidderOrder.slice(0, -1)].map(id => players.find(p => p.id === id));
        active = beginSide(game, round, bidderId, bids[round], at, roster);
      }
      if (active && type === "HIGH_BID_RESOLVED") {
        scoreSide(active, event, at, game.practice);
        // Online transfers could post before the thirteenth trick. Old round
        // events only establish the financial result, not the end of play.
        if (game.mode !== "online") finishSide(active, at);
        active = undefined;
      }
      if (active && type === "HIGH_BID_CANCELED") {
        finishSide(active, at);
        active = undefined;
      }
    }
    if (active && game.closedAt) finishSide(active, game.closedAt);
    if (game.highBid || game.onlineSide) {
      const side = game.sideGames.at(-1);
      if (side) (game.highBid ?? game.onlineSide).displayNumber = side.displayNumber;
    }
  }
  return game.displayNumber + game.sideGames.length + 1;
}

function regularStatus(game) {
  if (game.settlementApplied) return game.practice ? "Practice" : "Posted";
  if (game.settlementSkipped) return "Payout skipped";
  if (game.closedAt) return "Ended";
  return pendingSettlementTie(game).length ? "Awaiting tie decision" : "In progress";
}

function entry(game, record, status, settled) {
  return {
    gameId: record.gameId, gameIndex: game.gameIndex, displayNumber: record.displayNumber,
    currency: game.currency ?? DEFAULT_CURRENCY,
    mode: game.mode ?? "manual", gameType: record.gameType ?? "regular",
    practice: Boolean(game.practice), createdAt: record.createdAt, status, settlementApplied: settled,
  };
}

function sideEntry(game, record) {
  const status = record.outcome ? (game.practice ? "Practice" : "Posted") : record.canceled ? "Canceled" : "In progress";
  return entry(game, record, status, Boolean(record.outcome && !game.practice));
}

export function historyEntries(game) {
  upgradeHistory(game, game.gameIndex);
  return [
    entry(game, game, regularStatus(game), Boolean(game.settlementApplied && !game.practice)),
    ...game.sideGames.map(record => sideEntry(game, record)),
  ];
}

export function sideHistory(game, gameId) {
  const record = game.sideGames.find(side => side.gameId === gameId);
  assert(record, 404, "Side game not found.");
  const { log, ...details } = record;
  return {
    ...details, ...sideEntry(game, record), name: game.name, logs: log ? [log] : [],
    settlementConfig: { ...game.settlementConfig, stake: record.stake ?? game.settlementConfig.stake },
  };
}

// Recheck the entire deal on backup replay. The seat keeps the bidder's
// accounting identity. Each play also records who was holding it at that time.
export function dealLog(round, players, tricks, firstSeat, actuals) {
  const valid = condition => assert(condition, 400, "Invalid completed trick log.");
  valid(Array.isArray(tricks) && tricks.length === 13);
  const seen = new Set();
  const identities = new Map(players.map(({ id, name }, seat) => [id, { name, seat }]));
  const hands = players.map(() => []);
  const wins = players.map(() => 0);
  let lead = firstSeat;
  const checked = tricks.map(trick => {
    valid(Array.isArray(trick?.plays) && trick.plays.length === 4);
    const plays = trick.plays.map(play => {
      valid(play && play.seat === lead && typeof play.card === "string" && /^[SHCD](10|[2-9JQKA])$/.test(play.card));
      const { seat, card, id, name } = play;
      valid(!seen.has(card) && typeof id === "string" && /^[1-9][0-9]{0,8}$/.test(id) &&
        typeof name === "string" && name.trim() && name.length <= 80);
      const identity = identities.get(id);
      valid(!identity || (identity.name === name && identity.seat === seat));
      identities.set(id, { name, seat });
      seen.add(card);
      hands[seat].push(card);
      lead = nextSeat(lead);
      return { seat, card, id, name };
    });
    const winner = winningPlay(plays).seat;
    valid(winner === trick.winner);
    wins[winner]++;
    lead = winner;
    return { plays, winner };
  });
  for (const { plays } of checked) {
    plays.forEach(({ seat, card }, i) => {
      valid(legalCards(hands[seat], plays.slice(0, i)).includes(card));
      hands[seat].shift();
    });
  }
  if (actuals) valid(players.every(({ id }, i) => actuals[id] === wins[i]));
  return { round, players: players.map(player => ({ ...player })), tricks: checked, wins };
}

// Decision notes belong only to a finished deal. On import, verify that
// each entry matches a real bot, bid or play and copy only public fields.
export function botLog(log, bids, decisions) {
  if (decisions === undefined) return log;
  const valid = condition => assert(condition, 400, "Invalid bot decision log.");
  valid(Array.isArray(decisions) && decisions.length > 0 && decisions.length <= 3 * 14);
  const seen = new Set();
  const isCard = value => typeof value === "string" && /^[SHCD](10|[2-9JQKA])$/.test(value);
  const botDecisions = decisions.map(entry => {
    valid(entry && Number.isInteger(entry.seat) && Number.isInteger(entry.trick));
    const { seat, trick, value, samples, reason, alternative } = entry;
    const player = log.players[seat];
    const key = seat * 14 + trick;
    valid(player?.bot && trick >= 0 && trick <= log.tricks.length && !seen.has(key));
    seen.add(key);
    const play = trick && log.tricks[trick - 1].plays.find(p => p.seat === seat);
    valid(trick ? play?.id === player.id && play.card === value : value === bids[player.id]);
    valid(Number.isInteger(samples) && samples >= 0 && samples <= 128);
    valid(typeof reason === "string" && reason.length > 0 && reason.length <= 220);
    valid(alternative === undefined || (alternative !== value && (trick ? isCard(alternative) :
      Number.isInteger(alternative) && alternative >= 1 && alternative <= 13)));
    return { seat, trick, value, samples, reason, ...(alternative !== undefined && { alternative }) };
  });
  return { ...log, botDecisions };
}
