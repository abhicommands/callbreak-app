import { awardsNine, HIGH_BID_MINIMUM } from "./gameService.js";
import { minimumCall, onlineMinimum } from "./tableSettings.js";
import { legalCards, nextSeat } from "./callbreakCards.js";
import { estimate, seats, worlds } from "./botInference.js";
import { endgame, evaluate, outcome, policy, publicState, rollout } from "./botSearch.js";

export { possibleOwners } from "./botInference.js";

const clamp = (low, value, high) => Math.min(high, Math.max(low, value));
const percent = p => Math.round(100 * p) + "%";
const otherTarget = (view, hands, i) => view.bids[i] ??
  clamp(1, Math.round(estimate(hands[i]) - .55 - (view.habits?.[i] ?? 0)), 7);

function choose(options, samples, explain) {
  const [best, second] = options.sort((a, b) => b.utility - a.utility);
  return { value: best.value, samples, reason: explain(best, second),
    ...(second && { alternative: second.value }) };
}

export function decideBid(view) {
  const { seat, hand, bids, round } = view;
  const minimumBid = onlineMinimum(view.minimumBid, round);
  const opponents = bids.reduce((n, b, i) => n + (i === seat ? 0 : b ?? 0), 0);
  const forced = minimumCall(bids, minimumBid);
  const last = bids.filter(bid => bid == null).length === 1;
  const high = Math.max(0, ...bids);
  const first = nextSeat(view.dealer);
  // Emergency deployment fallback. Existing games retain their recorded
  // payout mode and new practice games use the same legal short policy.
  if (view.fastPolicy) {
    const target = Math.max(forced, clamp(1, Math.round(estimate(hand) - .55), 7));
    return { value: clamp(1, target, 13), samples: 0, reason: "Estimated suit strength and allowed for the minimum bid." };
  }
  const initial = publicState(view);
  const deals = worlds(view, 36);
  const weight = deals.reduce((sum, d) => sum + d.weight, 0);
  const potential = estimate(hand);
  // Normal calls must compete with an 8+ call only if this seat can
  // actually take over. A tied high bid belongs to the earlier caller.
  const results = deals.map(world => {
    const targets = seats.map(i => otherTarget(view, world.hands, i));
    const { wins } = rollout(view, world, initial, first, targets);
    const solo = potential >= 4.3 || wins[seat] >= 6
      ? rollout(view, world, initial, seat, targets, { bidder: seat }).wins[seat] : wins[seat];
    return { wins, solo, targets, weight: world.weight / weight };
  });
  const options = [];
  for (let bid = forced; bid <= 13; bid++) {
    const highCall = bid >= HIGH_BID_MINIMUM;
    if (highCall && view.weights.every(weight => weight === 0) && bid !== forced) continue;
    if (highCall && (bid <= high || (bid > 8 && bid !== 10 && bid !== high + 1 && bid !== forced))) continue;
    const entry = { value: bid, utility: 0, made: 0, award: 0, highCall };
    for (const scenario of results) {
      const { wins, targets, solo, weight: w } = scenario;
      targets[seat] = bid;
      const total = targets[0] + targets[1] + targets[2] + targets[3];
      if (highCall) {
        if (solo >= bid) entry.made += w;
      } else {
        // The dealer must cover any shortfall, even with a weak hand.
        const shortfall = !last && total < minimumBid ? minimumBid - total : 0;
        const projected = shortfall ? targets.slice() : targets;
        if (shortfall) projected[view.dealer] += shortfall;
        const award = awardsNine(round, total + shortfall, minimumBid);
        if (award) entry.award += w;
        if (award || wins[seat] >= bid) entry.made += w;
        entry.utility += w * evaluate(view, projected, wins, award)[seat];
      }
    }
    if (highCall) {
      // High calls replay the regular deal. Compare the incremental side
      // pool (double at 10) against the risk of paying all three opponents.
      const factor = bid >= 10 ? 2 : 1;
      const chance = (entry.made * results.length + 1) / (results.length + 3);
      entry.utility = (2 * chance - 1) * factor * 12 - 1.2;
      if (chance < .64 && bid !== forced) continue;
    } else {
      entry.utility -= (1 - entry.award) * .15 * Math.max(0, bid - potential);
    }
    options.push(entry);
  }
  if (!options.length || !deals.length) {
    return { value: forced, samples: 0, reason: "Raised the call to meet the combined minimum." };
  }
  // With another high caller, regular bids carry no score. Do not fight
  // them with a more expensive call unless its side-game EV is favorable.
  if (high >= HIGH_BID_MINIMUM) {
    const preferred = clamp(1, Math.round(potential - .55), 7);
    for (const option of options) if (!option.highCall) option.utility = -.05 * Math.abs(option.value - preferred);
  }
  return choose(options, deals.length, best => {
    if (last && awardsNine(round, opponents + best.value, minimumBid)) {
      return "A total of 9 locks in the auto-award of " + (best.value + .1) + " points without risking a missed call.";
    }
    if (forced > 1 && best.value === forced) return "Needed at least " + forced + " to reach the table minimum of " + minimumBid + ".";
    if (best.highCall) return "Projected " + percent(best.made) + " to make the side call when leading. " +
      (best.value >= 10 ? "The double pool justified the risk." : "The regular deal will be replayed.");
    if (high >= HIGH_BID_MINIMUM) return "An earlier high call takes priority. Raising it was not worth the side-game risk.";

    return "Projected " + percent(best.made) + " to make " + best.value + ". " +
      (round === 5 ?
        "Compared the final rankings and payout risk." : "Balanced the points gained against the penalty for missing.");
  });
}

