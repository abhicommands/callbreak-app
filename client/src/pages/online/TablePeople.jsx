import React, { useState } from "react";
import useSeatDrag from "./useSeatDrag.js";
import "./tablePeople.css";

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

const positions = [0, 1, 2, 3];
const open = player => !player || player.vacant;
const present = player => player.online && !player.bot && !player.left;

function status(player, self) {
  if (open(player)) return "Available";
  if (self) return "You · Host";
  if (player.bot) return "Bot";
  if (player.left) return "Away";
  return player.online ? "Online" : player.reserved ? "Reserved" : "Waiting";
}

function Grip({ person, targets, drag, ready }) {
  if (!targets.length) return null;
  return <button className="seat-grip" disabled={!ready} aria-label={`Drag ${person.name} to move`}
    {...drag(person, targets)}>
    <svg width="14" height="22" viewBox="0 0 14 22" fill="currentColor" aria-hidden="true">
      {[4, 11, 18].map(y => <g key={y}><circle cx="4" cy={y} r="1.7"/><circle cx="10" cy={y} r="1.7"/></g>)}
    </svg>
  </button>;
}

export function TablePeople({ view, ready, command }) {
  const [selection, setSelection] = useState(null);
  const order = view.seatOrder ?? positions;
  const players = view.seats.map((p, seat) => open(p) ? null : { ...p, seat, key: "p" + p.id });
  const watchers = (view.spectators ?? []).map(p => ({ ...p, key: "w" + p.id }));
  const chosen = [...players, ...watchers].find(p => p?.key === selection);
  const between = ["lobby", "finished", "between", "side-result"].includes(view.phase);
  const canDeal = ["lobby", "finished"].includes(view.phase);
  const full = players.every(p => p?.reserved);
  const dealer = view.nextDealerId == null ? -1 : order.findIndex(i => players[i]?.id === view.nextDealerId);
  const signature = JSON.stringify([view.phase, view.locked, view.seat, order,
    [...players, ...watchers].map(p => p && [p.key, p.online, p.left, p.seatLimit])]);

  function select(person) {
    setSelection(chosen?.key === person.key ? null : person.key);
  }

  function targets(person) {
    if (!person) return [];
    if (person.seat == null) {
      if (!person.online || view.locked) return [];
      return positions.filter(i => i !== view.seat && (person.seatLimit == null || person.seatLimit === i)).map(String);
    }
    const list = between ? positions.filter(i => i !== person.seat).map(String) : [];
    if (!view.locked && person.seat !== view.seat && present(person)) list.push("watch");
    return list;
  }

  function move(person, destination) {
    if (!ready || !targets(person).includes(destination)) return;
    if (destination === "watch") {
      if (!window.confirm(`Move ${person.name} to spectators? Their seat will need a replacement.`)) return;
      command("spectate", { target: person.seat });
    } else if (person.seat != null) {
      command("swap", { target: person.seat, value: Number(destination) });
    } else {
      const target = Number(destination);
      const occupant = players[target];
      if (occupant && !occupant.left) {
        const credit = !between && occupant.bid != null ? ` This deal still counts for ${occupant.bidderName ?? occupant.name}.` : "";
        const replacement = occupant.bot ? "The bot will leave." : present(occupant) ? `${occupant.name} will spectate.` : "Their reservation will end.";
        if (!window.confirm(`Give ${occupant.name}’s seat to ${person.name}? ${replacement}${credit}`)) return;
      }
      command("approve", { requestId: person.id, target, replace: true });
    }
    setSelection(null);
  }

  const { board, handle } = useSeatDrag(signature, move, select);
  const available = targets(chosen);
  function toggleLock() {
    if (view.locked || !watchers.length || window.confirm("Lock the table? Spectators will lose access immediately. Only the four seated sessions can return.")) {
      command("lock", { value: !view.locked });
    }
  }
  const tip = chosen?.seatLimit != null
    ? available.length ? "Only the seat they’ve seen is available this deal." : "They’ve seen the host’s hand. Wait for the next deal."
    : between ? "Drag the dots or tap a name to move a player." : "Tap a name to manage it. Seats can swap between deals.";
  return <div ref={board} className="table-people">
    <div className="seat-tools">
      {canDeal ? <label>First dealer
        <select value={dealer < 0 ? "" : view.nextDealerId} disabled={!ready}
          onChange={event => command("dealer", { value: event.target.value })}>
          <option value="">Automatic draw</option>
          {order.map(i => players[i] && <option key={players[i].id} value={players[i].id}>{players[i].name}</option>)}
        </select>
      </label> : <strong>Players</strong>}
      {view.phase === "lobby" && <button className="online-secondary shuffle-seats" disabled={!ready || !full}
        onClick={() => { setSelection(null); command("shuffle"); }}>
        <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2"
          strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M3 6h2c6 0 7 12 13 12h3m-3-3 3 3-3 3M3 18h2c2 0 3.6-1.6 5-3.6M14 9.6C15.4 7.6 17 6 18 6h3m-3-3 3 3-3 3" />
        </svg>
        Shuffle seats
      </button>}
      <button className="online-secondary" disabled={!ready || (!view.locked && !full)}
        onClick={toggleLock}>{view.locked ? "Unlock table" : "Lock table"}</button>
    </div>
    <p className="seat-tip" role="status">{view.locked ? "Only seated players may return. The ledger stays public." : tip}</p>
    <div className="seat-board">
      <ol aria-label="Seating order">
        {order.map((seat, index) => {
          const player = players[seat];
          const name = player?.name ?? "Open seat";
          const active = player && chosen?.key === player.key;
          const accepts = available.includes(String(seat));
          const action = !accepts ? null : chosen.seat == null ? `Seat ${chosen.name} here` : player ? `Swap with ${name}` : `Move to seat ${index + 1}`;
          return <li key={player?.key ?? "empty" + seat} data-person={player?.key} data-seat={seat} data-drop={seat}
            data-open={!player || undefined} data-accept={accepts || undefined} data-active={active || undefined}>
            <button className="seat-person" aria-pressed={Boolean(active)} disabled={!ready || (!player && !accepts)}
              aria-label={action ?? (player ? "Manage " + name : "Open seat " + (index + 1))}
              onClick={() => accepts ? move(chosen, String(seat)) : select(player)}>
              <span className="seat-caption"><i>{index + 1}</i>{dealer === index && canDeal ? "Dealer" : status(player, seat === view.seat)}</span>
              <strong>{name}</strong>
              {action && <small>{chosen.seat == null ? "Seat here" : player ? "Swap" : "Move here"}</small>}
            </button>
            {player && <Grip person={player} targets={targets(player)} drag={handle} ready={ready} />}
          </li>;
        })}
      </ol>
      {!view.locked && <div className="watch-zone" data-drop="watch" data-accept={available.includes("watch") || undefined}>
        <h3>Spectators <span>{watchers.length}</span></h3>
        {!watchers.length && <p>{players.some(p => targets(p).includes("watch")) ? "Drop a player here to watch" : "No spectators yet"}</p>}
        {watchers.map(person => <div className="watch-person" key={person.key} data-person={person.key}
          data-active={chosen?.key === person.key || undefined}>
          <button className="seat-person" disabled={!ready} aria-label={"Manage " + person.name}
            aria-pressed={chosen?.key === person.key} onClick={() => select(person)}>
            <strong>{person.name}</strong><small>{person.online ? "Watching" : "Offline"}</small>
          </button>
          <Grip person={person} targets={targets(person)} drag={handle} ready={ready} />
        </div>)}
      </div>}
    </div>
    {chosen && <div className="seat-actions">
      <div><strong>{chosen.name}</strong><button className="online-secondary" onClick={() => setSelection(null)}>Done</button></div>
      <div className="person-actions">
        {chosen.seat === view.seat && <p>Make another player host before you switch to spectating.</p>}
        {chosen.seat != null && chosen.seat !== view.seat && present(chosen) && <>
          <button disabled={!ready} onClick={() => {
            if (window.confirm(`Make ${chosen.name} the host? Ledger ownership stays the same.`)) {
              command("transfer-host", { target: chosen.seat });
            }
          }}>Make host</button>
          {available.includes("watch") && <button className="online-secondary" disabled={!ready}
            onClick={() => move(chosen, "watch")}>Move to spectators</button>}
        </>}
        {chosen.seat !== view.seat && <Moderate target={chosen.seat ?? chosen.id}
          name={chosen.name} bot={chosen.bot || (chosen.seat != null && !chosen.reserved && !chosen.left)}
          ready={ready} command={command} />}
      </div>
    </div>}
    {full && canDeal && dealer >= 0 && (view.seatOrder || view.hasLedger) &&
      <p className="opening-seat">{players[order[(dealer + 1) % 4]].name} opens the bidding.</p>}
    {!full && <p>{view.phase === "lobby" ? "Reserve all four seats to shuffle or lock the table." : "Reserve all four seats to lock the table."}</p>}
    {view.bans?.length > 0 && <>
      <h3>Banned</h3>
      {view.bans.map(person => <div className="person-row ban-row" key={person.id}>
        <strong>{person.name}</strong>
        <button className="online-secondary" disabled={!ready} onClick={() => command("unban", { target: person.id })}>Unban</button>
      </div>)}
    </>}
  </div>;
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
