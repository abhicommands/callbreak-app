import React, { useEffect, useRef } from "react";
import Scorecard, { CallScorecard } from "../game/components/Scorecard.jsx";

export function ScoreTable({ view, board }) {
  if (view.side) return <CallScorecard players={[...board.rows].sort((a, b) => a.seat - b.seat)}
    caller={board.caller} outcome={view.side.outcome} />;
  return <Scorecard game={view.scores.game} summary={view.scores.summary} board={board} round={view.round} />;
}

export default function Leaderboard({ view, board }) {
  const dialog = useRef(null);
  const trigger = useRef(null);

  useEffect(() => {
    const button = trigger.current;
    function openOnTouch(event) {
      // After a swipe the browser can omit the compatibility click. Handle a
      // completed tap here and suppress the second click on the new backdrop.
      if (event.touches.length || event.changedTouches.length !== 1) return;
      const { clientX, clientY } = event.changedTouches[0];
      if (!button.contains(document.elementFromPoint(clientX, clientY))) return;
      event.preventDefault();
      dialog.current.showModal();
    }
    button.addEventListener("touchend", openOnTouch, { passive: false });
    return () => button.removeEventListener("touchend", openOnTouch);
  }, []);

  return <>
    <button ref={trigger} type="button" className="scores-button" aria-label="Scores" aria-haspopup="dialog"
      onClick={() => dialog.current.showModal()}>
      <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round">
        <path d="M6 4h12v4c0 5-2.8 8-6 8s-6-3-6-8ZM6 6H2c0 4 1 6 6 7m10-7h4c0 4-1 6-6 7m-4 3v4m-5 1h10" />
      </svg>Scores
    </button>
    <dialog className="live-board" ref={dialog} aria-label="Live scores"
      onClick={event => { if (event.target === dialog.current) dialog.current.close(); }}>
      <div>
        <button type="button" aria-label="Close scores" className="board-close" onClick={() => dialog.current.close()}>×</button>
        <ScoreTable view={view} board={board} />
      </div>
    </dialog>
  </>;
}
