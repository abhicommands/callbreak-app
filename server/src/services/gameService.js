import { beginSide, botLog, dealLog, finishSide, highBidTransfers, historyEntries, scoreSide, sideHistory, upgradeHistory } from "./gameRecords.js";
import { assert } from "../utils/errors.js";
import {
  allRoundsResolved,
  applyAutoAward,
  balanceFromUnits,
  computeFinalSettlement,
  initDealerRotation,
  pendingSettlementTie,
  perfectCounts,
  pointTotals,
  pushRoundEvent,
  scorePlayedRound,
  transfer,
  validAmount,
} from "../utils/gameLogic.js";
import { DEFAULT_CURRENCY, DEFAULT_MINIMUM_BID, onlineMinimum, tableSettings, validCurrency, validMinimumBid } from "./tableSettings.js";

export { historyEntries, upgradeHistory };

export function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export const HIGH_BID_MINIMUM = 8;
export const highBidSeatIndices = (bids) => bids.flatMap((bid, index) => bid >= HIGH_BID_MINIMUM ? [index] : []);

/**
 * @template {string | number} Seat
 * @param {Seat[]} order
 * @param {(seat: Seat) => number | null} bidAt
 * @returns {Seat | undefined}
 */
export function highestBidder(order, bidAt) {
  let bidder;
  let highest = HIGH_BID_MINIMUM - 1;
  for (const seat of order) {
    const bid = bidAt(seat) ?? 0;
    if (bid <= highest) continue;
    bidder = seat;
    highest = bid;
  }
  return bidder;
}

export function sideGamePayout({ weights, stake }, bid) {
  const pool = weights.reduce((total, weight) => total + Math.round(weight * 1000), 0) *
    Math.round(stake * 1000) * (bid >= 10 ? 2 : 1);
  return { total: balanceFromUnits(pool), shares: [0, 1, 2].map((index) =>
    Math.floor(pool / 3) + Number(index < pool % 3)) };
}

export function highBidResult(bid, won, remaining) {
  if (won >= bid) return true;
  if (won + remaining < bid) return false;
  return null;
}

// The first bidder on the last regular deal becomes the next game's
// dealer. This advances the opener one seat even after a series of high calls.
export function nextDealerIdFor(game) {
  return game.roundInfo[game.rounds].bidderOrder[0];
}

function requireName(value) {
  assert(typeof value === "string" && value.trim().length > 0 && value.trim().length <= 80,
    400, "Names must be between 1 and 80 characters.");
  return value.trim();
}

function uniqueNames(players) {
  assert(new Set(players.map(player => player.name)).size === players.length, 400, "Each registered player needs a different name.");
}

function newGame(seriesId, gameIndex, source, dealerId, at) {
  const game = {
    seriesId,
    ...(source.rulesVersion === 2 && { rulesVersion: 2, minimumBid: source.minimumBid, pace: source.pace }),
    gameIndex,
    gameId: String(gameIndex),
    displayNumber: source.displayNumber ? source.displayNumber + source.sideGames.length + 1 : 1,
    sideGames: [],
    // A game keeps its original payout mode across deployments and restores.
    practice: Boolean(source.practice),
    ...(source.tableOptions && { tableOptions: source.tableOptions }),
    name: source.name,
    currency: source.currency ?? DEFAULT_CURRENCY,
    rounds: 5,
    createdAt: at,
    players: source.players.map((player) => ({ ...player })),
    inactivePlayers: source.inactivePlayers.map((player) => ({ ...player })),
    settlementConfig: { ...source.settlementConfig },
    settings: { ...source.settings },
    balanceUnits: { ...source.balanceUnits },
    ...(source.botTransferUnits && { botTransferUnits: { ...source.botTransferUnits } }),
    roundInfo: {},
    roundData: {},
    roundHistory: {},
    roundEvents: {},
    highBid: null,
    settlementApplied: false,
    ...(source.mode === "online" ? { mode: source.mode, minimumBid: source.minimumBid } : {}),
  };
  initDealerRotation(game, dealerId);
  return game;
}