function describe(view, best, second) {
  const { seat, side, bids, wins, round } = view;
  if (side) {
    const chance = best.made[side.bidder];
    const offense = side.bidder === seat;
    return "Projected " + percent(offense ? chance : 1 - chance) + " to " + (offense ? "make" : "break") +
      " the " + side.bid + " call. " + (side.bid >= 10 ? "The side pool is doubled." : "Only the caller’s target matters.");
  }
  if (round === 5 && Math.abs(best.lead - second.lead) > .035) {
    return "Projected first-place share " + percent(best.lead) + " versus " + percent(second.lead) +
      " with the alternative, including split ties.";
  }
  const need = bids[seat] - wins[seat];
  if (need > 0 && best.made[seat] > second.made[seat] + .04) {
    return "Needed " + need + " more. This kept the call alive in " + percent(best.made[seat]) +
      " of projected finishes versus " + percent(second.made[seat]) + " with the alternative.";
  }
  const target = seats.filter(i => i !== seat && wins[i] < bids[i])
    .sort((a, b) => second.made[b] - best.made[b] - (second.made[a] - best.made[a]))[0];
  if (target !== undefined && second.made[target] - best.made[target] > .05) {
    return (need <= 0 ? "Call secured. " : "") + "Seat " + (target + 1) + " made its call in " +
      percent(best.made[target]) + " of projections versus " + percent(second.made[target]) + " with the alternative.";
  }
  if (round === 5) return "Compared the final payouts, including doubles and special rankings. Projected " +
    percent(best.take) + " to win this trick.";
  return (need > 0 ? "Still needed " + need + ". " : "Call secured. ") + "Projected " +
    percent(best.take) + " to take this trick and " + percent(best.made[seat]) + " to finish on target.";
}

export function decidePlay(view) {
  const { seat, hand, trick, side } = view;
  const legal = legalCards(hand, trick).toSorted();
  if (legal.length === 1) return { value: legal[0], samples: 0,
    reason: hand.length === 1 ? "Last card in hand." : "The only legal card after following suit and overtaking when possible." };
  const bids = view.bids.map((bid, i) => side ? (side.bidder === i ? side.bid : 0) : bid ?? 1);
  const state = publicState(view);
  const preferred = policy(hand, legal, trick, seat, state, view.wins[seat] < bids[seat], side);
  if (view.fastPolicy) return { value: preferred, samples: 0, reason: "Compared suit control and the cost of the legal cards." };
  const exact = hand.length <= 2;
  // Common layouts across candidates keep comparisons fair. Cap both
  // layouts and total simulated plays. Two cards left has at most 90 layouts.
  const limit = exact ? 90 : clamp(10, Math.floor(1200 / (hand.length * legal.length)), 44);
  const deals = worlds(view, limit);
  if (!deals.length) return { value: preferred, samples: 0, reason: "Incomplete history. Used suit control and the cost of the legal cards." };
  const total = deals.reduce((sum, d) => sum + d.weight, 0);
  const cache = new Map();
  function result(wins) {
    const key = wins[0] * 256 + wins[1] * 16 + wins[2];
    if (!cache.has(key)) {
      const leaders = [];
      const values = outcome(view, bids, wins, leaders);
      cache.set(key, { values, share: leaders[seat] ?? 0 });
    }
    return cache.get(key);
  }
  const score = wins => result(wins).values;
  const options = legal.map(card => {
    const option = { value: card, utility: card === preferred ? .00001 : 0, made: [0, 0, 0, 0], take: 0, lead: 0 };
    for (const world of deals) {
      const w = world.weight / total;
      const { wins, firstWinner } = exact ? endgame(view, world, card, score) :
        rollout(view, world, state, seat, bids, side, card);
      const { values, share } = result(wins);
      option.utility += values[seat] * w;
      if (firstWinner === seat) option.take += w;
      for (const i of seats) if (wins[i] >= bids[i]) option.made[i] += w;
      option.lead += w * share;
    }
    return option;
  });
  return choose(options, deals.length, (best, second) => describe(view, best, second));
}
