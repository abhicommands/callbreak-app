import { calcPoints } from "../utils/gameLogic.js";
import { highBidResult, sideGamePayout } from "./gameService.js";

// Read only public scores and seat counts. A replacement plays the bidder's deal.
export function tableStandings({ scores, seats, phase, side, round }) {
  const { game, summary } = scores;
  const saved = game.roundData[round];
  // A host can empty or replace seats on the results screen. Results still
  // belong to the four players whose bids were locked for this deal.
  const posted = Boolean(side) || ["PLAYED", "AUTO_AWARDED"].includes(saved?.status);
  const credited = seats.map((player, seat) => {
    const bidder = posted ? game.players[seat] : player;
    const id = player?.bidderId ?? bidder?.id;
    const name = player?.bidderName ?? bidder?.name;
    const bid = side ? (seat === side.bidder ? side.bid : null) : saved?.bids[id] ?? player?.bid;
    const wins = side ? side.wins?.[seat] : saved?.actuals[id];
    return { id, name, bid, wins: wins ?? player?.wins ?? 0, seat };
  });
  const remaining = 13 - credited.reduce((sum, player) => sum + player.wins, 0);
  if (side) {
    const record = summary.latestSide;
    const caller = credited[side.bidder];
    const rows = credited.map(player => ({
      ...player, caller: player.seat === side.bidder,
      payout: side.outcome ? record?.payouts[player.id] : undefined,
    }));
    rows.sort((a, b) => (b.payout ?? 0) - (a.payout ?? 0) || b.wins - a.wins);
    return { rows, caller, remaining, number: record?.displayNumber ?? game.onlineSide?.displayNumber,
      pool: sideGamePayout(game.settlementConfig, side.bid).total };
  }

  const rows = credited.filter(player => player.id);
  for (const { id, name } of [...game.players, ...game.inactivePlayers]) {
    if (summary.scoredPlayerIds.includes(id) && !rows.some(row => row.id === id)) rows.push({ id, name });
  }
  for (const row of rows) {
    row.confirmed = summary.totalsPoints[row.id] ?? 0;
    // Don't display a missed bid until it is impossible, or add a posted deal twice.
    const locked = phase === "playing" && row.bid != null && highBidResult(row.bid, row.wins, remaining) !== null;
    row.deal = locked ? calcPoints(row.bid, row.wins) : saved?.points[row.id];
    row.points = locked ? (Math.round(row.confirmed * 10) + Math.round(row.deal * 10)) / 10 : row.confirmed;
  }
  const order = summary.settlement?.ranking ?? summary.tiePreviews?.split?.ranking;
  if (order) {
    const ranks = new Map(order.map(({ id }, index) => [id, index]));
    rows.sort((a, b) => (ranks.get(a.id) ?? Infinity) - (ranks.get(b.id) ?? Infinity));
  } else rows.sort((a, b) => b.points - a.points);
  const shared = summary.settlement?.winnerIds ?? summary.pendingTie.map(({ id }) => id);
  rows.forEach((row, i) => {
    row.rank = shared.includes(row.id) ? 1 : !order && i && rows[i - 1].points === row.points ? rows[i - 1].rank : i + 1;
  });
  return { rows, remaining, number: game.displayNumber ?? game.gameIndex };
}