export function createGame(seriesId, input, at, restoring = false) {
  const { name, players, weights, stake = 1, currency = DEFAULT_CURRENCY, startDealerIndex = 0, autoAwardEnabled = true, mode,
    minimumBid = DEFAULT_MINIMUM_BID } = input;
  assert(Array.isArray(players) && players.length === 4, 400, "Provide exactly 4 players.");
  assert(Array.isArray(weights) && weights.length === 3 && weights.every((weight) => validAmount(weight)),
    400, "Provide 3 non-negative weights, each up to 10000 with up to 3 decimal places.");
  assert(validAmount(stake, 0.001), 400, "Stake must be positive, up to 10000 with up to 3 decimal places.");
  assert(Number.isInteger(startDealerIndex) && startDealerIndex >= 0 && startDealerIndex < 4, 400, "Invalid first dealer.");
  assert(typeof autoAwardEnabled === "boolean", 400, "Invalid auto-award setting.");
  assert(mode === undefined || mode === "online", 400, "Invalid ledger mode.");
  assert(validMinimumBid(minimumBid), 400, "Invalid minimum bid.");
  assert(validCurrency(currency), 400, "Choose a supported ledger currency.");

  let pace;
  let tableOptions;
  if (input.pace !== undefined) {
    assert(isRecord(input.pace), 400, "Invalid game pace.");
    const { bidSeconds, playSeconds, showBacks, cardCounter, botDelayMs } = tableSettings(input.pace);
    tableOptions = { showBacks, cardCounter, botDelayMs };
    pace = { bidSeconds, playSeconds };
  }
  const roster = players.map((player, index) => ({ id: String(index + 1), name: requireName(player) }));
  if (!restoring) uniqueNames(roster);
  if (input.botIds !== undefined) {
    assert(mode === "online" && Array.isArray(input.botIds) && input.botIds.length <= 3 &&
      input.botIds.every(id => roster.some(player => player.id === id)), 400, "Invalid bot seats.");
    for (const player of roster) if (input.botIds.includes(player.id)) player.bot = true;
  }
  assert(input.practice === undefined || (mode === "online" && typeof input.practice === "boolean"), 400, "Invalid practice setting.");
  return newGame(seriesId, 1, {
    practice: input.practice ?? (restoring && roster.some(player => player.bot)),
    tableOptions,
    name: requireName(name),
    currency,
    players: roster,
    inactivePlayers: [],
    settlementConfig: { weights, stake },
    settings: { autoAwardEnabled },
    balanceUnits: Object.fromEntries(roster.map(({ id }) => [id, 0])),
    mode,
    rulesVersion: input.rulesVersion,
    pace,
    minimumBid,
  }, roster[startDealerIndex].id, at);
}

function onlineRoster(game, players, restoring = false) {
  assert(Array.isArray(players) && players.length === 4 && players.every((player) =>
    isRecord(player) && typeof player.id === "string" && /^[1-9][0-9]{0,8}$/.test(player.id)),
  400, "Provide four online players.");
  const known = new Map([...game.players, ...game.inactivePlayers].map((player) => [player.id, player]));
  const balanceUnits = { ...game.balanceUnits };
  const roster = players.map(({ id, name, bot }) => {
    const cleanName = requireName(name);
    assert(!known.has(id) || known.get(id).name === cleanName, 400, "A saved player cannot be renamed.");
    assert(bot === undefined || typeof bot === "boolean", 400, "Invalid bot setting.");
    assert(!bot || !known.has(id) || known.get(id).bot, 400, "A human player cannot become a bot.");
    if (!restoring && !known.has(id)) {
      assert(![...known.values()].some(player => player.name === cleanName), 400, "Each registered player needs a different name.");
    }
    const player = { id, name: cleanName, ...((bot || known.get(id)?.bot) && { bot: true }) };
    known.set(id, player);
    balanceUnits[id] ??= 0;
    return player;
  });
  const ids = new Set(roster.map(({ id }) => id));
  assert(ids.size === 4, 400, "Each seat needs a different player ID.");
  return { players: roster, inactivePlayers: [...known.values()].filter(({ id }) => !ids.has(id)), balanceUnits };
}

function prepareOnlineRound(game, round, players, bids, dealerId, restoring) {
  const completed = Object.values(game.roundData).filter(({ status }) => status === "PLAYED" || status === "AUTO_AWARDED").length;
  assert(game.mode === "online" && round === completed + 1,
    409, "Save online rounds in order.");
  validateRound(game, round);
  const roster = onlineRoster(game, players, restoring);
  const dealerSeat = game.players.findIndex(({ id }) => id === game.roundInfo[round].dealerId);
  assert(dealerSeat !== -1, 409, "No dealer for this round.");
  Object.assign(game, roster);
  const dealer = dealerId ?? roster.players[dealerSeat].id;
  assert(roster.players.some(player => player.id === dealer), 400, "Choose a seated dealer.");
  initDealerRotation(game, dealer, round);

  roundValues(game, bids, 1, "bids");
  const minimum = onlineMinimum(game.minimumBid, round, restoring);
  assert(Object.values(bids).reduce((sum, value) => sum + value, 0) >= minimum,
    400, `Bids must total at least ${minimum}.`);
}

export function awardsNine(round, total, minimum) {
  return round >= 1 && round < 5 && total === 9 && total >= minimum;
}

function trackRosterChange(game, round) {
  const first = game.roundData[1]?.bids;
  if (round > 1 && first && game.players.some(player => !Object.hasOwn(first, player.id))) game.rosterChanged = true;
}

