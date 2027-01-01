import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import GamePage from "../game/GamePage.jsx";

// Present the ledger above the live room so its seat socket, turn clock and
// hand stay mounted. The modal makes background table controls inert.
export default function TableLedger({ tableId, onReturn, turn, phase, gameIndex }) {
  const dialog = useRef(null);
  const [opened] = useState({ phase, gameIndex });
  const lobby = phase === "lobby";
  const finished = phase === "finished" || phase === "ended";
  const started = !lobby && !finished && (opened.phase === "lobby" || gameIndex !== opened.gameIndex);
  useEffect(() => {
    const element = dialog.current;
    element.showModal();
    return () => element.close();
  }, []);
  return createPortal(<dialog className="table-ledger" ref={dialog} aria-label="Table ledger" onCancel={onReturn}>
    <header className="table-ledger-bar">
      <button onClick={onReturn}><span aria-hidden="true">‹</span>
        {finished ? "Back to results" : lobby ? "Back to lobby" : "Back to game"}
      </button>
      {(turn || started) && <strong role="status">{turn ? "Your turn" : "Game started"}</strong>}
    </header>
    <GamePage seriesId={tableId} onReturn={onReturn} />
  </dialog>, document.body);
}
