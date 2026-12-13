export const suits = {
  S: ["♠", "spades"], H: ["♥", "hearts"], C: ["♣", "clubs"], D: ["♦", "diamonds"],
};

// Only recorded, public plays belong in this file. A seat's original bidder
// keeps its score even if a substitute played some of the cards.
export function gameLogExport(record) {
  const { game, summary } = record.ledger ?? {};
  const rounds = record.logs.map(({ round, players, tricks, wins, botDecisions, autoAward }) => {
    const deal = game?.roundData[round];
    const order = game?.roundInfo[round];
    return {
      round,
      ...(autoAward && { autoAward: true }),
      ...(botDecisions?.length && { botDecisions }),
      dealerId: order?.dealerId,
      bidderOrder: order?.bidderOrder,
      players: players.map(({ id, name, bot }, seat) => ({
        seat, id, name, bot: Boolean(bot), bid: (deal?.bids ?? record.bids)?.[id],
        wins: wins[seat], points: deal?.points?.[id],
      })),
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
