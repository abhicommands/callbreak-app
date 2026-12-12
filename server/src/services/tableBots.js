// Decisions only see the bot's own hand, bids on the table and legal moves.
export function botBid(hand, bids, minimum, attempts) {
  const strong = hand.filter(card => card.endsWith("A") || card === "SK" || card === "SQ").length;
  const spades = hand.filter(card => card[0] === "S").length;
  const estimate = Math.max(2, strong + Math.floor(spades / 3));
  const needed = minimum - bids.reduce((sum, bid) => sum + (bid ?? 1), 0) + 1;
  // On a rebid, allow for everyone else calling one. Never force a side game.
  return Math.min(7, Math.max(estimate, attempts > 1 || bids.filter(bid => bid === null).length === 1 ? needed : 0));
}

export function botCard(legal) {
  const ranks = ["2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K", "A"];
  const cost = card => (card[0] === "S" ? 13 : 0) + ranks.indexOf(card.slice(1));
  return legal.reduce((best, card) => cost(card) < cost(best) ? card : best);
}
