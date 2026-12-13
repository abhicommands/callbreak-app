import React, { useRef } from "react";
import { Suit } from "./CardFace.jsx";
import touchButtonRef from "./touchButtonRef.js";

const suits = { S: "♠", H: "♥", C: "♣", D: "♦" };
const ranks = ["A", "K", "Q", "J", "10", "9", "8", "7", "6", "5", "4", "3", "2"];

export default function CardCounter({ played }) {
  const dialog = useRef(null);
  const used = new Set(played);
  return <>
    <button ref={touchButtonRef} className="table-icon counter-toggle" aria-label="Card counter" onClick={() => dialog.current.showModal()}>
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <rect x="8" y="4" width="13" height="17" rx="2" />
        <path d="M5 18 1.7 5.7a2 2 0 0 1 1.4-2.4L10 1.5M11.5 12.5l3-4 3 4-3 4Z" />
      </svg>
    </button>
    <dialog className="card-counter" ref={dialog} aria-label="Card counter"
      onClick={event => { if (event.target === dialog.current) dialog.current.close(); }}>
      <div>
        <header><h2>Card counter</h2><span>{used.size} / 52 played</span>
          <button type="button" className="board-close" aria-label="Close counter" onClick={() => dialog.current.close()}>×</button>
        </header>
        {Object.entries(suits).map(([suit, symbol]) =>
          <div key={suit} className="counter-suit" data-suit={suit}>
            {ranks.map(rank => {
              const played = used.has(suit + rank);
              return <span className="counter-card" key={rank} data-played={played || undefined}
                aria-label={rank + symbol + (played ? " played" : " remaining")}>{rank}<Suit suit={suit} /></span>;
            })}
          </div>)}
      </div>
    </dialog>
  </>;
}
