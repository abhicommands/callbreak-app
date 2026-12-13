import React, { useState } from "react";

function Moderate({ target, name, bot, ready, command }) {
  function remove(action) {
    const question = action === "ban"
      ? `Ban ${name} from this table? Their browser and name will be blocked until you lift the ban. The ledger stays public.`
      : `Kick ${name} from this table? They can ask to join again.`;
    if (window.confirm(question)) command(action, { target });
  }

  return <>
    <button className="online-secondary" disabled={!ready} onClick={() => remove("kick")}>Kick</button>
    {!bot && <button className="online-danger" disabled={!ready} onClick={() => remove("ban")}>Ban</button>}
  </>;
}

function GuestActions({ player, seat, ready, command, locked }) {
  const present = player.online && !player.left;
  return <details className="person-row">
    <summary aria-label={`Manage ${player.name}`}>
      <strong>{player.name}</strong>
      <small>{player.bot ? "Bot" : player.left ? "Away" : player.online ? "Playing" : "Offline"}</small>
    </summary>
    <div className="person-actions">
      {!player.bot && present && <>
        <button disabled={!ready} onClick={() => {
          if (window.confirm(`Make ${player.name} the host? Ledger ownership stays the same.`)) {
            command("transfer-host", { target: seat });
          }
        }}>Make host</button>
        {!locked && <button className="online-secondary" disabled={!ready} onClick={() => {
          if (window.confirm(`Move ${player.name} to spectators? Their seat will need a replacement.`)) {
            command("spectate", { target: seat });
          }
        }}>Move to spectators</button>}
      </>}
      <Moderate target={seat} name={player.name} bot={player.bot} ready={ready} command={command} />
    </div>
  </details>;
}

function SpectatorActions({ person, view, ready, command }) {
  const [choice, setChoice] = useState("");
  const options = view.seats.map((_, seat) => seat).filter(seat =>
    seat !== view.seat && (person.seatLimit == null || seat === person.seatLimit));
  const valid = choice !== "" && options.includes(Number(choice));
  const occupant = valid && view.seats[Number(choice)];
  function assign() {
    if (!valid) return;
    if (occupant && !occupant.left) {
      const credit = (view.phase === "playing" || view.phase === "bidding") && occupant.bid != null
        ? ` This deal still counts for ${occupant.bidderName ?? occupant.name}.` : "";
      const replacement = occupant.bot ? "The bot will leave." : `${occupant.name} will spectate.`;
      if (!window.confirm(`Give ${occupant.name}’s seat to ${person.name}? ${replacement}${credit}`)) return;
    }
    command("approve", { requestId: person.id, target: Number(choice), replace: true });
  }

  return <details className="person-row">
    <summary aria-label={`Manage ${person.name}`}>
      <strong>{person.name}</strong>
      <small>{person.online ? "Watching" : "Offline"}</small>
    </summary>
    {person.online && <>
      {person.seatLimit != null && <p>{options.length ? "Only the seat they’ve seen is available to them this deal." :
        "They’ve seen the host’s hand. Wait until the next deal to seat them."}</p>}
      {options.length > 0 && <div className="assign-seat">
        <label>Guest seat
          <select value={valid ? choice : ""} onChange={event => setChoice(event.target.value)}>
            <option value="">Choose a seat</option>
            {options.map(seat => <option key={seat} value={seat}>
              {view.seats[seat]?.left || !view.seats[seat] ? `Empty seat ${seat + 1}` : view.seats[seat].name}
            </option>)}
          </select>
        </label>
        <button disabled={!ready || !valid} onClick={assign}>Assign as new player</button>
      </div>}
    </>}
    <div className="person-actions">
      <Moderate target={person.id} name={person.name} ready={ready} command={command} />
    </div>
  </details>;
}

export function TablePeople({ view, ready, command }) {
  const reserved = view.seats.every(player => player?.reserved);
  const spectators = view.spectators ?? [];
  function toggleLock() {
    if (view.locked || !spectators.length || window.confirm("Lock the table? Spectators will lose access immediately. Only the four seated sessions can return.")) {
      command("lock", { value: !view.locked });
    }
  }

  return <details className="online-panel table-controls table-people">
    <summary><span>Players &amp; spectators</span>{spectators.length > 0 &&
      <span className="watch-count" aria-label={`${spectators.length} watching`}>{spectators.length}</span>}</summary>
    <div className="lock-tools">
      <button className="online-secondary" disabled={!ready || (!view.locked && !reserved)}
        onClick={toggleLock}>{view.locked ? "Unlock table" : "Lock table"}</button>
      <p>{view.locked ? "Seated sessions only. The ledger stays public."
        : reserved ? "Lock to keep out new players and spectators." : "Reserve all four seats to lock."}</p>
    </div>
    {spectators.length > 0 && <>
      <h3>Spectators</h3>
      {spectators.map(person => <SpectatorActions key={person.id} person={person}
        view={view} ready={ready} command={command} />)}
    </>}
    <h3>Players</h3>
    <p>Make another player host before you switch to spectating.</p>
    {view.seats.map((player, seat) => seat !== view.seat && player && !player.vacant && <GuestActions key={player.id}
      player={player} seat={seat} locked={view.locked} ready={ready} command={command} />)}
    {view.bans?.length > 0 && <>
      <h3>Banned</h3>
      {view.bans.map(person => <div className="person-row ban-row" key={person.id}>
        <strong>{person.name}</strong>
        <button className="online-secondary" disabled={!ready} onClick={() => command("unban", { target: person.id })}>Unban</button>
      </div>)}
    </>}
  </details>;
}

export function HandRequests({ requests, ready, command }) {
  if (!requests?.length) return null;
  return <section className="online-panel hand-requests">
    <h2>Hand sharing</h2>
    {requests.map(person => {
      const answer = value => command("answer-hand", { requestId: person.id, value });
      return <div key={person.id} className="person-row">
        {person.status === "approved" ? <>
          <p><strong>{person.name}</strong> can see your hand.</p>
          <button className="online-secondary" disabled={!ready} onClick={() => answer("revoke")}>Stop sharing</button>
        </> : <>
          <p><strong>{person.name}</strong> wants to see your hand for this game. You can stop sharing at any time.</p>
          <div className="person-actions">
            <button disabled={!ready} onClick={() => answer("approve")}>Allow</button>
            <button className="online-secondary" disabled={!ready} onClick={() => answer("deny")}>Deny</button>
          </div>
        </>}
      </div>;
    })}
  </section>;
}