// Separate audit event so backups of older nine-bid deals still replay as played.
function awardOnlineRound(game, { round, players, bids, dealerId, botDecisions }, at, restoring) {
  assert(!game.roundData[round], 409, "Bids are already locked.");
  prepareOnlineRound(game, round, players, bids, dealerId, restoring);
  const total = Object.values(bids).reduce((sum, value) => sum + value, 0);
  assert(awardsNine(round, total, game.minimumBid ?? DEFAULT_MINIMUM_BID), 400, "This deal must be played.");
  trackRosterChange(game, round);
  applyAutoAward(game, round, bids, at);
  // Keep every completed round in the game log, including human-only
  // awards. No one played a trick, so there are no hands or wins to save.
  const log = { round, players: game.players, tricks: [], wins: [], autoAward: true };
  (game.logs ??= []).push(botLog(log, bids, botDecisions));
}

function recordOnlineBids(game, { round, players, bids, dealerId }, at, restoring) {
  assert(!game.roundData[round], 409, "Bids are already locked.");
  prepareOnlineRound(game, round, players, bids, dealerId, restoring);
  saveRegularBids(game, round, bids, at);
}

function recordOnlineHighBid(game, { round, bidderId, won, remaining }, at) {
  const data = game.roundData[round];
  const bid = data?.bids[bidderId];
  assert(game.mode === "online" && data?.status === "BIDS_SET" && bid >= HIGH_BID_MINIMUM,
    409, "No active online high bid for this player.");
  assert(Number.isInteger(won) && Number.isInteger(remaining) && won >= 0 && remaining >= 0 && won + remaining <= 13,
    400, "Invalid trick count.");
  const result = highBidResult(bid, won, remaining);
  assert(result !== null && !game.roundEvents[round].some((event) =>
    event.type === "HIGH_BID_RESOLVED" && event.bidderId === bidderId), 409, "High bid is undecided or already scored.");
  applyHighBidOutcome(game, { round, bidderId, bidderWon: result }, at);
}

function startOnlineSide(game, { round, players, bids, bidderId, dealerId }, at, restoring) {
  assert(!game.onlineSide && !game.roundData[round], 409, "Finish the active deal first.");
  prepareOnlineRound(game, round, players, bids, dealerId, restoring);
  const order = game.roundInfo[round].bidderOrder;
  const firstHighest = highestBidder(order, (id) => bids[id]);
  assert(firstHighest && firstHighest === bidderId, 400, "Choose the first highest bidder for the side game.");
  const side = beginSide(game, round, bidderId, bids, at);
  // The regular deal can restart with a different roster. Keep the order
  // in which these bids were made, even though the high caller leads.
  side.dealerId = game.roundInfo[round].dealerId;
  side.bidderOrder = [...order];
  game.onlineSide = { round, bidderId, bid: bids[bidderId], outcome: null, displayNumber: side.displayNumber };
  pushRoundEvent(game, round, { type: "HIGH_BID_TRIGGERED", bids, bidderIds: [bidderId], dealerId: bidderId }, at);
}

function scoreOnlineSide(game, { round, won, remaining }, at) {
  const side = game.onlineSide;
  assert(side?.round === round && side.outcome === null, 409, "No undecided side game.");
  assert(Number.isInteger(won) && Number.isInteger(remaining) && won >= 0 && remaining >= 0 && won + remaining <= 13,
    400, "Invalid trick count.");
  const bidderWon = highBidResult(side.bid, won, remaining);
  assert(bidderWon !== null, 409, "The side game is undecided.");
  applyHighBidOutcome(game, { round, bidderId: side.bidderId, bidderWon, bid: side.bid }, at);
  side.outcome = bidderWon ? "WIN" : "LOSS";
}

function closeOnlineSide(game, { round, canceled, tricks, botDecisions }, at) {
  const side = game.onlineSide;
  assert(side?.round === round && (canceled === true || side.outcome !== null), 409, "Finish the side game first.");
  if (canceled === true && !side.outcome) pushRoundEvent(game, round, { type: "HIGH_BID_CANCELED", dealerId: side.bidderId }, at);
  const record = game.sideGames.at(-1);
  if (tricks !== undefined) {
    const caller = record.players.findIndex(player => player.id === side.bidderId);
    const log = dealLog(1, record.players, tricks, caller);
    assert((log.wins[caller] >= side.bid ? "WIN" : "LOSS") === side.outcome, 400, "Trick log disagrees with the caller result.");
    record.log = botLog(log, record.bids, botDecisions);
  }
  finishSide(record, at);
  delete game.onlineSide;
}

