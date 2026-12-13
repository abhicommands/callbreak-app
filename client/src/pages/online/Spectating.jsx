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

function watchStatus(watch) {
  if (watch.status === "pending") return `Waiting for ${watch.name}`;
  if (watch.status === "approved") return `${watch.name} is sharing`;
  if (watch.status === "denied") return `${watch.name} declined`;
  return `${watch.name} stopped sharing`;
}

export function SpectatorBar({ view, openMenu }) {
  return <section className="spectator-bar" aria-label="Spectating">
    <div>
      <strong>Spectating</strong>
      {view.watch && <small role="status">{watchStatus(view.watch)}</small>}
    </div>
    <PlayedCards view={view} />
    {view.canRequestHand && !view.watch && (
      <button className="request-hand" type="button" onClick={openMenu}>Request hand</button>
    )}
  </section>;
}

export function SpectatorControls({ view, command, ready }) {
  const players = view.seats.filter(player => player && !player.bot && !player.left && player.online);
  const active = view.phase === "playing" || view.phase === "bidding";
  const watch = view.watch;
  return <section className="online-panel spectator-controls">
    <h2>{view.phase === "lobby" ? "Spectating" : "Spectator settings"}</h2>
    {watch ? <>
      <p role="status">{watch.status === "pending" ? `Request sent to ${watch.name}` : watchStatus(watch)}.</p>
      <p>You can choose another player when the next game starts.</p>
    </> : active && view.canRequestHand && players.length ? (
      <form onSubmit={event => {
        event.preventDefault();
        const target = new FormData(event.currentTarget).get("player");
        if (target) command("request-hand", { target });
      }}>
        <p>Choose one player for this game. Even if they decline, you can’t ask someone else until the next game.</p>
        <label>Player to watch
          <select name="player" required defaultValue="">
            <option value="" disabled>Choose a player</option>
            {players.map(player => <option value={player.id} key={player.id}>{player.name}</option>)}
          </select>
        </label>
        <button disabled={!ready}>Request hand</button>
      </form>
    ) : <p>{view.phase === "lobby" ? "The host can move you into a seat. Watch here when the game starts."
      : active && !players.length ? "Only connected players can share their hands."
        : active ? "You can ask to see a hand next deal." : "The host can move you into a seat."}</p>}
    <button className="online-secondary" disabled={!ready} onClick={() => command("leave")}>Stop spectating</button>
  </section>;
}
