import { legalCards, nextSeat, winningPlay } from "../callbreakCards.js";
import { seats } from "../botInference.js";
import { publicState, rollout } from "../botSearch.js";

// With the actual unplayed hands, who can still take this trick after
// each card? Later players have to follow, cut and overtake if possible.
function trickWinners(table, play, hands) {
  const next = [...table, play];
  if (next.length === 4) return 1 << winningPlay(next).seat;
  const seat = nextSeat(play.seat);
  let mask = 0;
  for (const card of legalCards(hands[seat], next)) mask |= trickWinners(next, { card, seat }, hands);
  return mask;
}

// Compare both lines on the actual deal, varying later play. Replaying
// the recorded move too avoids crediting the alternative for a difference
// caused by changing a later player's policy. No result feeds the grade.
export function hindsight(view, hands, options) {
  const state = publicState(view);
  const scenarios = Array.from({ length: 32 }, (_, n) => ({
    hands, styles: seats.map(i => Math.imul(4 * n + 1 + i, 0x9e3779b9) >>> 5),
  }));
  for (const option of options) {
    const mask = trickWinners(view.trick, { seat: view.seat, card: option.value }, hands);
    option.winners = seats.filter(i => mask & (1 << i));
    option.replay = seats.map(() => ({ wins: 0, made: 0 }));
    for (const world of scenarios) {
      const { wins } = rollout(view, world, state, view.seat, view.bids, view.side, option.value);
      for (const i of seats) {
        const made = view.side ? (view.side.bidder === i) === (wins[view.side.bidder] >= view.side.bid)
          : wins[i] >= view.bids[i];
        option.replay[i].wins += wins[i] / scenarios.length;
        option.replay[i].made += Number(made) / scenarios.length;
      }
    }
  }
}
