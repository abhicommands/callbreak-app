import React, { useState } from "react";
import { formatBalance } from "./ui.js";

export default function TieSettlement({ players, previews, roster, ready, onSettle }) {
  const [winner, setWinner] = useState("");
  const chosen = previews?.[winner];
  return (
    <section aria-label="Settle first-place tie" className="tie-settlement">
      <h3>First-place tie</h3>
      <p>{players.map(({ name }) => name).join(", ")} · {players[0].total.toFixed(1)} points</p>
      {onSettle && <div className="tie-actions">
        <label>Choose a winner
          <select value={winner} onChange={(event) => setWinner(event.target.value)}>
            <option value="">Select player</option>
            {players.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
          </select>
        </label>
        {previews?.split && <table className="online-scores" aria-live="polite">
          <caption>Payout preview</caption>
          <thead><tr><th scope="col">Player</th><th scope="col">Split</th>
            {chosen && <th scope="col">Selected winner</th>}</tr></thead>
          <tbody>{(roster ?? previews.split.ranking).map(({ id, name }) => <tr key={id}>
            <th scope="row">{name}</th>
            <td>{formatBalance(previews.split.perPlayerDelta[id])}</td>
            {chosen && <td>{formatBalance(chosen.perPlayerDelta[id])}</td>}
          </tr>)}</tbody>
        </table>}
        <button type="button" disabled={!ready || !winner} onClick={() => onSettle({ winnerId: winner })}>
          Award to selected player
        </button>
        <button type="button" disabled={!ready} onClick={() => onSettle({ splitTie: true })}>Keep tie and split winnings</button>
      </div>}
    </section>
  );
}
