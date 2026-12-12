import React from "react";
import { formatBalance } from "./ui.js";

export default function GameTotals({ summary, archived = false }) {
  const payouts = summary.regularPayouts ?? summary.gamePayouts;
  const leaders = summary.settlement?.ranking ?? [...summary.players, ...summary.inactivePlayers.filter(({ id }) =>
    summary.scoredPlayerIds?.includes(id) || payouts?.[id])]
    .sort((a, b) => (summary.totalsPoints[b.id] ?? 0) - (summary.totalsPoints[a.id] ?? 0));
  const projected = leaders.some(({ id }) => summary.projectedPoints?.[id] !== summary.totalsPoints[id]);
  return (
    <section className="online-panel match-game-totals" aria-label={archived ? "Historic game totals" : "Current game totals"}>
      <h2>{archived ? "Final Totals" : "Game totals"}</h2>
      <table className="online-scores">
        <thead><tr><th scope="col">Player</th><th scope="col">Points</th>
          {projected && <th scope="col">If call made</th>}<th scope="col">Net payout</th></tr></thead>
        <tbody>{leaders.map(({ id, name }, index) => <tr key={id}>
          <th scope="row">{summary.settlement && <span className="rank-number">
            {summary.settlement.winnerIds?.includes(id) ? 1 : index + 1} </span>}{name}</th>
          <td>{(summary.totalsPoints[id] ?? 0).toFixed(1)}</td>
          {projected && <td>{(summary.projectedPoints?.[id] ?? 0).toFixed(1)}</td>}
          <td>{formatBalance(payouts?.[id] ?? 0)}</td></tr>)}</tbody>
      </table>
      {summary.settlement?.tie && <p>First-place tie · {summary.settlement.tie === "split" ? "Winnings split" :
        "Awarded to " + leaders[0].name}</p>}
    </section>
  );
}

export function DealScores({ game }) {
  const rounds = Object.entries(game.roundData).filter(([, deal]) => deal.status);
  const names = new Map([...game.players, ...game.inactivePlayers].map(({ id, name }) => [id, name]));
  if (!rounds.length) return <p className="ledger-note">No regular bids recorded yet.</p>;
  return rounds.reverse().map(([round, result]) => (
    <details key={round} className="online-round-score">
      <summary>Deal {round} scores</summary>
      <p className="ledger-note">Dealer · {names.get(game.roundInfo[round].dealerId)}</p>
      {result.status === "AUTO_AWARDED" && <p>Auto-awarded</p>}
      <table className="online-scores">
        <thead><tr><th scope="col">Player</th><th scope="col">Bid</th><th scope="col">Won</th><th scope="col">Points</th></tr></thead>
        <tbody>
          {game.roundInfo[round].bidderOrder.map((id) => (
            <tr key={id}><th scope="row">{names.get(id)}</th><td>{result.bids[id]}</td>
              <td>{result.actuals[id] ?? "–"}</td><td>{result.points[id]?.toFixed(1) ?? "–"}</td></tr>
          ))}
        </tbody>
      </table>
    </details>
  ));
}