function recordOnlineRound(game, { round, players, bids, actuals, dealerId, tricks, botDecisions }, at, restoring) {
  const locked = game.roundData[round];
  // Only the four identities credited for regular deals affect eligibility.
  // A separate high call may have used a different bench player.
  prepareOnlineRound(game, round, players, bids, dealerId, restoring);
  trackRosterChange(game, round);
  if (locked) {
    assert(locked.status === "BIDS_SET" && game.players.every(({ id }) => locked.bids[id] === bids[id]),
      409, "These bids do not match the locked deal.");
    for (const id of game.players.map(({ id }) => id).filter((id) => bids[id] >= HIGH_BID_MINIMUM)) {
      assert(game.roundEvents[round].some((event) => event.type === "HIGH_BID_RESOLVED" && event.bidderId === id &&
        (event.outcome === "WIN") === (actuals?.[id] >= bids[id])), 409, "Finish scoring the high bids first.");
    }
  } else {
    // Earlier backups saved only completed deals.
    game.roundData[round] = { bids, actuals: {}, points: {}, status: "BIDS_SET" };
  }
  if (tricks !== undefined) {
    const leader = game.players.findIndex(player => player.id === game.roundInfo[round].bidderOrder[0]);
    (game.logs ??= []).push(botLog(dealLog(round, game.players, tricks, leader, actuals), bids, botDecisions));
  }
  saveActuals(game, round, actuals, at);
  if (round === game.rounds) {
    if (game.rosterChanged) {
      game.settlementSkipped = true;
      game.resolvedAt = at;
    } else if (!locked || !pendingSettlementTie(game).length) {
      settle(game, at, locked ? {} : null);
    }
  }
}

function validateRound(game, round) {
  assert(Number.isInteger(round) && round >= 1 && round <= game.rounds, 400, "Invalid round.");
}

function roundValues(game, values, min, label) {
  assert(isRecord(values) && Object.keys(values).length === game.players.length &&
    game.players.every(({ id }) => Object.hasOwn(values, id)), 400, `Provide ${label} for all four players.`);
  assert(Object.values(values).every((value) => Number.isInteger(value) && value >= min && value <= 13),
    400, `Each value must be an integer between ${min} and 13.`);
}

function setBids(game, { round, bids }, at) {
  validateRound(game, round);
  roundValues(game, bids, 1, "bids");
  assert(!game.highBid, 409, "Resolve or cancel the pending side game before saving bids.");
  const bidderIds = game.players.filter(({ id }) => bids[id] >= HIGH_BID_MINIMUM).map(({ id }) => id);

  // A saved 8+ call replaces the regular entry and opens a side game.
  if (game.rulesVersion === 2 && !game.settings.autoAwardEnabled) {
    assert(Object.values(bids).reduce((sum, bid) => sum + bid, 0) >= game.minimumBid,
      400, `Bids must total at least ${game.minimumBid}. Bid again with the same cards.`);
  }
  if (bidderIds.length) {
    delete game.roundData[round];
    delete game.roundHistory[round];
    const caller = highestBidder(game.roundInfo[round].bidderOrder, (id) => bids[id]);
    game.highBid = game.rulesVersion === 2
      ? { active: true, round, bidderIds: [caller], bid: bids[caller] }
      : { active: true, round, bidderIds };
    game.highBid.displayNumber = beginSide(game, round, caller, bids, at).displayNumber;
    pushRoundEvent(game, round, { type: "HIGH_BID_TRIGGERED", bids, bidderIds }, at);
  } else if (game.settings.autoAwardEnabled && round < game.rounds &&
    Object.values(bids).reduce((sum, value) => sum + value, 0) < 10) {
    applyAutoAward(game, round, bids, at);
  } else {
    saveRegularBids(game, round, bids, at);
  }
}

function saveRegularBids(game, round, bids, at) {
  game.roundData[round] = { bids, actuals: {}, points: {}, status: "BIDS_SET" };
  delete game.roundHistory[round];
  pushRoundEvent(game, round, { type: "BIDS_SET", bids }, at);
}

function setActuals(game, { round, actuals }, at) {
  validateRound(game, round);
  const data = game.roundData[round];
  assert(game.highBid?.round !== round && (data?.status === "BIDS_SET" || data?.status === "PLAYED") &&
    game.players.every(({ id }) => Number.isInteger(data.bids[id]) && data.bids[id] >= 1 && data.bids[id] < HIGH_BID_MINIMUM),
  409, "Save four regular bids before saving actuals.");
  saveActuals(game, round, actuals, at);
}

function saveActuals(game, round, actuals, at) {
  const data = game.roundData[round];
  roundValues(game, actuals, 0, "actuals");
  assert(Object.values(actuals).reduce((sum, value) => sum + value, 0) === 13, 400, "Actuals must sum to 13.");
  if (data.status === "PLAYED" && game.players.every(({ id }) => data.actuals[id] === actuals[id])) return;
  data.actuals = actuals;
  scorePlayedRound(game, round, at);
}

