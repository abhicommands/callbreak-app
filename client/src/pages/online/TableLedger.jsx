import React, { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import GamePage from "../game/GamePage.jsx";

// Present the ledger above the live room so its seat socket, turn clock and
// hand stay mounted. The modal makes background table controls inert.
export default function TableLedger({ tableId, onReturn, turn }) {
  const dialog = useRef(null);
  useEffect(() => {
    const element = dialog.current;
    element.showModal();
    return () => element.close();
  }, []);
  return createPortal(<dialog className="table-ledger" ref={dialog} aria-label="Table ledger" onCancel={onReturn}>
    <header className="table-ledger-bar">
      <button onClick={onReturn}><span aria-hidden="true">‹</span> Back to game</button>
      {turn && <strong role="status">Your turn</strong>}
    </header>
    <GamePage seriesId={tableId} onReturn={onReturn} />
  </dialog>, document.body);
}
