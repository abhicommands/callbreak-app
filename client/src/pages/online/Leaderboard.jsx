import React, { useRef } from "react";
import Scorecard, { CallScorecard } from "../game/components/Scorecard.jsx";
import touchButtonRef from "./touchButtonRef.js";

export function ScoreTable({ view, board }) {
  if (view.side) return <CallScorecard players={[...board.rows].sort((a, b) => a.seat - b.seat)}
    caller={board.caller} outcome={view.side.outcome} />;
  return <Scorecard game={view.scores.game} summary={view.scores.summary} board={board} round={view.round} />;
}

export default function Leaderboard({ view, board, tableId }) {
  const dialog = useRef(null);
  return <>
    <button ref={touchButtonRef} type="button" className="scores-button" aria-label="Scores" aria-haspopup="dialog"
      onClick={() => dialog.current.showModal()}>
      <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round">
        <path d="M6 4h12v4c0 5-2.8 8-6 8s-6-3-6-8ZM6 6H2c0 4 1 6 6 7m10-7h4c0 4-1 6-6 7m-4 3v4m-5 1h10" />
      </svg>Scores
    </button>
    <dialog className="live-board" ref={dialog} aria-label="Live scores"
      onClick={event => { if (event.target === dialog.current) dialog.current.close(); }}>
      <div>
        <button type="button" aria-label="Close scores" className="board-close" onClick={() => dialog.current.close()}>×</button>
        <a className="board-ledger" href={`/ledger/${tableId}`} target="_blank" rel="noopener noreferrer"
          title="Open ledger in a new tab">
          Go to ledger
          <svg width="15" height="15" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor"
            strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M14 4h6v6M20 4 9 15M10 5H5a1 1 0 0 0-1 1v13a1 1 0 0 0 1 1h13a1 1 0 0 0 1-1v-5" />
          </svg>
        </a>
        <ScoreTable view={view} board={board} />
      </div>
    </dialog>
  </>;
}
