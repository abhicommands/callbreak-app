import { DECK, strength, winningPlay } from "./callbreakCards.js";

export const seats = [0, 1, 2, 3];
const factorial = [1];
for (let n = 1; n <= 39; n++) factorial.push(factorial[n - 1] * n);

function infer(view) {
  const { seat, hand, trick, tricks } = view;
  const played = new Set(hand);
  const remaining = seats.map(i => i === seat ? 0 : 13 - tricks.length);
  const evidence = seats.map(() => []);
  const shown = seats.map(() => []);
  for (const { plays } of [...tricks, { plays: trick }]) {
    if (!plays.length) continue;
    const lead = plays[0].card[0];
    let winner = plays[0];
    for (const play of plays) {
      played.add(play.card);
      shown[play.seat].push(play.card);
      if (play === plays[0]) continue;
      const voidSuit = play.card[0] !== lead;
      const best = strength(winner.card, lead);
      const lost = strength(play.card, lead) < best;
      if (voidSuit || lost) evidence[play.seat].push({ lead, voidSuit, ceiling: lost ? best : Infinity });
      winner = winningPlay([winner, play]);
    }
  }
  for (const play of trick) if (play.seat !== seat) remaining[play.seat]--;
  const cards = DECK.filter(card => !played.has(card)).map(card => {
    let owners = 0;
    for (const i of seats) {
      if (!remaining[i]) continue;
      // Following suit compulsory even under a trump. A failed cut rules
      // out higher trumps, never the lower ones the player could discard.
      const impossible = evidence[i].some(({ lead, voidSuit, ceiling }) =>
        voidSuit && card[0] === lead ||
        (voidSuit || card[0] === lead) && strength(card, lead) > ceiling);
      if (!impossible) owners |= 1 << i;
    }
    return { card, owners };
  });
  return { remaining, cards, shown };
}

// If a subset of opponents must take exactly as many cards as they have
// spaces, no other card can be theirs. Three opponents need just 7 subsets.
export function possibleOwners(view) {
  const { cards, remaining } = infer(view);
  if (cards.length === remaining.reduce((a, b) => a + b, 0)) {
    for (let mask = 1; mask < 15; mask++) {
      if (mask & (1 << view.seat)) continue;
      const slots = seats.reduce((sum, i) => sum + ((mask >> i & 1) ? remaining[i] : 0), 0);
      if (cards.filter(c => !(c.owners & ~mask)).length !== slots) continue;
      for (const c of cards) if (c.owners & ~mask) c.owners &= ~mask;
    }
  }
  return Object.fromEntries(cards.map(({ card, owners }) => [card, owners]));
}

function generator(view) {
  // Identical observations give identical samples, regardless of the actual
  // shuffle, socket timing, or the order in which a hand was displayed.
  let seed = 2166136261;
  const key = [view.seat, ...view.hand.slice().sort(), ...view.bids,
    ...view.tricks.flatMap(t => t.plays.map(p => p.card)), ...view.trick.map(p => p.card)].join("|");
  for (let i = 0; i < key.length; i++) seed = Math.imul(seed ^ key.charCodeAt(i), 16777619);
  return () => {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    return (seed >>> 0) / 4294967296;
  };
}

// A prior for the strength implied by a bid, never a hard constraint.
export function estimate(hand) {
  let tricks = 0;
  const counts = { S: 0, H: 0, C: 0, D: 0 };
  for (const card of hand) counts[card[0]]++;
  for (const card of hand) {
    const suit = card[0];
    const rank = card.slice(1);
    if (suit === "S") {
      tricks += rank === "A" ? 1 : rank === "K" ? .87 : rank === "Q" ? .68 : rank === "J" ? .49 : .24;
    } else if (rank === "A") tricks += .87;
    else if (rank === "K") tricks += counts[suit] > 1 ? .49 : .14;
    else if (rank === "Q" && counts[suit] > 2) tricks += .17;
  }
  const short = ["C", "H", "D"].reduce((n, s) => n + Math.max(0, 2 - counts[s]), 0);
  return tricks + Math.max(0, counts.S - 3) * .44 + Math.min(short, counts.S) * .3;
}

