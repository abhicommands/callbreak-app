import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { REACTIONS } from "../../../../server/src/services/tableSettings.js";

export function ReactionMenu({ onChoose, player, mine }) {
  const dialog = useRef(null);
  const recipient = mine ? "yourself" : player.name;
  return <>
    <button type="button" className="react-toggle" aria-label={"React to " + recipient}
      onClick={() => dialog.current.showModal()}>
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <circle cx="12" cy="12" r="10" fill="currentColor" />
        <path d="M8.5 9v1m7-1v1m-8 4q4.5 6 9 0" fill="none" stroke="#332407" strokeWidth="2" strokeLinecap="round" />
      </svg>
    </button>
    <dialog ref={dialog} className="reactions" aria-label={"Send a reaction to " + recipient}
      onClick={event => { if (event.target === dialog.current) dialog.current.close(); }}>
      <div>
        <header><strong>{player.name}</strong>
          <button type="button" aria-label="Close reactions" onClick={() => dialog.current.close()}>×</button>
        </header>
        <div>{REACTIONS.map(value => <button key={value} onClick={() => {
          dialog.current.close();
          onChoose(value);
        }}>{value}</button>)}</div>
      </div>
    </dialog>
  </>;
}

export function Reaction({ from, to, reaction, serverOffset }) {
  const element = useRef(null);
  const [age] = useState(() => Math.max(0, performance.now() + serverOffset - reaction.at));
  const [visible, setVisible] = useState(age < 2500);
  useEffect(() => {
    const timer = setTimeout(() => setVisible(false), Math.max(0, 2500 - age));
    return () => clearTimeout(timer);
  }, [age]);

  useLayoutEffect(() => {
    const bubble = element.current;
    if (!bubble || !bubble.animate || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const source = bubble.closest(".card-felt")?.querySelector(`[data-player-id="${from}"] .seat-avatar`);
    if (!source) return;
    const start = source.getBoundingClientRect();
    const end = bubble.getBoundingClientRect();
    const x = start.left + start.width / 2 - end.left - end.width / 2;
    const y = start.top + start.height / 2 - end.top - end.height / 2;
    const flight = bubble.animate([
      { transform: `translate3d(${x}px,${y}px,0) scale(.45)`, opacity: .2 },
      { transform: `translate3d(${x * .5}px,${y * .5 - 34}px,0) scale(1.15) rotate(-12deg)`, opacity: 1, offset: .16 },
      { transform: "translate3d(0,0,0) scale(1.25) rotate(8deg)", offset: .29 },
      { transform: "scale(1)", offset: .36 },
      { transform: "scale(1)", opacity: 1, offset: .76 },
      { transform: "scale(.85) translateY(-8px)", opacity: 0 },
    ], { duration: 2500, delay: -age, fill: "both" });
    return () => flight.cancel();
  }, [age, from, to]);
  return visible && <span ref={element} className="reaction-bubble" role="status"
    data-from={from} data-to={to}>{reaction.value}</span>;
}
