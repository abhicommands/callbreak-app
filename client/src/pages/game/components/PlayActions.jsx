import React, { useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { editorStorageKey, recoveryStorageKey } from "../../../api.js";
import { SettingsFields } from "../../online/TableSettings.jsx";
import { readTableSettings } from "../../online/readTableSettings.js";
import { hostKey, seatKey } from "../../online/useTable.js";

function NextGame({ game, ownerId, busy, start, nextPlayerId }) {
  const disclosure = useRef(null);
  const [mode, setMode] = useState(game.mode === "online" ? "online" : "manual");
  const members = [...game.players, ...game.inactivePlayers];
  const humans = members.filter((player) => !player.bot);
  const candidates = mode === "online" ? members : humans;
  const [seats, setSeats] = useState(() => {
    const bench = game.inactivePlayers.filter((player) => !player.bot);
    return game.players.map((player) => player.bot ? bench.shift()?.id ?? player.id : player.id);
  });
  const [dealer, setDealer] = useState(() => {
    const next = game.lastSettlementResult?.ranking.at(-1)?.id ?? game.roundInfo[1].dealerId;
    return Math.max(0, seats.indexOf(next));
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
      <button className="ledger-primary" onClick={() => choose("manual")}>Play in person</button>
      <button onClick={() => choose("online")}>Play online</button>
    </div>
    <details className="ledger-options next-game" ref={disclosure}>
      <summary>Start a new game</summary>
      <form onSubmit={submit}>
        <fieldset><legend>Play mode</legend>{["online", "manual"].map((value) =>
          <label key={value}><input name="mode" type="radio" checked={mode === value} onChange={() => changeMode(value)} />
            {value === "online" ? "Online" : "In person"}</label>)}</fieldset>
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
            <p className="ledger-note">Practice with bots · Scores only. Balances won’t change.</p>}
          <label>First dealer<select value={dealer} onChange={(event) => setDealer(Number(event.target.value))}>
            {seats.map((id, i) => <option key={i} value={i}>{names.get(id) ?? "Seat " + (i + 1)}</option>)}
          </select></label>
          {mode === "online" && (ownerId ? <p className="ledger-note">Host · {names.get(ownerId)}</p> :
            <label>Your seat<select name="host" defaultValue={seats[0]}>{humans.map((m) =>
              <option key={m.id} value={m.id}>{m.name} · #{m.id}</option>)}</select></label>)}
        </fieldset>
        <details className="setup-options"><summary>Rules &amp; payouts</summary>
          <SettingsFields online={mode === "online"} settings={{ ...game.settlementConfig, ...game.pace, ...game.tableOptions, minimumBid: game.minimumBid }} />
        </details>
        <button className="ledger-primary" disabled={busy}>Create {mode === "online" ? "online" : "in-person"} game</button>
      </form>
    </details>
  </>;
}

export default function PlayActions({ snapshot, editorKey, hostId, busy, command, openRound, onPlay, onBalances }) {
  const { game, summary, onlineTable, tableEnded, nextPlayerId } = snapshot;
  const navigate = useNavigate();
  const [notice, setNotice] = useState("");
  const finished = game.closedAt || game.settlementApplied || game.settlementSkipped || tableEnded;
  const online = game.mode === "online";
  const id = game.seriesId;
  const canStart = editorKey && !summary.pendingTie?.length;

  async function start(action, payload) {
    setNotice("");
    try {
      await command(action, payload);
      onPlay();
      if (action === "open-online" || payload.mode === "online") {
        localStorage.setItem(seatKey(id), editorKey);
        const recovery = sessionStorage.getItem(recoveryStorageKey(id));
        if (recovery) localStorage.setItem(hostKey(id), recovery);
        navigate("/play/" + id);
      } else {
        localStorage.setItem(editorStorageKey(id), editorKey);
        const recovery = localStorage.getItem(hostKey(id));
        if (recovery) sessionStorage.setItem(recoveryStorageKey(id), recovery);
        window.scrollTo(0, 0);
      }
    } catch (err) { setNotice(err.message); }
  }

  return <div className="ledger-play">
    {online && !onlineTable && !finished && editorKey && !summary.pendingTie?.length &&
      <p className="ledger-note">This backup contains recorded scores and completed deals. Private hands stay on the original table.
        To play here, <a href="#balances" onClick={onBalances}>end the current game under Balances</a> and choose a new game.</p>}
    {online && onlineTable && !tableEnded && <div className="play-actions">
      <Link className="ledger-primary" to={"/play/" + id}>{finished ? "Online table" : "Resume online game"}</Link>
    </div>}
    {!online && !finished && <div className="play-actions">
      <a className="ledger-primary" onClick={onPlay} href={openRound ? "#deal-" + openRound : "#resolve-game"}>
        {game.recordedRounds.length ? "Resume in person" : "Play in person"}
      </a>
      {canStart && !game.recordedRounds.length && <button disabled={busy} onClick={() =>
        start("open-online", { settings: { ...game.settlementConfig, ...game.pace, ...game.tableOptions, minimumBid: game.minimumBid } })}>
        Play online
      </button>}
    </div>}
    {canStart && finished && <NextGame game={game} ownerId={hostId} nextPlayerId={nextPlayerId}
      busy={busy} start={start} />}
    {notice && <p role="alert">{notice}</p>}
  </div>;
}