function closeHighBid(game, payload, at, canceled) {
  const { round, bidderId } = payload;
  validateRound(game, round);
  assert(game.highBid?.round === round, 409, "No pending side game in this round.");
  if (canceled) {
    pushRoundEvent(game, round, { type: "HIGH_BID_CANCELED" }, at);
  } else {
    assert(game.highBid.bidderIds.includes(bidderId), 400, "Select a player who bid 8 or more.");
    applyHighBidOutcome(game, { ...payload, bid: game.highBid.bid }, at);
  }
  finishSide(game.sideGames.at(-1), at);
  game.highBid = null;
}

function applyHighBidOutcome(game, { round, bidderId, bidderWon, stake = game.settlementConfig.stake, bid }, at) {
  assert(typeof bidderWon === "boolean", 400, "Choose whether the bidder won.");
  assert(validAmount(stake, 0.001), 400, "Stake must be positive, up to 10000 with up to 3 decimal places.");
  const payout = bid === undefined ? null : sideGamePayout(game.settlementConfig, bid);
  const event = { type: "HIGH_BID_RESOLVED", bidderId, stake: payout ? game.settlementConfig.stake : stake, outcome: bidderWon ? "WIN" : "LOSS",
    opponentIds: game.players.filter(({ id }) => id !== bidderId).map(({ id }) => id),
    ...(payout && { bid, total: payout.total, shares: payout.shares, dealerId: bidderId }) };
  // Legacy online games resolved 8+ calls inside a regular deal without a separate trigger.
  const separate = game.highBid || game.onlineSide;
  const record = separate ? game.sideGames.at(-1) : beginSide(game, round, bidderId, game.roundData[round].bids, at);
  scoreSide(record, event, at, game.practice);
  if (!separate) finishSide(record, at);
  if (!game.practice) {
    for (const [from, to, units] of highBidTransfers(event)) transfer(game, from, to, units);
  }
  pushRoundEvent(game, round, event, at);
}

function reorderPlayers(game, { newOrder, startDealerId }) {
  const roster = new Map(game.players.map((player) => [player.id, player]));
  assert(Array.isArray(newOrder) && newOrder.length === roster.size &&
    new Set(newOrder).size === roster.size && newOrder.every((id) => roster.has(id)),
  400, "Provide all four player IDs in seating order.");
  assert(roster.has(startDealerId), 400, "Choose a dealer from the roster.");

  game.players = newOrder.map((id) => roster.get(id));
  // Freeze the rotation through the latest round anyone has recorded.
  const firstOpen = Math.max(0, ...Object.keys(game.roundEvents).map(Number)) + 1;
  initDealerRotation(game, startDealerId, firstOpen);
}

function canSubstitute(game) {
  return game.mode !== "online" && !game.highBid && !Object.values(game.roundEvents).some((events) =>
    events.some(({ type }) => ["BIDS_SET", "PLAYED", "AUTO_AWARDED"].includes(type))
  );
}

function substitutePlayer(game, { outgoingPlayerId, incomingPlayerId, incomingName }, _, restoring) {
  assert(canSubstitute(game), 409,
    "Substitutions are available before play, with no pending side game.");
  const index = game.players.findIndex(({ id }) => id === outgoingPlayerId);
  assert(index !== -1, 400, "Outgoing player is not seated.");
  assert((incomingPlayerId === undefined) !== (incomingName === undefined), 400,
    "Select a bench player or enter a new name.");
  let incoming;
  if (incomingPlayerId !== undefined) {
    const benchIndex = game.inactivePlayers.findIndex(({ id }) => id === incomingPlayerId);
    assert(benchIndex !== -1, 400, "Incoming player is not on the bench.");
    assert(!game.inactivePlayers[benchIndex].bot, 400, "Choose a human player.");
    [incoming] = game.inactivePlayers.splice(benchIndex, 1);
  } else {
    const name = requireName(incomingName);
    assert(restoring || ![...game.players, ...game.inactivePlayers].some(player => player.name === name),
      400, "Each registered player needs a different name.");
    let id = String(game.players.length + game.inactivePlayers.length + 1);
    if (Object.hasOwn(game.balanceUnits, id)) id = String(Math.max(...Object.keys(game.balanceUnits).map(Number)) + 1);
    incoming = { id, name };
    game.balanceUnits[id] = 0;
  }

  game.inactivePlayers.push(game.players[index]);
  game.players[index] = incoming;
  const dealerId = game.roundInfo[1].dealerId;
  initDealerRotation(game, dealerId === outgoingPlayerId ? incoming.id : dealerId);
}

function settle(game, at, choice = null) {
  if (game.settlementApplied) return;
  assert(!game.highBid && allRoundsResolved(game), 409, "Complete all five rounds before settling.");
  assert(!game.settlementSkipped, 409, "Payouts are unavailable for this game.");
  const result = computeFinalSettlement(game, choice);
  for (const payout of result.payouts) {
    transfer(game, payout.fromPlayerId, payout.toPlayerId, Math.round(payout.amount * 1_000_000));
  }
  game.settlementApplied = true;
  game.resolvedAt = at;
  game.lastSettlementResult = { applied: true, appliedAt: at, ...result };
}

