import { awardsNine, HIGH_BID_MINIMUM, highestBidder, sideGamePayout } from "./gameService.js";
import { minimumCall, onlineMinimum } from "./tableSettings.js";
import { legalCards, nextSeat } from "./callbreakCards.js";
import { estimate, forecastBid, seats, worlds } from "./botInference.js";
import { endgame, evaluate, outcome, policy, positionValue, publicState, rollout } from "./botSearch.js";

export { possibleOwners } from "./botInference.js";

const clamp = (low, value, high) => Math.min(high, Math.max(low, value));
const percent = p => Math.round(100 * p) + "%";

function choose(options, samples, explain) {
  const [best, second] = options.sort((a, b) => (b.secure ?? 0) - (a.secure ?? 0) || b.utility - a.utility);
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
  // Compare bids on identical hidden hands and opponent styles. Changing
  // the target changes when a player can afford to stop fighting for tricks.
  const scenarios = deals.map(world => ({
    world, w: world.weight / weight,
    targets: seats.map(i => i === seat ? 0 : bids[i] ?? forecastBid(world.hands[i], world.styles[i], view.habits?.[i])),
  }));
  const replay = positionValue(view)[seat];
  const pool = sideGamePayout(view, HIGH_BID_MINIMUM).total;
  const doubled = sideGamePayout(view, 10).total;
  const stake = bid => pool ? (bid >= 10 ? doubled : pool) / pool : 0;
  const preferred = clamp(1, Math.round(potential - .55), 7);
  const order = seats.map(i => (first + i) % 4);
  const options = [];
  for (let bid = forced; bid <= 13; bid++) {
    const highCall = bid >= HIGH_BID_MINIMUM;
    if (highCall && !pool && bid !== forced) continue;
    // At a given payout level only the smallest winning bid is useful.
    if (highCall && (bid <= high || (bid > 8 && bid !== 10 && bid !== high + 1 && bid !== forced))) continue;
    const entry = { value: bid, utility: 0, made: 0, award: 0, defending: 0, highCall };
    for (const scenario of scenarios) {
      const { world, targets, w } = scenario;
      targets[seat] = bid;
      const total = targets[0] + targets[1] + targets[2] + targets[3];
      const shortfall = !last ? Math.max(0, minimumBid - total) : 0;
      const projected = shortfall ? targets.slice() : targets;
      if (shortfall) projected[view.dealer] += shortfall;
      // Respect the actual bidding order, including a later rival who
      // might take over. Tied high bids belong to the first caller.
      const caller = highestBidder(order, i => projected[i]);
      if (caller === seat) {
        scenario.solo ??= rollout(view, world, initial, seat, projected, { bidder: seat }).wins[seat];
        if (scenario.solo >= bid) entry.made += w;
        continue;
      }
      if (caller !== undefined) {
        const target = projected[caller];
        scenario.defense ??= rollout(view, world, initial, caller, projected, { bidder: caller }).wins[caller];
        entry.defending += w;
        entry.utility += w * (replay + (scenario.defense < target ? 1 : -1) * stake(target) * 16 / 3);
        continue;
      }
      const award = awardsNine(round, total + shortfall, minimumBid);
      if (award) {
        entry.award += w;
        entry.made += w;
        entry.utility += w * evaluate(view, projected, view.wins, true)[seat];
        continue;
      }
      // A missed target means the bot needed tricks throughout the
      // simulation. Higher targets then produce the same line of play
      // unless a later bidder's obligation also changed.
      const dealerTarget = last ? 0 : projected[view.dealer];
      if (!scenario.missed || scenario.dealerTarget !== dealerTarget) {
        scenario.wins = rollout(view, world, initial, first, projected).wins;
        scenario.dealerTarget = dealerTarget;
        scenario.missed = scenario.wins[seat] < bid;
      }
      if (scenario.wins[seat] >= bid) entry.made += w;
      entry.utility += w * evaluate(view, projected, scenario.wins)[seat];
    }
    const exposure = Math.max(0, 1 - entry.defending);
    if (highCall) {
      const chance = (entry.made * scenarios.length + 1) / (exposure * scenarios.length + 3);
      if (chance < .64 && bid !== forced) continue;
      entry.utility += exposure * (replay + (2 * chance - 1) * stake(bid) * 16 - 1.2);
    } else if (high >= HIGH_BID_MINIMUM) {
      entry.utility -= .05 * Math.abs(bid - preferred);
    } else {
      entry.utility -= Math.max(0, exposure - entry.award) * .15 * Math.max(0, bid - potential);
    }
    if (exposure) entry.made /= exposure;
    options.push(entry);
  }
  if (!options.length || !deals.length) {
    return { value: forced, samples: 0, reason: "Raised the call to meet the combined minimum." };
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
  if (best.secure && !second.secure) {
    if (round < 5) return "This guarantees the call against every legal reply in every remaining layout. The alternative can miss.";
    return "This locks in first place against every legal reply in every remaining layout. The alternative leaves a chance to lose or tie.";
  }
  if (side) {
    const chance = best.made[side.bidder];
    const offense = side.bidder === seat;
    return "Projected " + percent(offense ? chance : 1 - chance) + " to " + (offense ? "make" : "break") +
      " the " + side.bid + " call. " + (side.bid >= 10 ? "The side pool is doubled." : "Only the caller’s target matters.");
  }
  if (round === 5 && Math.abs(best.lead - second.lead) > .035) {
    if (best.lead < second.lead && best.loss + .01 < second.loss) {
      return "Projected payments averaged " + best.loss.toFixed(2) + " versus " + second.loss.toFixed(2) +
        " with the alternative, counting wins as zero paid. First-place share fell from " +
        percent(second.lead) + " to " + percent(best.lead) + ".";
    }
    return "Projected first-place share " + percent(best.lead) + " versus " + percent(second.lead) +
      " with the alternative, including split ties.";
  }
  const need = bids[seat] - wins[seat];
  if (need > 0 && best.made[seat] > second.made[seat] + .04) {
    return "Needed " + need + " more. This kept the call alive in " + percent(best.made[seat]) +
      " of projected finishes versus " + percent(second.made[seat]) + " with the alternative.";
  }
  const swing = i => 2 * bids[i] * (second.made[i] - best.made[i]);
  const target = seats.filter(i => i !== seat && wins[i] < bids[i] && second.made[i] - best.made[i] > .05)
    .sort((a, b) => swing(b) - swing(a))[0];
  if (target !== undefined) {
    const denial = "Seat " + (target + 1) + " made its call in " + percent(best.made[target]) +
      " of projections versus " + percent(second.made[target]) + " with the alternative.";
    if (need <= 0 && best.take[seat] < second.take[seat]) {
      const recipient = seats.find(i => i !== seat && i !== target && best.take[i] > .5 &&
        best.take[i] > second.take[i] && second.made[i] >= .9);
      if (recipient !== undefined) {
        const status = wins[recipient] >= bids[recipient] ? "already made" : "was likely to make";
        return "An extra trick adds only 0.1. Seat " + (recipient + 1) + " " + status +
          " its call and was favored to take this trick. " + denial;
      }
    }
    return (need <= 0 ? "Call secured. " : "") + denial;
  }
  if (round === 5) return "Compared the final payouts, including doubles and special rankings. Projected " +
    percent(best.take[seat]) + " to win this trick.";
  return (need > 0 ? "Still needed " + need + ". " : "Call secured. ") + "Projected " +
    percent(best.take[seat]) + " to take this trick and " + percent(best.made[seat]) + " to finish on target.";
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
  // Use the same layouts across all cards. With two tricks remaining,
  // at most 90 layouts and 2^4 play orders per layout are possible.
  const limit = hand.length <= 2 ? 90 : clamp(18, Math.floor(1800 / (hand.length * legal.length)), 44);
  const deals = worlds(view, limit);
  // Extend the search to three tricks when every layout fits the same
  // bound. The bot has two cards after its move, opponents have 2 or 3.
  const exact = hand.length <= 2 || (hand.length === 3 && deals.length < limit &&
    deals.length * legal.length * 2 * 6 ** 3 / 3 ** trick.length <= 90 * 2 ** 4);
  if (!deals.length) return { value: preferred, samples: 0, reason: "Incomplete history. Used suit control and the cost of the legal cards." };
  const total = deals.reduce((sum, d) => sum + d.weight, 0);
  const cache = new Map();
  function result(wins) {
    const key = wins[0] * 256 + wins[1] * 16 + wins[2];
    if (!cache.has(key)) {
      const forecast = { share: 0, loss: 0 };
      forecast.values = outcome(view, bids, wins, forecast);
      cache.set(key, forecast);
    }
    return cache.get(key);
  }
  const options = legal.map(card => {
    const option = { value: card, utility: card === preferred ? .00001 : 0,
      made: [0, 0, 0, 0], take: [0, 0, 0, 0], lead: 0, loss: 0,
      secure: exact && !side && (view.round < 5 ? view.wins[seat] < bids[seat] : !view.rosterChanged) };
    // endgame visits every leaf, including replies its model regards as
    // mistakes. Protect a provable call before the final round, when an
    // outright win can be more valuable than making the call.
    function score(wins) {
      const state = result(wins);
      if (view.round < 5 ? wins[seat] < bids[seat] : state.share !== 1) option.secure = false;
      return state.values;
    }
    for (const world of deals) {
      const w = world.weight / total;
      const { wins, firstWinner } = exact ? endgame(view, world, card, score) :
        rollout(view, world, state, seat, bids, side, card);
      const { values, share, loss } = result(wins);
      option.utility += values[seat] * w;
      option.loss += loss * w;
      option.take[firstWinner] += w;
      for (const i of seats) if (wins[i] >= bids[i]) option.made[i] += w;
      option.lead += w * share;
    }
    return option;
  });
  return choose(options, deals.length, (best, second) => describe(view, best, second));
}
