import React, { useEffect, useState } from "react";
import { DECK, FINAL_CARD_INTERVAL_MS, TRICK_SWEEP_MS } from "../../../../server/src/services/callbreakCards.js";
import { Suit } from "./CardFace.jsx";
import touchButtonRef from "./touchButtonRef.js";

const suits = { S: "spades", H: "hearts", C: "clubs", D: "diamonds" };
const rows = Object.entries(suits).map(([suit, name]) => ({
  suit, name, cards: DECK.filter(card => card[0] === suit),
}));

// The forced last trick arrives together. Cross off its cards on the same
// clock as TrickSweep, including when someone reconnects during the reveal.
function usePlayedCards(view, serverOffset) {
  const final = view.lastTrick?.automatic ? view.lastTrick : null;
  const start = final ? final.completedAt + TRICK_SWEEP_MS : 0;
  const [through, setThrough] = useState(0);
  useEffect(() => {
    if (!start) return;
    const timers = final.plays.map((_, index) => {
      const at = start + index * FINAL_CARD_INTERVAL_MS;
      return setTimeout(() => setThrough(time => Math.max(time, at)), at - performance.now() - serverOffset);
    });
    return () => timers.forEach(clearTimeout);
  }, [start, final, serverOffset]);

  const played = new Set(view.playedCards);
  final?.plays.forEach(({ card }, index) => {
    if (start + index * FINAL_CARD_INTERVAL_MS <= Math.max(through, view.now)) played.add(card);
  });
  return played;
}

export default function CardCounter({ view, serverOffset }) {
  const [open, setOpen] = useState(false);
  const played = usePlayedCards(view, serverOffset);
  const left = DECK.length - played.size;

  useEffect(() => {
    if (!open) return;
    function dismiss(event) {
      // Bidding, playing a card and rotating into fullscreen keep the count in view.
      if (!event.target.closest(".counter-toggle,.card-counter,.match-hand,.match-bids,.expand-table,.pause-game")) {
        setOpen(false);
      }
    }
    function escape(event) {
      if (event.key === "Escape" && !document.querySelector("dialog[open]")) {
        event.stopPropagation();
        setOpen(false);
      }
    }
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);

  return <>
    <button type="button" ref={touchButtonRef} className="table-icon counter-toggle" aria-label="Card counter"
      title={`Card counter · ${left} left`} aria-expanded={open} aria-controls={open ? "card-counter" : undefined}
      aria-description={`${played.size} played, ${left} left`} onClick={() => setOpen(value => !value)}>
      <svg viewBox="0 0 32 32" aria-hidden="true">
        <path d="M5 23 2 7q-.4-2.5 2-3l10-2" />
        <rect x="8" y="6" width="21" height="24" rx="3" />
        <text x="18.5" y="22.5" textAnchor="middle" fill="currentColor" stroke="none">{left}</text>
      </svg>
    </button>
    {open && <section id="card-counter" className="notebook card-counter" aria-label="Card counter">
      <div className="counter-heading">
        <strong>Card counter</strong>
        <span role="status"><span>{played.size} played, </span>{left} left</span>
        <button type="button" ref={touchButtonRef} aria-label="Close counter" onClick={() => setOpen(false)}>×</button>
      </div>
      {rows.map(({ suit, name, cards }) => {
        const remaining = cards.filter(card => !played.has(card)).length;
        return <div key={suit} className="counter-suit" data-suit={suit} role="group" aria-label={`${name}, ${remaining} left`}>
          <Suit suit={suit} />
          {cards.map(card => {
            const rank = card.slice(1);
            const used = played.has(card);
            return <span className="counter-card" key={card} data-played={used || undefined} role="img"
              aria-label={`${rank} of ${name}, ${used ? "played" : "remaining"}`}>{rank}</span>;
          })}
          <strong aria-hidden="true">{remaining}</strong>
        </div>;
      })}
    </section>}
  </>;
}
