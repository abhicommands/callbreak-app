export const suits = {
  S: ["♠", "spades"], H: ["♥", "hearts"], C: ["♣", "clubs"], D: ["♦", "diamonds"],
};

// Side games carry their own bids. The bidder keeps the seat's score even
// if a substitute played some of the cards. Both views use this same row.
export function logPlayers(record, log) {
  const deal = record.ledger?.game.roundData[log.round];
  const bids = deal?.bids ?? record.bids;
  return log.players.map(({ id, name, bot }, seat) => ({
    seat, id, name, bot: Boolean(bot), bid: bids?.[id],
    wins: log.autoAward ? null : log.wins[seat], points: deal?.points?.[id],
  }));
}

// Only recorded, public plays belong in this file.
export function gameLogExport(record) {
  const { game, summary } = record.ledger ?? {};
  const rounds = record.logs.map(log => {
    const { round, tricks, botDecisions, autoAward } = log;
    const order = game?.roundInfo[round] ?? record;
    return {
      round,
      ...(autoAward && { autoAward: true }),
      ...(botDecisions?.length && { botDecisions }),
      dealerId: order.dealerId,
      bidderOrder: order.bidderOrder,
      players: logPlayers(record, log),
      tricks: tricks.map(({ plays, winner }, index) => ({
        number: index + 1,
        winnerSeat: winner,
        winnerId: plays.find(play => play.seat === winner).id,
        plays: plays.map(({ seat, id, name, card }) => ({
          seat, id, name, card, rank: card.slice(1), suit: suits[card[0]][1],
        })),
      })),
    };
  });
  const ids = new Set(rounds.flatMap(round => round.players.map(player => player.id)));
  return {
    format: "callbreak-game-log", version: 1,
    gameNumber: record.displayNumber ?? record.gameIndex,
    gameType: record.gameType, practice: record.practice, status: record.status,
    startedAt: new Date(record.createdAt).toISOString(),
    trump: "spades",
    ...(game ? {
      totals: Object.fromEntries([...ids].map(id => [id, summary.totalsPoints[id]])),
      winnerIds: summary.settlement?.winnerIds,
    } : {
      callerId: record.bidderId, target: record.bid, outcome: record.outcome, interruptedRound: record.round,
    }),
    rounds,
  };
}
