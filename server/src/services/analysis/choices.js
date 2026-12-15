import { forecastBid, seats, worlds } from "../botInference.js";
import { endgame, publicState, rollout } from "../botSearch.js";
import { legalCards, nextSeat } from "../callbreakCards.js";
import { awardsNine, highestBidder } from "../gameService.js";
import { minimumCall, onlineMinimum } from "../tableSettings.js";
import { zero } from "./projections.js";

const BIDS = Array.from({ length: 13 }, (_, i) => i + 1);
const sum = (x, y) => x + y;

function bidScenarios(view, world, state, project, minimum) {
  const guesses = view.bids.map((bid, i) => bid ?? forecastBid(world.hands[i], world.styles[i], view.habits[i]));
  const sideWins = new Map();
  return value => {
    const targets = guesses.slice();
    targets[view.seat] = value;
    if (view.seat !== view.dealer) {
      const dealerBid = targets[view.dealer];
      targets[view.dealer] = null;
      targets[view.dealer] = Math.max(dealerBid, minimumCall(targets, minimum));
    }
    const bidder = highestBidder(view.order, i => targets[i]);
    if (bidder !== undefined) {
      const side = { bidder, bid: targets[bidder] };
      // The side-game policy only depends on the caller's identity.
      if (!sideWins.has(bidder)) sideWins.set(bidder, rollout(view, world, state, bidder, targets, side).wins);
      return { effects: project.sideGame(side, sideWins.get(bidder), true), side: true };
    }
    const award = awardsNine(view.round, targets.reduce(sum), minimum);
    const wins = !award && rollout(view, world, state, nextSeat(view.dealer), targets).wins;
    return { effects: project.regular(targets, wins, award), award };
  };
}

function playScenarios(view, world, state, project, searched) {
  const score = wins => view.side ? project.sideGame(view.side, wins, false) : project.regular(view.bids, wins, false);
  return value => {
    const result = searched
      ? endgame(view, world, value, wins => score(wins).map(e => e.value))
      : rollout(view, world, state, view.seat, view.bids, view.side, value);
    return { effects: score(result.wins), firstWinner: result.firstWinner };
  };
}

function add(option, result, weight, seat) {
  option.score += weight * result.effects[seat].value;
  option.draws.push(result.effects[seat].value);
  if (result.award) option.award += weight;
  if (result.side) option.side += weight;
  for (const who of seats) {
    const effect = result.effects[who];
    const average = option.effects[who];
    average.net += effect.net * weight;
    average.loss += effect.loss * weight;
    average.first += effect.first * weight;
    average.made += effect.made * weight;
    average.points += effect.points * weight;
    if (result.firstWinner === who) average.take += weight;
  }
}

export function compare(view, actual, bidding, project) {
  const minimum = onlineMinimum(view.minimumBid, view.round);
  const values = bidding ? BIDS.slice(minimumCall(view.bids, minimum) - 1) : legalCards(view.hand, view.trick);
  // An older recording may predate the minimum-call rule.
  if (!values.includes(actual)) return { grade: "record", options: [] };
  if (values.length === 1) return { grade: "forced", best: actual, options: [] };
  const limit = bidding ? 256 : 160;
  const deals = worlds(view, limit);
  if (!deals.length) throw new Error("No legal hands match these plays.");
  const searched = !bidding && deals.length < limit && (view.hand.length <= 2 ||
    (view.hand.length === 3 && deals.length * values.length * 432 / 3 ** view.trick.length <= 3200));
  const options = values.map(value => ({ value, score: 0, draws: [], award: 0, side: 0, effects: seats.map(zero) }));
  const state = publicState(view);
  const total = deals.reduce((n, world) => n + world.weight, 0);
  for (const world of deals) {
    const simulate = bidding ? bidScenarios(view, world, state, project, minimum)
      : playScenarios(view, world, state, project, searched);
    for (const option of options) add(option, simulate(option.value), world.weight / total, view.seat);
  }
  const played = options.find(o => o.value === actual);
  const best = options.reduce((top, o) => o.score > top.score + 1e-9 ? o : top, played);
  const swing = best.score - played.score;
  // Compare paired results on the same layouts. Don't flag small differences
  // or differences that are dwarfed by sampling noise as mistakes.
  const error = searched ? 0 : Math.sqrt(deals.reduce((variance, world, i) => {
    const residual = best.draws[i] - played.draws[i] - swing;
    return variance + (world.weight / total * residual) ** 2;
  }, 0));
  const grade = best === played ? "best" : swing > Math.max(.035, 2 * error) ? "review" : "close";
  for (const option of options) delete option.draws;
  return { grade, best: best.value, swing, options, samples: deals.length, searched };
}