const actions = {
  "start-online-side": startOnlineSide,
  "score-online-side": scoreOnlineSide,
  "close-online-side": closeOnlineSide,
  "record-online-bids": recordOnlineBids,
  "award-online-round": awardOnlineRound,
  "record-online-highbid": recordOnlineHighBid,
  "abandon-online-round"(game, { round }, at) {
    assert(game.mode === "online" && game.roundData[round]?.status === "BIDS_SET", 409, "No active online deal.");
    delete game.roundData[round];
    pushRoundEvent(game, round, { type: "ABANDONED" }, at);
  },
  "record-online-round": recordOnlineRound,
  "set-bids": setBids,
  "set-actuals": setActuals,
  "cancel-highbid": (game, payload, at) => closeHighBid(game, payload, at, true),
  "resolve-highbid": (game, payload, at) => closeHighBid(game, payload, at, false),
  "reorder-players": reorderPlayers,
  substitute: substitutePlayer,
  settings(game, { autoAwardEnabled }) {
    assert(typeof autoAwardEnabled === "boolean", 400, "Invalid auto-award setting.");
    game.settings.autoAwardEnabled = autoAwardEnabled;
  },
  "resolve-game": (game, _, at) => settle(game, at),
  "settle-game": (game, choice, at) => settle(game, at, choice),
};

function ledgerSettings(game, settings) {
  const currency = game.currency ?? DEFAULT_CURRENCY;
  const config = tableSettings({ currency, cardCounter: game.tableOptions?.cardCounter, ...settings });
  assert(config.currency === currency, 409, "Start a separate ledger to change currency.");
  return config;
}

function applyOnlineSettings(game, settings) {
  const { bidSeconds, playSeconds, weights, stake, minimumBid, showBacks, cardCounter, botDelayMs } = ledgerSettings(game, settings);
  Object.assign(game, { mode: "online", rulesVersion: 2, minimumBid, pace: { bidSeconds, playSeconds },
    settlementConfig: { weights, stake }, tableOptions: { showBacks, cardCounter, botDelayMs }, settings: { autoAwardEnabled: false } });
}

// A new group can pick its mode until it starts play. Subsequent games
// already chose a mode at creation, even before the first bid is saved.
function canChooseMode(game) {
  return game.gameIndex === 1 && !game.manualStarted && game.mode !== "online" &&
    !game.closedAt && !game.settlementApplied && !Object.keys(game.roundEvents).length;
}

