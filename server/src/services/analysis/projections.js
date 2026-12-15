import { forecastBid, seats } from "../botInference.js";
import { projectedStandings, publicState, rollout } from "../botSearch.js";
import { DECK, nextSeat } from "../callbreakCards.js";
import { awardsNine, sideGamePayout } from "../gameService.js";
import { minimumCall, onlineMinimum } from "../tableSettings.js";
import { calcPoints } from "../../utils/gameLogic.js";

const sum = values => values.reduce((a, b) => a + b, 0);
export const zero = () => ({ net: 0, loss: 0, made: 0, points: 0, first: 0, take: 0 });

// Use independent, repeatable deals for future rounds. Rotate each path
// through all four seats so no seat gets better cards in the forecast.
function continuations(view) {
  let seed = 734431;
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0);
  const paths = [];
  const empty = { wins: [0, 0, 0, 0], tricks: [], trick: [] };
  const state = publicState(empty);
  for (let n = 0; n < 8; n++) {
    const path = [];
    for (let round = view.round; round <= 5; round++) {
      const cards = DECK.slice();
      for (let i = cards.length - 1; i; i--) {
        const j = Math.floor(random() / 4294967296 * (i + 1));
        [cards[i], cards[j]] = [cards[j], cards[i]];
      }
      const hands = seats.map(i => cards.slice(13 * i, 13 * (i + 1)));
      const styles = seats.map(() => random());
      const minimum = onlineMinimum(view.minimumBid, round);
      const dealer = (n + round) % 4;
      const bids = hands.map((hand, i) => Math.min(7, forecastBid(hand, styles[i])));
      // These paths project ordinary future rounds. Independent future
      // side bets cancel out in a comparison of two actions today.
      const floor = minimumCall(bids.map((b, i) => i === dealer ? null : b), minimum);
      if (floor > 7) {
        bids[nextSeat(dealer)] += floor - 7;
        bids[dealer] = 7;
      } else bids[dealer] = Math.max(floor, bids[dealer]);
      const award = awardsNine(round, sum(bids), minimum);
      const wins = !award && rollout(empty, { hands, styles }, state, nextSeat(dealer), bids).wins;
      path.push(bids.map((bid, i) => award ? bid + .1 : calcPoints(bid, wins[i])));
    }
    for (const offset of seats) paths.push(path.map(points => seats.map(i => points[(i + offset) % 4])));
  }
  return paths;
}

function averageFinishes(paths, current) {
  const effects = seats.map(zero);
  for (const path of paths) {
    const { payout, first } = projectedStandings(path, current ?? path.retry);
    for (const i of seats) {
      effects[i].net += payout[i] / paths.length;
      effects[i].loss += Math.max(0, -payout[i]) / paths.length;
      if (first.includes(i)) effects[i].first += 1 / (paths.length * first.length);
    }
  }
  return effects;
}

// A cache belongs to one round and one set of starting standings. Every
// candidate faces the same continuation paths. Never read a later score.
export function projection(view) {
  const weights = view.weights.map(weight => view.stake * weight);
  const pool = sum(weights);
  const hasPayout = !view.practice && !view.rosterChanged && pool > 0;
  const paths = continuations(view).map(([retry, ...future]) => {
    const previousPoints = seats.map(i => [...view.previousPoints[i], ...future.map(points => points[i])]);
    return { retry, previousPoints, totals: previousPoints.map(sum), round: 5, weights };
  });
  const retry = averageFinishes(paths);
  const cache = new Map();
  const sides = new Map();

  function regular(bids, wins, award) {
    const points = bids.map((bid, i) => award ? bid + .1 : calcPoints(bid, wins[i]));
    const key = points.join(",");
    if (!cache.has(key)) {
      const effects = averageFinishes(view.round === 5 ? paths.slice(0, 1) : paths, points);
      for (const i of seats) {
        const e = effects[i];
        if (!hasPayout) e.net = e.loss = 0;
        if (view.rosterChanged) e.first = 0;
        e.points = points[i];
        e.made = Number(points[i] > 0);
        // Value expected net first, with a further cost for downside.
        // A rival's missed bid matters most when it changes who pays.
        const pressure = seats.reduce((value, j) => j === i ? value :
          value + points[j] / (1 + Math.abs(view.totals[j] - view.totals[i])), 0);
        e.value = hasPayout
          ? (e.net - .2 * e.loss) / pool + .08 * e.first + .003 * (points[i] - .12 * pressure)
          : .12 * (points[i] - .15 * pressure) + .2 * e.first;
      }
      cache.set(key, effects);
    }
    return cache.get(key);
  }

  function sideGame(side, wins, bidding) {
    const { bidder, bid } = side;
    const made = wins[bidder] >= bid;
    const key = [bidder, bid, made, bidding].join("/");
    if (!sides.has(key)) {
      const amount = view.practice ? 0 : sideGamePayout(view, bid).total;
      const effects = seats.map(i => {
        const success = (bidder === i) === made;
        const payment = (success ? 1 : -1) * amount / (i === bidder ? 1 : 3);
        const e = zero();
        e.made = Number(success);
        e.net = payment;
        e.loss = Math.max(0, -payment);
        if (bidding && !view.rosterChanged) {
          e.first = retry[i].first;
          if (hasPayout) {
            e.net += retry[i].net;
            e.loss += retry[i].loss;
          }
        }
        e.value = amount ? (e.net - .2 * e.loss) / pool + .08 * e.first :
          bidding ? .2 * e.first + (success ? 1 : -1) * (i === bidder ? 1 : 1 / 3) * (bid >= 10 ? 2 : 1) : e.made;
        return e;
      });
      sides.set(key, effects);
    }
    return sides.get(key);
  }
  return { regular, sideGame };
}