export function playStyle(seed) {
  const profile = seed & 15;
  if (profile < 9) return "balanced";
  if (profile < 12) return "cautious";
  return profile < 15 ? "aggressive" : "unpredictable";
}

// An unknown bid is a prediction about a simulated hand. Allow an
// occasional outlier anywhere in the bidding range, even a high call.
export function forecastBid(hand, seed, habit = 0) {
  const style = playStyle(seed);
  if (style === "unpredictable") {
    const upper = (seed >>> 4) % 8 === 0 ? 13 : 6;
    return 1 + (seed >>> 8) % upper;
  }
  const margin = style === "cautious" ? .95 : style === "aggressive" ? .15 : .55;
  return Math.max(1, Math.min(13, Math.round(estimate(hand) - margin - habit)));
}

function likelihood(view, hands, shown) {
  let penalty = 0;
  for (const i of seats) {
    if (i === view.seat || view.bids[i] == null) continue;
    const bid = view.bids[i];
    const expected = bid + .45 + (view.habits?.[i] ?? 0);
    const original = shown[i].length ? hands[i].concat(shown[i]) : hands[i];
    const error = estimate(original) - expected;
    penalty += error * error / (bid >= 8 ? 5 : 3.8);
  }
  return Math.exp(-Math.min(penalty, 12));
}

// Count completions of the constrained prefix, then fill the unrestricted
// tail by shuffling. Sampling by completion count avoids both rejection
// loops and a bias toward the first opponent. The third capacity is implied.
export function worlds(view, limit) {
  const { cards, remaining, shown } = infer(view);
  if (remaining.some(n => n < 0) || cards.length !== remaining.reduce((x, y) => x + y, 0)) return [];
  const others = seats.filter(i => i !== view.seat);
  const [a, b, c] = others;
  const all = 15 ^ (1 << view.seat);
  const count = mask => (mask >> a & 1) + (mask >> b & 1) + (mask >> c & 1);
  cards.sort((x, y) => count(x.owners) - count(y.owners));
  const memo = new Map();
  function completions(index) {
    if (index === cards.length) return 1;
    if (cards[index].owners === all) return factorial[cards.length - index] /
      (factorial[remaining[a]] * factorial[remaining[b]] * factorial[remaining[c]]);
    const key = index * 256 + remaining[a] * 16 + remaining[b];
    if (memo.has(key)) return memo.get(key);
    let sum = 0;
    for (const i of others) if (remaining[i] && (cards[index].owners >> i & 1)) {
      remaining[i]--;
      sum += completions(index + 1);
      remaining[i]++;
    }
    memo.set(key, sum);
    return sum;
  }
  const total = completions(0);
  if (!total) return [];
  const random = generator(view);
  const results = [];
  const hands = seats.map(i => i === view.seat ? view.hand.slice().sort() : []);
  function save() {
    results.push({ hands: hands.map(h => h.slice()), weight: likelihood(view, hands, shown) });
  }
  function enumerate(index) {
    if (index === cards.length) return save();
    const { card, owners } = cards[index];
    for (const i of others) if (remaining[i] && (owners >> i & 1)) {
      remaining[i]--;
      if (completions(index + 1)) {
        hands[i].push(card);
        enumerate(index + 1);
        hands[i].pop();
      }
      remaining[i]++;
    }
  }
  if (total <= limit) enumerate(0);
  else for (let n = 0; n < limit; n++) {
    for (let index = 0; index < cards.length; index++) {
      const { card, owners } = cards[index];
      const free = owners === all;
      let choice = random() * (free ? cards.length - index : completions(index));
      for (const i of others) if (remaining[i] && (owners >> i & 1)) {
        const capacity = remaining[i]--;
        choice -= free ? capacity : completions(index + 1);
        if (choice < 0) {
          hands[i].push(card);
          break;
        }
        remaining[i]++;
      }
    }
    save();
    for (const i of others) {
      remaining[i] = hands[i].length;
      hands[i].length = 0;
    }
  }
  // Sample a style per opponent, after card assignment. Reuse it across
  // every candidate for a fair comparison. Zero is the bot's own policy.
  for (const world of results) {
    world.styles = seats.map(i => i === view.seat ? 0 : (random() * 0x100000000) >>> 0 || 1);
  }
  return results;
}