export function applyCommand(game, action, payload, at, restoring = false) {
  assert(isRecord(payload), 400, "Provide a command payload.");
  upgradeHistory(game, game.gameIndex);
  if (action === "register-member") {
    const { id } = payload;
    const name = requireName(payload.name);
    assert(typeof id === "string" && /^[1-9][0-9]{0,8}$/.test(id) && !Object.hasOwn(game.balanceUnits, id)
      && ![...game.players, ...game.inactivePlayers].some(player => player.name === name),
    409, "This identity is already registered.");
    game.inactivePlayers.push({ id, name });
    game.balanceUnits[id] = 0;
    return game;
  }
  if (action === "start-in-person") {
    assert(canChooseMode(game), 409, "A game is already underway.");
    game.manualStarted = true;
    return game;
  }
  if (action === "open-online") {
    // Older backups could switch an untouched later game to online.
    assert(canChooseMode(game) || (restoring && !game.manualStarted && game.mode !== "online" &&
      !game.closedAt && !game.settlementApplied && !Object.keys(game.roundEvents).length),
      409, "Finish the current game before switching modes.");
    applyOnlineSettings(game, payload.settings);
    return game;
  }
  if (action === "seat-online-game") {
    assert(game.mode === "online" && !Object.keys(game.roundEvents).length, 409, "The game has already started.");
    const roster = onlineRoster(game, payload.players, restoring);
    assert(roster.players.some(({ id }) => id === payload.dealerId), 400, "Choose a seated dealer.");
    if (payload.settings !== undefined) applyOnlineSettings(game, payload.settings);
    Object.assign(game, roster);
    game.practice = payload.practice ?? (restoring && roster.players.some(player => player.bot));
    initDealerRotation(game, payload.dealerId);
    return game;
  }
  if (action === "mark-paid") {
    const { withoutBots } = payload;
    assert(withoutBots === undefined || typeof withoutBots === "boolean", 400, "Choose whether to exclude bots.");
    const { transfersDue, transfersWithoutBots, botTransfers } = settlementOptions(game);
    assert(transfersDue.length || botTransfers?.length, 409, "The ledger is already paid up.");
    assert(!withoutBots || botTransfers?.length, 409, "There are no bot balances to remove.");
    const receipt = withoutBots
      ? { at, transfers: transfersWithoutBots, withoutBots: true, waivedBotTransfers: botTransfers }
      : { at, transfers: transfersDue };
    (game.payments ??= []).push(receipt);
    for (const id of Object.keys(game.balanceUnits)) game.balanceUnits[id] = 0;
    delete game.botTransferUnits;
    return game;
  }
  if (action === "close-group-game" || action === "finish-group-game") {
    assert(!pendingSettlementTie(game).length, 409, "Resolve the first-place tie first.");
    game.closedAt = at;
    if (game.onlineSide || game.highBid) finishSide(game.sideGames.at(-1), at);
    delete game.onlineSide;
    game.highBid = null;
    for (const [round, data] of Object.entries(game.roundData)) {
      if (data.status === "BIDS_SET") {
        delete game.roundData[round];
        pushRoundEvent(game, Number(round), { type: "ABANDONED" }, at);
      }
    }
    return game;
  }
  if (action === "group-next") {
    assert(game.settlementApplied || game.settlementSkipped || game.closedAt, 409, "Finish the current game first.");
    assert(["online", "manual"].includes(payload.mode), 400, "Choose a game mode.");
    const config = ledgerSettings(game, { ...game.pace, ...game.tableOptions, ...payload.settings });
    const roster = onlineRoster(game, payload.players, restoring);
    assert(roster.players.some(({ id }) => id === payload.dealerId), 400, "Choose a seated dealer.");
    assert(payload.mode === "online" || (!payload.practice && !roster.players.some(player => player.bot)),
      400, "Choose four human players for in-person play.");
    return newGame(game.seriesId, game.gameIndex + 1, { ...game, ...roster, rulesVersion: 2,
      practice: payload.practice ?? (restoring && roster.players.some(player => player.bot)),
      mode: payload.mode, minimumBid: config.minimumBid, settlementConfig: { weights: config.weights, stake: config.stake },
      pace: { bidSeconds: config.bidSeconds, playSeconds: config.playSeconds },
      tableOptions: { showBacks: config.showBacks, cardCounter: config.cardCounter, botDelayMs: config.botDelayMs },
      settings: { autoAwardEnabled: false } }, payload.dealerId, at);
  }
  assert(!game.closedAt, 409, "This game is closed.");
  if (game.mode === "online") {
    if (action === "next-online-game") {
      assert(game.settlementApplied || game.settlementSkipped, 409, "Finish all five deals first.");
      const { players, startDealerIndex } = payload;
      assert(Number.isInteger(startDealerIndex) && startDealerIndex >= 0 && startDealerIndex < 4,
        400, "Invalid first dealer.");
      const roster = onlineRoster(game, players, restoring);
      return newGame(game.seriesId, game.gameIndex + 1, { ...game, ...roster,
        practice: payload.practice ?? (restoring && roster.players.some(player => player.bot)) },
        roster.players[startDealerIndex].id, at);
    }
    assert(["record-online-round", "award-online-round", "record-online-bids", "record-online-highbid", "abandon-online-round", "settle-game",
      "start-online-side", "score-online-side", "close-online-side"].includes(action),
      409, "This ledger is updated by the online table.");
    assert(!game.onlineSide || ["score-online-side", "close-online-side"].includes(action), 409, "Finish the side game first.");
  }
  if (action === "next-game") {
    assert(game.settlementApplied, 409, "Settle the game before starting the next one.");
    // Original backups omitted the dealer and used last place. Replaying
    // those events must preserve the original bidding order and tie breaks.
    const dealerId = restoring && payload.dealerId === undefined
      ? game.lastSettlementResult.ranking.at(-1).id : nextDealerIdFor(game);
    assert(payload.dealerId === undefined || payload.dealerId === dealerId, 400, "Invalid next dealer.");
    return newGame(game.seriesId, game.gameIndex + 1, game, dealerId, at);
  }
  assert(Object.hasOwn(actions, action), 400, "Unknown ledger command.");
  assert(!game.settlementApplied || ["resolve-game", "settle-game"].includes(action), 409, "The game has already been settled.");
  actions[action](game, payload, at, restoring);
  return game;
}

export function publicGame(game) {
  const { balanceUnits: _, botTransferUnits: _botUnits, roundEvents, roundHistory: _history,
    logs: _logs, sideGames: _sides, highBid, ...view } = game;
  const pending = highBid && { ...highBid, attempt: roundEvents[highBid.round].length };
  return {
    ...view,
    currency: game.currency ?? DEFAULT_CURRENCY,
    highBid: pending,
    canChooseMode: canChooseMode(game),
    hasGameLog: Boolean(game.logs?.length),
    recordedRounds: Object.keys(roundEvents).map(Number),
    canSubstitute: canSubstitute(game),
  };
}

