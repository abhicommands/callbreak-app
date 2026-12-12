import React, { useRef } from "react";
import { formatBalance } from "../game/components/ui.js";

function amount(value) {
  return value == null ? "–" : (value > 0 ? "+" : "") + formatBalance(value);
}

export function ScoreTable({ view, board }) {
  const { rows, number, remaining, caller, pool } = board;
  const { side, round, phase, scores } = view;
  const practice = scores.game.practice;
  const playingFor = rows.find(row => row.seat === view.seat && row.id !== view.seats[view.seat]?.id);
  const live = phase === "bidding" || phase === "playing";
  const showPayout = side && !practice;
  return <section className="score-sheet" aria-label={side ? "Side game standings" : "Game standings"}>
    <div className="score-kicker">Game {number} · {side ? side.bid + " bid" : "Deal " + round + " of 5"}
      {practice && " · Practice"}</div>
    <h2>{side ? "Side game" : "Leaderboard"}</h2>
    {side && <div className="caller-progress">
      <strong>{caller.name} · {caller.wins} of {side.bid} tricks</strong>
      <progress max={side.bid} value={Math.min(caller.wins, side.bid)} aria-label="Caller progress" />
      <span>{side.outcome === "WIN" ? "Call made" : side.outcome === "LOSS" ? "Call missed" :
        remaining + " tricks left"}{!practice && " · Pool " + formatBalance(pool)}</span>
    </div>}
    {playingFor && live && <p>This deal counts toward {playingFor.name}’s score.</p>}
    <table className="board-table">
      <thead><tr><th scope="col">Player</th><th scope="col">Bid</th><th scope="col">Won</th>
        {!side && <><th scope="col">Deal</th><th scope="col">Points</th></>}
        {showPayout && <th scope="col">Net</th>}</tr></thead>
      <tbody>{rows.map(player => <tr key={player.id} data-you={player.id === view.seats[view.seat]?.id || undefined}>
        <th scope="row">
          {!side && <span className="place">{player.rank}</span>}
          {player.name}
          {player.caller && <small>Caller</small>}
          {player.id === view.seats[view.seat]?.id && <small>You</small>}
        </th>
        <td>{player.bid ?? "–"}</td><td>{player.wins ?? "–"}</td>
        {!side && <><td>{amount(player.deal)}</td><td><strong>{player.points.toFixed(1)}</strong></td></>}
        {showPayout && <td><strong>{amount(player.payout)}</strong></td>}
      </tr>)}</tbody>
    </table>
    <p>{side ? practice ? "Practice only · No balance changes" : "Only this call counts toward the pool." :
      !live ? "Points include the completed deals in this game." :
      phase === "bidding" ? "Points from completed deals. Bids update as players call." :
      "Live points update when you reach your bid or can no longer make it."}</p>
  </section>;
}

export default function Leaderboard({ view, board }) {
  const dialog = useRef(null);
  return <>
    <button className="scores-button" aria-label="Scores" onClick={() => dialog.current.showModal()}>
      <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round">
        <path d="M6 4h12v4c0 5-2.8 8-6 8s-6-3-6-8ZM6 6H2c0 4 1 6 6 7m10-7h4c0 4-1 6-6 7m-4 3v4m-5 1h10" />
      </svg>Scores
    </button>
    <dialog className="live-board" ref={dialog} aria-label="Live scores"
      onClick={event => { if (event.target === dialog.current) dialog.current.close(); }}>
      <div>
        <button type="button" aria-label="Close scores" className="board-close" onClick={() => dialog.current.close()}>×</button>
        <ScoreTable view={view} board={board} />
        <button className="board-back" onClick={() => dialog.current.close()}>
          {["bidding", "playing"].includes(view.phase) && view.seat === view.turn && !view.pausedBy && !view.sleeping ? "Your turn · " : ""}Back to game
        </button>
      </div>
    </dialog>
  </>;
}
