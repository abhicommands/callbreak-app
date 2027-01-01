import React, { useRef } from "react";
import { Suit } from "./CardFace.jsx";
import touchButtonRef from "./touchButtonRef.js";

const suits = { C: "clubs", D: "diamonds", H: "hearts", S: "spades" };

export function PlayedCards({ view }) {
  const dialog = useRef(null);
  const tricks = view.publicTricks ?? [];
  const history = view.trick?.length ? [...tricks, { plays: view.trick }] : tricks;
  return <>
    <button type="button" className="show-plays" ref={touchButtonRef} aria-haspopup="dialog"
      onClick={() => dialog.current.showModal()}>Played cards</button>
    <dialog className="trick-history" aria-label="Played cards" ref={dialog}
      onClick={event => { if (event.target === dialog.current) dialog.current.close(); }}>
      <header>
        <h2>Played cards</h2>
        <button className="board-close" aria-label="Close played cards" onClick={() => dialog.current.close()}>×</button>
      </header>
      {!history.length ? <p>Cards will appear here as they’re played.</p> : <>
        <p>Newest trick first. Green marks the winner.</p>
        <ol reversed>
          {[...history].reverse().map(({ plays, winner }, index) => (
            <li key={history.length - index}>
              <span>{history.length - index}</span>
              {plays.map(({ seat, name, card }) => {
                const player = name ?? view.seats[seat]?.name;
                const suit = card[0], rank = card.slice(1);
                return <div key={seat} data-won={winner === seat || undefined}
                  aria-label={`${player}, ${rank} of ${suits[suit]}${winner === seat ? ", winner" : ""}`}>
                  <span data-suit={suit}>{rank}<Suit suit={suit} /></span>
                  <small title={player}>{player}</small>
                </div>;
              })}
            </li>
          ))}
        </ol>
      </>}
    </dialog>
  </>;
}

export function SpectatorBar({ view }) {
  return <section className="spectator-bar" aria-label="Spectating">
    <strong>Spectating</strong>
    <PlayedCards view={view} />
  </section>;
}

export function SpectatorControls({ view, command, ready }) {
  return <section className="online-panel spectator-controls">
    <h2>{view.phase === "lobby" ? "Spectating" : "Spectator settings"}</h2>
    <p>The host can move you into a seat. Until then, you can follow the cards played on the table.</p>
    <button className="online-secondary" disabled={!ready} onClick={() => command("leave")}>Stop spectating</button>
  </section>;
}