export function paymentTransfers(balances) {
  const entries = Object.entries(balances);
  if (entries.reduce((sum, [, amount]) => sum + BigInt(amount), 0n) !== 0n) return [];
  const owed = entries.filter(([, amount]) => amount > 0);
  const transfers = [];
  let creditor = 0;
  for (const [from, amount] of entries) {
    let due = -amount;
    while (due > 0) {
      const share = Math.min(due, owed[creditor][1]);
      transfers.push({ from, to: owed[creditor][0], amount: balanceFromUnits(share) });
      due -= share;
      owed[creditor][1] -= share;
      if (!owed[creditor][1]) creditor++;
    }
  }
  return transfers;
}

function settlementOptions(game) {
  const transfersDue = paymentTransfers(game.balanceUnits);
  const pairs = Object.entries(game.botTransferUnits ?? {});
  if (!pairs.length) return { transfersDue };

  // Undo each unpaid bot transfer in integer units. A bot can have a zero
  // balance overall and still have debts to and from different people.
  const people = Object.fromEntries(Object.entries(game.balanceUnits).map(([id, units]) => [id, BigInt(units)]));
  const botTransfers = pairs.map(([pair, net]) => {
    const [a, b] = pair.split(":");
    people[a] += BigInt(net);
    people[b] -= BigInt(net);
    const [from, to] = net > 0 ? [a, b] : [b, a];
    return { from, to, amount: balanceFromUnits(Math.abs(net)) };
  });
  for (const id of Object.keys(people)) {
    people[id] = Number(people[id]);
    assert(Number.isSafeInteger(people[id]), 409, "Balance limit reached.");
  }
  return { transfersDue, transfersWithoutBots: paymentTransfers(people), botTransfers };
}

export function getSummary(game) {
  const payoutEntries = Object.entries(game.balanceUnits).map(([id, units]) => [id, balanceFromUnits(units)]);
  const highBids = Object.values(game.roundEvents).flat().filter(({ type }) => type === "HIGH_BID_RESOLVED");
  const gameUnits = Object.fromEntries(payoutEntries.map(([id]) => [id, 0]));
  const fromSettlement = (game.lastSettlementResult?.payouts ?? [])
    .map(({ fromPlayerId, toPlayerId, amount }) => [fromPlayerId, toPlayerId, Math.round(amount * 1_000_000)]);
  const pendingTie = pendingSettlementTie(game);
  const currency = game.currency ?? DEFAULT_CURRENCY;
  const preview = (choice) => ({ currency, ...computeFinalSettlement(game, choice) });
  const tiePreviews = Object.fromEntries(pendingTie.map(({ id }) => [id, preview({ winnerId: id })]));
  if (pendingTie.length) tiePreviews.split = preview({ splitTie: true });
  const lastSide = game.mode === "online" ? game.sideGames?.at(-1) : null;
  const regularPayouts = { ...gameUnits, ...game.lastSettlementResult?.perPlayerDelta };
  for (const [from, to, units] of game.practice ? [] : [...highBids.flatMap(highBidTransfers), ...fromSettlement]) {
    gameUnits[from] -= units;
    gameUnits[to] += units;
  }
  return {
    currency,
    players: game.players,
    inactivePlayers: game.inactivePlayers,
    settings: game.settings,
    payouts: Object.fromEntries(payoutEntries),
    gamePayouts: Object.fromEntries(Object.entries(gameUnits).map(([id, units]) => [id, balanceFromUnits(units)])),
    highBids,
    ...(lastSide && { latestSide: {
      displayNumber: lastSide.displayNumber, payouts: lastSide.payouts,
    } }),
    ...settlementOptions(game),
    scoredPlayerIds: [...new Set(Object.values(game.roundData).flatMap(({ bids }) => Object.keys(bids)))],
    regularPayouts,
    pendingTie,
    tiePreviews,
    settlementApplied: game.settlementApplied,
    settlement: game.lastSettlementResult,
    perfectCounts: perfectCounts(game),
    ...pointTotals(game),
  };
}

export function historyFor(game, id = game.gameId) {
  upgradeHistory(game, game.gameIndex);
  if (id !== game.gameId) return sideHistory(game, id);
  const { gameId, name, players, roundHistory, roundEvents, resolvedAt, lastSettlementResult } = game;
  const benchNames = Object.fromEntries(game.inactivePlayers.map(({ id, name }) => [id, name]));
  return { ...historyEntries(game)[0], gameId, name, players, benchNames, roundHistory, roundEvents,
    logs: game.logs ?? [], resolvedAt: resolvedAt ?? game.closedAt, settlement: lastSettlementResult,
    ledger: { game: publicGame(game), summary: getSummary(game) } };
}
