import { CURRENCIES, DEFAULT_CURRENCY, payoutAmounts } from "../../../../server/src/services/tableSettings.js";

export function payoutLabel(settings) {
  const symbol = CURRENCIES[settings.currency ?? DEFAULT_CURRENCY];
  return payoutAmounts(settings).map(amount => symbol + amount).join(" / ");
}

export function readPayoutSettings(form) {
  return {
    currency: form.get("currency") ?? DEFAULT_CURRENCY,
    weights: [0, 1, 2].map(index => Number(form.get(`weight${index}`))),
    stake: Number(form.get("stake") ?? 1),
  };
}

export function readTableSettings(form) {
  return {
    ...readPayoutSettings(form),
    bidSeconds: form.has("bidSeconds") ? Number(form.get("bidSeconds")) : undefined,
    playSeconds: form.has("playSeconds") ? Number(form.get("playSeconds")) : undefined,
    showBacks: form.has("showBacks") ? form.get("showBacks") === "true" : undefined,
    cardCounter: form.has("bidSeconds") ? form.has("cardCounter") : undefined,
    botDelayMs: form.has("botDelayMs") ? Number(form.get("botDelayMs")) : undefined,
    minimumBid: Number(form.get("minimumBid")),
  };
}
