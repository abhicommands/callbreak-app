import { calcPoints, settlementPriority } from "../utils/gameLogic.js";
import { DECK, legalCards, nextSeat, playPriority, winningPlay } from "./callbreakCards.js";
import { playStyle, seats } from "./botInference.js";

// The hot loop simulates thousands of moves per lead. Pack a card as a
// suit and rank in two nibbles, and track the outstanding ranks as bits.
const code = Object.fromEntries(DECK.map((card, i) => [card, Math.floor(i / 13) * 16 + 12 - i % 13]));
const encode = hand => hand.map(card => code[card]);
const power = (card, lead) => card < 16 ? card + 13 : card >> 4 === lead ? card & 15 : -1;

export function publicState(view) {
  const left = [8191, 8191, 8191, 8191];
  const missing = [0, 0, 0, 0];
  for (const { plays } of [...view.tricks, { plays: view.trick }]) {
    for (const { card, seat } of plays) {
      const lead = code[plays[0].card] >> 4;
      const suit = code[card] >> 4;
      left[suit] &= ~(1 << (code[card] & 15));
      if (suit !== lead) missing[lead] |= 1 << seat;
    }
  }
  const winner = view.trick.length ? winningPlay(view.trick) : null;
  const lead = winner ? code[view.trick[0].card] >> 4 : -1;
  return { left, missing, lead, winner: winner?.seat ?? -1, best: winner ? power(code[winner.card], lead) : -1 };
}

// Repeatable variations from public observations. A player has a consistent
// style but may occasionally choose any legal card, even with a safe winner.
function mix(value) {
  value = Math.imul(value ^ (value >>> 16), 0x7feb352d);
  value = Math.imul(value ^ (value >>> 15), 0x846ca68b);
  return (value ^ (value >>> 16)) >>> 0;
}

// The policy sees only the simulated player's own cards and the simulated
// public table. It cannot inspect who actually holds a missing ace.
function pick(hand, seat, left, missing, count, lead, best, need, caller, style = 0) {
  if (hand.length === 1) return 0;
  const profile = playStyle(style);
  const conserve = profile === "cautious";
  const attack = profile === "aggressive";
  const salt = style && mix(style ^ hand.length);
  const surprise = style && (salt & 255) < (profile === "unpredictable" ? 100 : 8);
  let frequencies = 0;
  for (const card of hand) frequencies += 1 << (4 * (card >> 4));
  const trumps = frequencies & 15;
  let chosen = 0;
  let highest = -Infinity;
  let required = 0;
  for (let i = 0; i < hand.length; i++) {
    const card = hand[i];
    const suit = card >> 4;
    const rank = card & 15;
    const winning = power(card, lead) > best;
    const priority = count ? playPriority(suit === lead, winning) : 0;
    if (priority < required) continue;
    const master = left[suit] < 2 << rank;
    const cost = suit === 0 ? rank + 16 : rank;
    const single = (frequencies >> (4 * suit) & 15) === 1;
    let score;
    if (surprise) {
      // Priority above still enforces follow, cut and overtake.
      score = mix(salt ^ card);
    } else if (!count) {
      const exposed = suit && (missing[suit] & ~missing[0] & ~(1 << seat));
      const draw = !suit && (trumps >= (attack ? 3 : 4) || caller === seat);
      if (master && !exposed) score = 35 + (draw ? 8 : !suit ? -8 : 0) - (!need ? 6 : 0);
      else if (attack && draw && need) score = rank;
      else score = (single && trumps ? 8 : 0) - cost - (exposed ? 10 : 0);
    } else if (winning) {
      if (attack && count < 3 && need) score = rank;
      else score = !conserve && master && need && count < 3 && suit ? 15 : -cost;
    } else {
      score = -cost - (master ? 12 : 0) + (single && suit && trumps ? 5 : 0);
    }
    if (priority > required || score > highest) {
      chosen = i;
      highest = score;
      required = priority;
    }
  }
  return chosen;
}

export function policy(hand, legal, trick, seat, state, need, side) {
  const i = pick(encode(hand), seat, state.left, state.missing, trick.length, state.lead, state.best, need, side?.bidder);
  return legal.includes(hand[i]) ? hand[i] : legal[0];
}

export function rollout(view, world, initial, first, bidTargets, side, card) {
  const hands = (world.encoded ??= world.hands.map(encode)).map(hand => hand.slice());
  const wins = view.wins.slice();
  const left = initial.left.slice();
  const missing = initial.missing.slice();
  let { lead, best, winner } = initial;
  let count = view.trick.length;
  let firstWinner;
  let seat = first;
  const caller = side?.bidder;
  while (hands[seat].length) {
    const hand = hands[seat];
    const need = side ? caller === seat || caller === winner || !count : wins[seat] < bidTargets[seat];
    const index = card ? hand.indexOf(code[card]) : pick(hand, seat, left, missing, count, lead, best, need, caller, world.styles[seat]);
    card = undefined;
    const move = hand[index];
    hand[index] = hand[hand.length - 1];
    hand.pop();
    const suit = move >> 4;
    if (!count) lead = suit;
    if (suit !== lead) missing[lead] |= 1 << seat;
    left[suit] &= ~(1 << (move & 15));
    const value = power(move, lead);
    if (value > best) {
      winner = seat;
      best = value;
    }
    if (++count === 4) {
      wins[winner]++;
      firstWinner ??= winner;
      count = 0;
      lead = best = -1;
      seat = winner;
    } else seat = nextSeat(seat);
  }
  return { wins, firstWinner };
}

