import { roomPath } from "../../../invitations.js";
import React, { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { nextDealerIdFor } from "../../../../../server/src/services/gameService.js";
import { editorStorageKey, request } from "../../../api.js";
import { SettingsFields } from "../../online/TableSettings.jsx";
import { readTableSettings } from "../../online/readTableSettings.js";
import { seatKey, tablePath } from "../../online/useTable.js";

function NextGame({ game, ownerId, busy, start, nextPlayerId, existingTable }) {
  const disclosure = useRef(null);
  const [mode, setMode] = useState(game.mode === "online" && !existingTable ? "online" : "manual");
  const members = [...game.players, ...game.inactivePlayers];
  const humans = members.filter((player) => !player.bot);
  const candidates = mode === "online" ? members : humans;
  const [seats, setSeats] = useState(() => {
    const bench = game.inactivePlayers.filter((player) => !player.bot);
    return game.players.map((player) => player.bot ? bench.shift()?.id ?? (mode === "manual" ? "" : player.id) : player.id);
  });
  const [dealer, setDealer] = useState(() => {
    const next = nextDealerIdFor(game);
    return Math.max(0, game.players.findIndex(player => player.id === next));
  });

  function changeMode(value) {
    setMode(value);
    if (value === "manual") {
      const bench = humans.filter((player) => !seats.includes(player.id));
      setSeats(seats.map((id) => members.find((player) => player.id === id)?.bot ? bench.shift()?.id ?? "" : id));
    }
  }

  function choose(value) {
    changeMode(value);
    disclosure.current.open = true;
    disclosure.current.scrollIntoView({ block: "nearest" });
  }

  function submit(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    let nextId = nextPlayerId ?? Math.max(...members.map(({ id }) => Number(id))) + 1;
    const players = seats.map((id, i) => id ? candidates.find((p) => p.id === id) :
      { id: String(nextId++), name: form.get("name" + i).trim() });
    start("group-next", { players, mode, hostId: ownerId ?? form.get("host"), dealerId: players[dealer].id,
      settings: readTableSettings(form) });
  }

  const names = new Map(candidates.map(({ id, name }) => [id, name]));
  return <>
    <div className="play-actions">
      {existingTable || <button onClick={() => choose("online")}>Play online</button>}
      <button className={existingTable ? undefined : "ledger-primary"} onClick={() => choose("manual")}>Play in person</button>
    </div>
    <details className="ledger-options next-game" data-manual-only={existingTable ? true : undefined} ref={disclosure}>
      <summary>{existingTable ? "In-person setup" : "Start a new game"}</summary>
      <form onSubmit={submit}>
        {existingTable ? <p className="ledger-note">Starting in person closes the online table. Scores, game logs and balances stay here.</p> :
          <fieldset><legend>Play mode</legend>{["online", "manual"].map((value) =>
          <label key={value}><input name="mode" type="radio" checked={mode === value} onChange={() => changeMode(value)} />
            {value === "online" ? "Online" : "In person"}</label>)}</fieldset>}
        <fieldset><legend>Seating order</legend>
          {seats.map((id, i) => <div key={i}>
            <label>Seat {i + 1}<select name={"seat" + i} value={id} onChange={(event) => {
              const value = event.target.value;
              setSeats(seats.map((previous, index) => index === i ? value : value && previous === value ? id : previous));
            }}>
              {candidates.map((m) => <option key={m.id} value={m.id}>{m.name} · #{m.id}</option>)}
              <option value="">Add new player…</option>
            </select></label>
            {!id && <label>New player in seat {i + 1}<input name={"name" + i} required maxLength={80} /></label>}
          </div>)}
          {seats.some((id) => candidates.some((player) => player.bot && player.id === id)) &&
            <p className="ledger-note">Bots count toward balances. You can exclude them when you settle up.</p>}
          <label>First dealer<select value={dealer} onChange={(event) => setDealer(Number(event.target.value))}>
            {seats.map((id, i) => <option key={i} value={i}>{names.get(id) ?? "Seat " + (i + 1)}</option>)}
          </select></label>
          {mode === "online" && (ownerId ? <p className="ledger-note">Host · {names.get(ownerId)}</p> :
            <label>Your seat<select name="host" defaultValue={seats[0]}>{humans.map((m) =>
              <option key={m.id} value={m.id}>{m.name} · #{m.id}</option>)}</select></label>)}
        </fieldset>
        <details className="setup-options"><summary>Rules &amp; payouts</summary>
          <SettingsFields currencyLocked online={mode === "online"} settings={{ ...game.settlementConfig, ...game.pace, ...game.tableOptions, currency: game.currency ?? "USD" }} />
        </details>
        <button className="ledger-primary" disabled={busy}>Create {mode === "online" ? "online" : "in-person"} game</button>
      </form>
    </details>
  </>;
}

export function TableEntry({ id, locked, phase, settled, onReturn }) {
  const [access, setAccess] = useState(null);
  const [notice, setNotice] = useState("");
  const [returning, setReturning] = useState(false);
  const navigate = useNavigate();
  const path = tablePath(id);
  const token = localStorage.getItem(seatKey(id));
  const lobby = phase === "lobby";
  const finished = phase === "finished" && settled;
  const embeddedReturn = Boolean(onReturn && !finished);
  useEffect(() => {
    if (!token || embeddedReturn) return;
    const controller = new AbortController();
    request(path, { token, signal: controller.signal }).then(setAccess).catch(() => {
      if (!controller.signal.aborted) setAccess({});
    });
    return () => controller.abort();
  }, [path, token, lobby, locked, finished, embeddedReturn]);

  async function prepareRematch() {
    setReturning(true);
    setNotice("");
    try {
      // The online host and ledger owner can be different people. Use
      // the host's seat and the same rematch command as the results page.
      const current = await request(path, { token });
      if (current.phase === "finished") await request(path + "/command", {
        token, key: crypto.randomUUID(), body: { revision: current.revision, action: "rematch" },
      });
      if (onReturn) onReturn();
      else navigate(roomPath("play", id));
    } catch (err) { setNotice(err.message); }
    finally { setReturning(false); }
  }

  async function resume() {
    setReturning(true);
    try {
      const current = await request(path, { token });
      setAccess(current);
      if (current.away) await request(path + "/command", {
        token, key: crypto.randomUUID(), body: { revision: current.revision, action: "return" },
      });
      if (current.seated || current.away) navigate(roomPath("play", id));
      else setNotice("This seat is no longer available.");
    } catch (err) { setNotice(err.message); }
    finally { setReturning(false); }
  }

  if (embeddedReturn) {
    return <button className="ledger-primary" onClick={onReturn}>{lobby ? "Open lobby" : "Return to game"}</button>;
  }
  if (token && !access) return <p role="status">Checking your seat…</p>;
  if (finished) return access?.host && access.seated ? <>
    <button className="ledger-primary" disabled={returning} onClick={prepareRematch}>Play online</button>
    {notice && <p role="alert">{notice}</p>}
  </> : null;
  if (access?.seated) return <Link className="ledger-primary" to={roomPath("play", id)}>{lobby ? "Open lobby" : "Return to game"}</Link>;
  if (access?.away) return <><button className="ledger-primary" disabled={returning} onClick={resume}>Return to game</button>
    {notice && <p role="alert">{notice}</p>}</>;
  if (locked || access?.blocked) return <p className="ledger-note">{locked
    ? "Table locked · You can still view the ledger." : access.blocked}</p>;
  return <>
    {lobby && <Link className="ledger-primary" to={roomPath("play", id)}>Join table</Link>}
    <Link className="ledger-primary" to={roomPath("play", id) + "?watch=1"}>Spectate game</Link>
    {notice && <p role="status">{notice}</p>}
  </>;
}

export default function PlayActions({ snapshot, editorKey, hostId, busy, command, openRound, onPlay, onBalances, onHistory, onReturn }) {
  const { game, summary, onlineTable, tableEnded, tablePhase, tableLocked, nextPlayerId } = snapshot;
  const navigate = useNavigate();
  const [notice, setNotice] = useState("");
  const finished = game.closedAt || game.settlementApplied || game.settlementSkipped || tableEnded;
  const online = game.mode === "online";
  const id = game.seriesId;
  const table = onlineTable && !tableEnded && <TableEntry key={String(tableLocked) + tablePhase}
    id={id} locked={tableLocked} phase={tablePhase} settled={finished} onReturn={onReturn} />;
  const canStart = editorKey && !summary.pendingTie?.length &&
    (!table || tablePhase === "finished" || snapshot.rematchLobby);

  async function start(action, payload) {
    setNotice("");
    try {
      await command(action, payload);
      onPlay();
      if (action === "open-online" || payload.mode === "online") {
        localStorage.setItem(seatKey(id), editorKey);
        navigate(roomPath("play", id));
      } else {
        localStorage.setItem(editorStorageKey(id), editorKey);
        if (onReturn) navigate(roomPath("ledger", id), { replace: true });
        else if (action === "start-in-person") {
          requestAnimationFrame(() => document.getElementById("deal-1")?.scrollIntoView({ block: "start" }));
        } else window.scrollTo(0, 0);
      }
    } catch (err) { setNotice(err.message); }
  }

  return <div className="ledger-play">
    {online && !onlineTable && !finished && editorKey && !summary.pendingTie?.length &&
      <p className="ledger-note">This backup contains recorded scores and completed deals. Private hands stay on the original table.
        To play here, <a href="#balances" onClick={onBalances}>end the current game under Balances</a> and choose a new game.</p>}
    {table && !(canStart && finished) && <div className="play-actions">{table}</div>}
    {finished && <div className="play-actions">
      <button onClick={onHistory}>View game results</button>
    </div>}
    {!online && !finished && !editorKey && <div className="play-actions">
      <a className="ledger-primary" href="#spectate">Spectate game</a>
    </div>}
    {!online && !finished && editorKey && <div className="play-actions">
      {game.canChooseMode ?
        <button className="ledger-primary" disabled={busy} onClick={() => start("start-in-person", {})}>Play in person</button>
        : <a className="ledger-primary" onClick={onPlay} href={openRound ? "#deal-" + openRound : "#resolve-game"}>Resume in person</a>}
      {canStart && game.canChooseMode && <button disabled={busy} onClick={() =>
        start("open-online", { settings: { ...game.settlementConfig, ...game.pace, ...game.tableOptions, currency: game.currency ?? "USD", minimumBid: game.minimumBid } })}>
        Play online
      </button>}
    </div>}
    {canStart && finished && <NextGame game={game} ownerId={hostId} nextPlayerId={nextPlayerId} existingTable={table}
      busy={busy} start={start} />}
    {notice && <p role="alert">{notice}</p>}
  </div>;
}
