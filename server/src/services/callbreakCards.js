const SUITS = ["S", "H", "C", "D"];
const RANKS = ["2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K", "A"];
export const DECK = Object.freeze(SUITS.flatMap((suit) => RANKS.slice().reverse().map((rank) => suit + rank)));
const power = Object.fromEntries(DECK.map((card, i) => [card, (i < 13 ? 25 : 12) - i % 13]));

export const TRICK_SWEEP_MS = 1000;
export const FINAL_TRICK_MS = 3200;
export const FINAL_CARD_INTERVAL_MS = 450;

export const nextSeat = (seat) => (seat + 1) % 4;
export const seatPosition = (seat, viewer) => ["south", "east", "north", "west"][(seat - viewer + 4) % 4];

export function randomIndex(size) {
  const sample = new Uint32Array(1);
  const limit = 2 ** 32 - (2 ** 32 % size);
  do crypto.getRandomValues(sample); while (sample[0] >= limit);
  return sample[0] % size;
}

export function shuffled(values) {
  const copy = [...values];
  for (let index = copy.length - 1; index > 0; index--) {
    const other = randomIndex(index + 1);
    [copy[index], copy[other]] = [copy[other], copy[index]];
  }
  return copy;
}

export function dealHands() {
  const cards = shuffled(DECK);
  return Array.from({ length: 4 }, (_, seat) =>
    cards.slice(seat * 13, (seat + 1) * 13).sort((a, b) => DECK.indexOf(a) - DECK.indexOf(b)));
}

export function strength(card, lead) {
  return card[0] === "S" || card[0] === lead ? power[card] : -1;
}

export function winningPlay(trick) {
  const lead = trick[0].card[0];
  return trick.reduce((winner, play) =>
    strength(play.card, lead) > strength(winner.card, lead) ? play : winner);
}

// Following the lead takes precedence over any off-suit winner. Within
// that group an available overtake is compulsory, including overtrumps.
export const playPriority = (follows, overtakes) => (follows ? 2 : 0) + (overtakes ? 1 : 0);

export function legalCards(hand, trick) {
  if (!trick.length) return hand;
  const lead = trick[0].card[0];
  const winner = strength(winningPlay(trick).card, lead);
  let required = 0;
  const legal = [];
  for (const card of hand) {
    const priority = playPriority(card[0] === lead, strength(card, lead) > winner);
    if (priority > required) {
      legal.length = 0;
      required = priority;
    }
    if (priority === required) legal.push(card);
  }
  return legal;
}
