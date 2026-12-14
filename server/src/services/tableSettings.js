import { assert } from "../utils/errors.js";
import { balanceFromUnits, validAmount } from "../utils/gameLogic.js";

export const PACE_OPTIONS = {
  Fast: { bidSeconds: 8, playSeconds: 5 },
  Standard: { bidSeconds: 20, playSeconds: 15 },
  Relaxed: { bidSeconds: 35, playSeconds: 25 },
  Untimed: { bidSeconds: 0, playSeconds: 0 },
};

export const PAYOUT_OPTIONS = [[1, 2, 3], [5, 10, 15], [10, 20, 30]];
export const DEFAULT_CURRENCY = "USD";
export const CURRENCIES = { USD: "$", NPR: "रु", INR: "₹", EUR: "€", GBP: "£" };
export const DEFAULT_MINIMUM_BID = 9;
export const DEFAULT_BOT_DELAY = 1350;
export const REACTIONS = ["👏", "🔥", "😂", "😮", "🤝", "💔", "💋", "💣"];

export function validCurrency(value) {
  return typeof value === "string" && Object.hasOwn(CURRENCIES, value);
}

// Existing ledgers may have separate weights and stakes, each in thousandths.
export function payoutAmounts({ weights, stake = 1 }) {
  const fixedStake = Math.round(stake * 1000);
  return weights.map(weight => balanceFromUnits(Math.round(weight * 1000) * fixedStake));
}

export function onlineMinimum(configured = DEFAULT_MINIMUM_BID, round = 1, restoring = false) {
  if (round === 5) return 0;
  // Backups can contain earlier deals played under a lower minimum.
  return restoring ? configured : Math.max(DEFAULT_MINIMUM_BID, configured);
}

export function minimumCall(bids, minimum = DEFAULT_MINIMUM_BID) {
  if (bids.filter(bid => bid == null).length !== 1) return 1;
  const total = bids.reduce((sum, bid) => sum + (bid ?? 0), 0);
  return Math.max(1, minimum - total);
}

export function validMinimumBid(value) {
  return Number.isInteger(value) && value >= 4 && value <= 13;
}

export function tableSettings(settings = {}) {
  const { bidSeconds = PACE_OPTIONS.Standard.bidSeconds, playSeconds = PACE_OPTIONS.Standard.playSeconds,
    weights = PAYOUT_OPTIONS[0], stake = 1, minimumBid = DEFAULT_MINIMUM_BID,
    currency = DEFAULT_CURRENCY, showBacks = true, cardCounter = false, botDelayMs = DEFAULT_BOT_DELAY } = settings;
  assert([bidSeconds, playSeconds].every((value) =>
    value === 0 || (Number.isInteger(value) && value >= 3 && value <= 120)),
  400, "Turn timers must be off or between 3 and 120 seconds.");
  assert(Array.isArray(weights) && weights.length === 3 && weights.every((weight) => validAmount(weight)),
    400, "Enter three payout values from 0 to 10000 with up to three decimals.");
  assert(validAmount(stake, 0.001), 400, "Enter a positive stake up to 10000 with up to three decimals.");
  assert(validCurrency(currency), 400, "Choose a supported ledger currency.");
  assert(validMinimumBid(minimumBid), 400, "The minimum combined bid must be between 4 and 13.");
  assert(typeof showBacks === "boolean", 400, "Choose whether to show card backs.");
  assert(typeof cardCounter === "boolean", 400, "Choose whether to enable the card counter.");
  assert(Number.isInteger(botDelayMs) && botDelayMs >= 100 && botDelayMs <= 3000,
    400, "Bot turns must take between 100 and 3000 milliseconds.");
  return { bidSeconds, playSeconds, weights, stake, currency, minimumBid, showBacks, cardCounter, botDelayMs };
}
