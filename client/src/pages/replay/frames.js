import { DECK } from "../../../../server/src/services/callbreakCards.js";

// Each trick starts with the empty table, then four card positions. Seeking
// derives the four hands from a completed public log, never from a live seat.
export const TRICK_FRAMES = 5;
export const finalFrame = round => Math.max(0, round.tricks.length * TRICK_FRAMES - 1);
export const playable = round => round.tricks?.length === 13 && round.tricks.every(t => t.plays?.length === 4);

export function frameAt(round, frame) {
  const index = Math.floor(frame / TRICK_FRAMES);
  const count = frame % TRICK_FRAMES;
  const trick = round.tricks[index];
  const plays = trick.plays.slice(0, count);
  const next = trick.plays[count];
  const winner = !next && plays.find(p => p.seat === trick.winner);
  const seats = round.players.map((player, seat) => {
    const holder = trick.plays.find(p => p.seat === seat);
    const cards = round.tricks.slice(index).flatMap((t, i) =>
      t.plays.slice(i === 0 ? count : 0).filter(p => p.seat === seat).map(p => p.card));
    cards.sort((a, b) => DECK.indexOf(a) - DECK.indexOf(b));
    const won = round.tricks.slice(0, index + Number(!next)).filter(t => t.winner === seat).length;
    return { seat, player, holder, cards, won };
  });
  return { index, plays, next, winner, seats };
}