// Project the payout if these standings held. Early in the match there
// are still many chances to recover. In the fifth round rank and doubles
// dominate, including the two house-rule combinations and split first.
export function evaluate(view, bids, wins, auto = false, forecast) {
  const points = seats.map(i => auto ? bids[i] + .1 : calcPoints(bids[i], wins[i]));
  return positionValue(view, points, forecast, bids);
}

// Shared by live search and the offline review of possible finishes.
export function projectedStandings(view, points) {
  const totals = points.map((p, i) => Math.round((p + view.totals[i]) * 10) / 10);
  const final = view.round === 5;
  const priority = seats.map(i => final && points[i] !== 0 && view.previousPoints[i].length === 4
    ? settlementPriority([...view.previousPoints[i], points[i]]) : 0);
  const order = seats.slice().sort((i, j) => priority[j] - priority[i] || totals[j] - totals[i]);
  const top = order[0];
  const first = order.filter(i => totals[i] === totals[top] && priority[i] === priority[top]);
  const weights = view.weights;
  const payout = [0, 0, 0, 0];
  for (let rank = first.length; rank < 4; rank++) {
    const loser = order[rank];
    const amount = weights[rank - 1] * (totals[top] > 20 ? 2 : 1) * (totals[loser] < 0 ? 2 : 1);
    payout[loser] -= amount;
    for (const i of first) payout[i] += amount / first.length;
  }
  return { first, order, payout };
}

// A side game keeps the current position and replays the regular deal.
// Its incremental value must be compared from the same starting scores.
export function positionValue(view, points = [0, 0, 0, 0], forecast, bids) {
  const { first, order, payout } = projectedStandings(view, points);
  const pool = view.weights[0] + view.weights[1] + view.weights[2];
  const final = view.round === 5;
  return seats.map(i => {
    const lead = first.includes(i) ? 1 / first.length : 0;
    // A risky line with the same average return can still cost more in
    // losing games. Give payments 20% extra weight when comparing plays.
    const net = pool && !view.rosterChanged ? payout[i] / pool : 0;
    const money = net + .2 * Math.min(0, net);
    if (forecast && i === view.seat) {
      forecast.share = lead;
      forecast.loss = net < 0 ? -payout[i] * (view.stake ?? 1) : 0;
    }
    const rank = order.indexOf(i);
    if (final) return 16 * money + 6 * lead - (lead ? 0 : .18 * rank) + .012 * points[i];
    // Taking one trick from a close rival can swing their result from
    // +bid to -bid. Handing it to a distant, safe player costs much less.
    let pressure = 0;
    for (const j of seats) if (j !== i) {
      // A player several points behind can be the closest rival once
      // this deal posts. Use the same threat weight for success and a
      // miss so the swing of breaking that player's call stays intact.
      const distance = view.totals[j] - view.totals[i];
      const gap = bids ? Math.min(Math.abs(distance), Math.abs(distance + bids[j] - bids[i])) : Math.abs(distance);
      pressure += points[j] / (1 + gap / (6 - view.round));
    }
    return points[i] - .21 * pressure + (view.round ** 2 / 4) * money + .18 * view.round * lead;
  });
}

export function outcome(view, bids, wins, forecast) {
  if (!view.side) return evaluate(view, bids, wins, false, forecast);
  const { bidder, bid } = view.side;
  const made = wins[bidder] >= bid;
  // The three opponents have the same interest in breaking the side call.
  return seats.map(i => ((i === bidder) === made ? 10 : -10) +
    (i === bidder ? 1 : -1) * wins[bidder] * .02);
}

// For each feasible endgame layout, search all remaining legal
// responses. Each seat chooses its own best outcome, including in side play.
export function endgame(view, world, card, score) {
  const hands = world.hands.map(hand => hand.slice());
  const wins = view.wins.slice();
  function visit(seat, trick, move, firstWinner) {
    const hand = hands[seat];
    const index = hand.indexOf(move);
    hand.splice(index, 1);
    const next = [...trick, { seat, card: move }];
    const complete = next.length === 4;
    const actor = complete ? winningPlay(next).seat : nextSeat(seat);
    if (complete) wins[actor]++;
    const first = firstWinner ?? (complete ? actor : undefined);
    let best;
    if (!hands[actor].length) {
      best = { wins: wins.slice(), firstWinner: first, utility: score(wins) };
    } else {
      const pile = complete ? [] : next;
      for (const option of legalCards(hands[actor], pile)) {
        const child = visit(actor, pile, option, first);
        if (!best || child.utility[actor] > best.utility[actor]) best = child;
      }
    }
    if (complete) wins[actor]--;
    hand.splice(index, 0, move);
    return best;
  }
  return visit(view.seat, view.trick, card);
}
