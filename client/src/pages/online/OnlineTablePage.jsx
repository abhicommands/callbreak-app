import { readTableSettings } from "./readTableSettings.js";
import React, { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ledgerPath, randomHex, request } from "../../api.js";
import useExpandedTable from "./useExpandedTable.js";
import { unlockAudio } from "./tableAudio.js";
import MatchTable from "./MatchTable.jsx";
import Leaderboard from "./Leaderboard.jsx";
import PlayerSettings from "./PlayerSettings.jsx";
import { usePlayerSettings } from "./usePlayerSettings.js";
import { tableStandings } from "../../../../server/src/services/tableStandings.js";
import Setup from "../Setup.jsx";
import SeatOrder from "../../SeatOrder.jsx";
import CopyLinkButton from "../../CopyLinkButton.jsx";
import TieSettlement from "../game/components/TieSettlement.jsx";
import { RulesSummary, SettingsFields } from "./TableSettings.jsx";
import { hostKey, seatKey, tablePath, useTable } from "./useTable.js";
import "./online.css";

const tableIdPattern = /^[a-f0-9]{32}$/;
const codePattern = "[a-f0-9]{64}";

export function OnlineHome() {
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const createAttempt = useRef(null);
  const [panel, setPanel] = useState("Host");

  async function create(event) {
    event.preventDefault();
    setBusy(true);
    setError("");
    const form = new FormData(event.currentTarget);
    const name = String(form.get("table")).trim();
    const player = String(form.get("player")).trim();
    const settings = readTableSettings(form);
    const input = JSON.stringify([name, player, settings]);
    if (createAttempt.current?.input !== input) {
      createAttempt.current = { id: randomHex(16), token: randomHex(32), recovery: randomHex(32), input };
    }
    const { id, token, recovery } = createAttempt.current;
    try {
      localStorage.setItem(seatKey(id), token);
      localStorage.setItem(hostKey(id), recovery);
      await request(`${tablePath(id)}/setup`, {
        token, key: crypto.randomUUID(), body: { name, player, recovery, settings },
      });
      navigate(`/play/${id}`);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  function join(event) {
    event.preventDefault();
    const input = String(new FormData(event.currentTarget).get("invite")).trim();
    const match = input.match(/(?:^|\/(play|group|ledger)\/)([a-f0-9]{32})\/?$/i);
    if (match) navigate("/" + (match[1]?.toLowerCase() ?? "play") + "/" + match[2].toLowerCase());
    else setError("Enter a table invite link or ID.");
  }

  return <Setup title="Callbreak Online" choices={["Host", "Join"]} value={panel}
    onChange={next => { setPanel(next); setError(""); }} error={error}>
    <form hidden={panel !== "Host"} onSubmit={create}>
      <label>Your name<input name="player" autoComplete="nickname" placeholder="Enter your name" required maxLength={80} /></label>
      <label>Table name<input name="table" defaultValue="Callbreak" required maxLength={80} /></label>
      <details className="setup-options"><summary>Timers &amp; payouts</summary><SettingsFields /></details>
      <button className="primary-action" disabled={busy}>{busy ? "Creating…" : "Create online table"}</button>
      <p className="setup-hint">Invite friends or fill empty seats with bots in the lobby.</p>
    </form>
    <form hidden={panel !== "Join"} onSubmit={join}>
      <label>Table invite link or ID<input name="invite" placeholder="Paste your invite" autoCapitalize="none" spellCheck={false} required /></label>
      <button className="primary-action">Open table</button>
    </form>
    <p className="setup-foot">Playing with your usual group? <Link to="/ledger?open">Open your ledger</Link></p>
  </Setup>;
}

function SeatRequest({ entry, view, ready, command }) {
  const [target, setTarget] = useState("");
  const duringDeal = view.phase === "bidding" || view.phase === "playing";
  const options = view.seats.map((_, seat) => seat).filter((seat) =>
    seat !== view.seat && (!duringDeal || (!view.seats[seat]?.online || view.seats[seat]?.left)));
  const valid = target !== "" && options.includes(Number(target));
  return (
    <li>
      <strong>{entry.name}</strong>
      <div className="online-actions">
        <label>Guest seat
          <select value={valid ? target : ""} onChange={(event) => setTarget(event.target.value)}>
            <option value="">Choose a seat</option>
            {options.map((seat) => <option value={seat} key={seat}>{view.seats[seat]?.name || `Empty seat ${seat + 1}`}</option>)}
          </select>
        </label>
        {valid && view.seats[Number(target)] && (
          <button disabled={!ready} onClick={() => command("approve", { requestId: entry.id, target: Number(target) })}>
            Restore seat
          </button>
        )}
        {(!duringDeal || valid) && (
          <button disabled={!ready || !valid}
            onClick={() => {
              const player = view.seats[Number(target)];
              if (!duringDeal || window.confirm(player.bidderName || player.bid != null
                ? `This deal counts for ${player.bidderName ?? player.name}. ${entry.name} takes the remaining cards.`
                : `${entry.name} will bid and score this deal. Continue?`)) {
                command("approve", { requestId: entry.id, target: Number(target), replace: true });
              }
            }}>
            Assign as new player
          </button>
        )}
        <button className="online-secondary" disabled={!ready} onClick={() => command("reject", { requestId: entry.id })}>
          Decline
        </button>
      </div>
    </li>
  );
}

export function OnlineTablePage({ tableId }) {
  if (!tableIdPattern.test(tableId)) {
    return <main className="online-page"><Link to="/play">Online Callbreak</Link><p>That table link is invalid.</p></main>;
  }
  return <Room tableId={tableId} />;
}

function Room({ tableId }) {
  const navigate = useNavigate();
  const [token, setToken] = useState(() => {
    const key = seatKey(tableId);
    const existing = localStorage.getItem(key);
    if (existing) return existing;
    const created = randomHex(32);
    localStorage.setItem(key, created);
    return created;
  });
  const { view, connected, error, sendMove, serverOffset } = useTable(tableId, token);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState("");
  const [notice, setNotice] = useState("");
  const [closedScores, setClosedScores] = useState(null);
  const preferences = usePlayerSettings(tableId, view?.seats?.[view.seat]?.name);
  const menu = useRef(null);
  const recovery = localStorage.getItem(hostKey(tableId));
  const path = tablePath(tableId);
  const ready = connected && !busy;
  const between = ["lobby", "between", "finished", "side-result"].includes(view?.phase);
  const seated = view?.seat >= 0;
  const inGame = view?.round > 0 && seated;
  const [released, setReleased] = useState(0);
  const revealUntil = view?.revealUntil;
  const revealing = between && revealUntil > view?.now && released !== revealUntil;
  const live = inGame && (!between || revealing);
  const board = inGame && view.scores ? tableStandings(view) : null;
  useEffect(() => {
    if (!revealing) return;
    const delay = revealUntil - performance.now() - serverOffset;
    const timer = setTimeout(() => setReleased(revealUntil), Math.max(0, delay));
    return () => clearTimeout(timer);
  }, [serverOffset, revealUntil, revealing]);
  const hasBots = view?.seats?.some(p => p?.bot);
  const roomRef = useRef(null);
  const inviteInput = useRef(null);
  const { active: fullscreen, toggle: toggleFullscreen } = useExpandedTable(inGame, roomRef);
  useEffect(() => {
    if (!live) return;
    const viewport = window.visualViewport;
    const root = roomRef.current;
    function fit() {
      if (!viewport || viewport.scale === 1) {
        const height = Math.min(innerHeight, viewport?.height ?? innerHeight);
        root.style.setProperty("--available", height + "px");
      }
    }
    fit();
    viewport?.addEventListener("resize", fit);
    window.addEventListener("resize", fit);
    return () => {
      root.style.removeProperty("--available");
      viewport?.removeEventListener("resize", fit);
      window.removeEventListener("resize", fit);
    };
  }, [live]);
  useEffect(() => {
    if (!actionError || !live) return;
    const timer = setTimeout(() => setActionError(""), 3500);
    return () => clearTimeout(timer);
  }, [actionError, live]);
  const member = seated || view?.host;
  useEffect(() => {
    if (member) request(ledgerPath(tableId) + "/visit", { token, body: {} }).catch(() => {});
  }, [member, tableId, token]);

  useEffect(() => {
    if (view || !error?.includes("Table not found")) return;
    let active = true;
    request(ledgerPath(tableId) + "/snapshot").then(() => {
      if (active) navigate("/ledger/" + tableId, { replace: true });
    }).catch(() => {});
    return () => { active = false; };
  }, [error, navigate, tableId, view]);

  const submitting = useRef(false);
  async function submit(action) {
    if (submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setActionError("");
    try {
      await action();
    } catch (err) {
      setActionError(err.message);
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  function post(endpoint, body, secret = token) {
    return request(`${path}/${endpoint}`, { token: secret, key: crypto.randomUUID(), body });
  }

  function command(action, fields = {}) {
    if (action === "bid" || action === "play") {
      return submit(() => sendMove({ revision: view.revision, turnVersion: view.turnVersion, action, ...fields }));
    }
    return submit(async () => {
      await post("command", { revision: view.revision, action, ...fields });
      if (view.phase === "ended" && action === "settle") {
        setClosedScores((await request(path, { token })).scores);
      }
    });
  }

  function join(event) {
    event.preventDefault();
    const name = String(new FormData(event.currentTarget).get("name"));
    submit(() => post("join", { name }));
  }

  function reconnect(event, host) {
    event.preventDefault();
    const code = String(new FormData(event.currentTarget).get("code")).trim();
    submit(async () => {
      const replacement = host ? randomHex(32) : code;
      if (host) {
        await post("recover", { newToken: replacement }, code);
        localStorage.setItem(hostKey(tableId), code);
      }
      localStorage.setItem(seatKey(tableId), replacement);
      setToken(replacement);
      if (!host) setNotice("If the seat code is no longer valid, ask the host to restore your seat.");
    });
  }

  const inviteUrl = new URL(`/ledger/${tableId}`, location.href).href;

  function backup() {
    submit(async () => {
      const data = await request(`${path}/export`, { token });
      const link = document.createElement("a");
      link.download = `callbreak-online-${tableId.slice(0, 8)}.json`;
      link.href = URL.createObjectURL(new Blob([JSON.stringify(data)], { type: "application/json" }));
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    });
  }

  const recoveryPanel = view && (
    <details className="online-panel">
      <summary>Backup access</summary>
      {seated && <label>Private seat code<input value={token} readOnly onFocus={(event) => event.target.select()} /></label>}
      {view.owner && recovery && <label>Host recovery code<input value={recovery} readOnly
        onFocus={(event) => event.target.select()} /></label>}
      {seated && <p>Use your exact name on another device. Keep these optional backup codes private.</p>}
      {!seated && <>
        {view.phase !== "ended" && <CodeForm title="Use a seat code" busy={busy} onSubmit={(event) => reconnect(event, false)} />}
        {!view.host && <CodeForm title="Recover host access" busy={busy} onSubmit={(event) => reconnect(event, true)} />}
      </>}
    </details>
  );

  return (
    <main ref={roomRef} onPointerDownCapture={unlockAudio} onClickCapture={unlockAudio} onKeyDownCapture={unlockAudio} data-live={live || undefined} data-expanded={fullscreen || undefined} className={`online-page table-room${inGame ? " online-in-game" : ""}`}>
      <header className="online-header">
        {!inGame && <Link to="/play">Online Callbreak</Link>}
        {live && <button className="table-icon menu-toggle" aria-label="Table controls"
          onClick={() => menu.current.showModal()}>
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M3 6h4m5 0h9M3 12h10m5 0h3M3 18h4m5 0h9" />
            <circle cx="9.5" cy="6" r="2.5"/><circle cx="15.5" cy="12" r="2.5"/><circle cx="9.5" cy="18" r="2.5"/>
          </svg>
          <span>Table controls</span>
          {view.requests.length > 0 && <b>{view.requests.length}</b>}
        </button>}
        {inGame && <h1>{view.name}</h1>}
        {board && <Leaderboard view={view} board={board} />}
        {live && !revealing && view.host && <button className="table-icon" disabled={!ready}
          aria-label={view.sleeping ? "Resume table" : view.pausedBy ? "Resume game" : "Pause game"}
          onClick={() => command(view.sleeping || view.pausedBy ? "resume" : "pause")}>
          <svg viewBox="0 0 24 24" aria-hidden="true">{view.pausedBy || view.sleeping ?
            <path d="M6 4 20 12 6 20Z" fill="currentColor"/> : <path d="M8 5v14M16 5v14" strokeWidth="4" />}</svg>
        </button>}
        {(live || fullscreen) && <button className="table-icon expand-table" aria-pressed={fullscreen}
          aria-label={fullscreen ? "Exit full screen" : "Full screen"} onClick={toggleFullscreen}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d={fullscreen ?
            "M3 8h5V3M16 3v5h5M3 16h5v5M16 21v-5h5" : "M3 9V3h6M15 3h6v6M3 15v6h6M15 21h6v-6"} /></svg>
        </button>}
        {!live && view?.hasLedger && <Link to={`/ledger/${tableId}`}>Open ledger</Link>}
      </header>
      {!inGame && <h1>{view?.name || "Callbreak table"}</h1>}
      {(!view && !error) && <p role="status">Connecting to the table…</p>}
      {!live && view && !connected && view.phase !== "ended" && <p role="status">Reconnecting to the table…</p>}
      {(error || actionError) && <p role="alert" className="online-error">{error || actionError}</p>}
      {notice && <p role="status">{notice}</p>}
      {view?.phase === "ended" && <p>This table has ended. Completed deals remain in the ledger.</p>}
      {view?.phase === "ended" && view.host && (closedScores ?? view.scores)?.summary.pendingTie.length > 0 && (
        <TieSettlement players={(closedScores ?? view.scores).summary.pendingTie} previews={(closedScores ?? view.scores).summary.tiePreviews} ready={!busy}
          onSettle={(value) => command("settle", { value })} />
      )}
      {view?.seats && (
        <>
          {!inGame && <section className="online-panel online-roster" aria-label="Players">
            <ol>
              {view.seats.map((player, seat) => (
                <li key={seat} data-open={!player || undefined}>
                  <strong>{player?.name || "Open seat"}</strong>
                  <span>{player?.host ? "Host · " : ""}{seat === view.seat ? "You · " : ""}
                    {player?.bot ? "Practice bot" : player ? (player.reserved === false ? "Awaiting player" : player.online ? "Online" : "Offline · reserved") : "Waiting"}
                  </span>
                </li>
              ))}
            </ol>
          </section>}
          {inGame && <MatchTable key={view.gameIndex} view={view} ready={ready} connected={connected}
            command={command} serverOffset={serverOffset} revealing={revealing}
            board={board} {...preferences.settings} />}
          {view.phase === "lobby" && view.host && (
            <section className="online-panel lobby-start">
              <h2>{view.seats.filter((player) => player?.reserved).length} of 4 seats reserved</h2>
              <label>Invite link<input ref={inviteInput} readOnly value={inviteUrl}
                onFocus={(event) => event.target.select()} /></label>
              <div className="online-actions">
                <CopyLinkButton url={inviteUrl} className="online-secondary"
                  selectLink={() => { inviteInput.current?.focus(); inviteInput.current?.select(); }}>Copy invite link</CopyLinkButton>
                <button disabled={!ready || !view.seats.every((player) => player && player.reserved !== false)}
                  onClick={() => command("start")}>Start game</button>
              </div>
              <div className="lobby-tools">
                <button type="button" className="online-secondary" disabled={!ready || (!hasBots &&
                  view.seats.every(player => player?.online))} onClick={() => command("bots")}>
                  {hasBots ? "Remove bots" : "Fill with bots"}
                </button>
                <span>{hasBots ? "Practice only · Balances stay unchanged" : "Practice with the remaining seats."}</span>
              </div>
              <RulesSummary settings={view.settings} />
              <details className="table-controls lobby-settings">
                <summary>Game settings</summary>
                <form onSubmit={(event) => {
                  event.preventDefault();
                  command("settings", { value: readTableSettings(new FormData(event.currentTarget)) });
                }}>
                  <SettingsFields key={JSON.stringify(view.settings)} settings={view.settings} />
                  <button disabled={!ready}>Save settings</button>
                </form>
              </details>
            </section>
          )}
          {!seated && !view.canStartFresh && (
            <section className="online-panel">
              {view.pending ? <p>Waiting for the host to approve your seat request.</p> : (
                <form className="online-actions" onSubmit={join}>
                  {view.hasLedger && <p>Enter your exact registered name to reclaim your seat on this device.</p>}
                  <label>Your name<input name="name" defaultValue={view.savedName ?? ""} required maxLength={80} autoComplete="nickname" /></label>
                  <button disabled={!ready}>{view.hasLedger || view.phase === "lobby" && view.seats.includes(null) ? "Join table" : "Request a seat"}</button>
                </form>
              )}
            </section>
          )}
        </>
      )}
      <TableMenu live={live} menu={menu} tableId={tableId}>
        {seated && <PlayerSettings preferences={preferences} live={live} />}
        {view?.canTakeHost && <button disabled={!ready} onClick={() => command("take-host")}>Take over hosting</button>}
        {!live && view?.sleeping && view.host && <button disabled={!ready} onClick={() => command("resume")}>Resume table</button>}
        {view?.canStartFresh && <form className="online-panel" onSubmit={event => {
          event.preventDefault();
          const name = seated ? view.seats[view.seat].name : new FormData(event.currentTarget).get("name");
          if (view.phase === "ended" || view.phase === "finished" || window.confirm("Start fresh? Recorded payouts stay on the ledger. The unfinished game ends without a final payout.")) {
            command("fresh", { value: name });
          }
        }}>
          {!seated && <label>Your name for the new game<input name="name" defaultValue={view.savedName ?? ""} required maxLength={80} /></label>}
          <button disabled={!ready}>Host a new game on this link</button>
        </form>}
        {view?.requests?.length > 0 && (
          <section className="online-panel">
            <h2>Seat requests</h2>
            <ul className="online-requests">
              {view.requests.map((entry) => (
                <SeatRequest key={entry.id} entry={entry} view={view} ready={ready} command={command} />
              ))}
            </ul>
          </section>
        )}
        {seated && view.seats[view.seat]?.left && <button disabled={!ready} onClick={() => command("return")}>Return to game</button>}
        {(seated || view?.host) ? (
          <details className="online-panel table-controls" open={view.phase === "ended" || undefined}>
            <summary>{live ? "Manage game" : "Table controls"}</summary>
            {view.host && ["lobby", "finished"].includes(view.phase) && <label>First dealer
              <select value={view.nextDealerId ?? ""} disabled={!ready}
                onChange={event => command("dealer", { value: event.target.value })}>
                <option value="" disabled>Automatic draw</option>
                {view.seats.filter(Boolean).map(player => <option key={player.id} value={player.id}>{player.name}</option>)}
              </select>
            </label>}
            {view.host && between && view.seats.every(p => p?.reserved) && <details>
              <summary>Arrange seats</summary>
              <SeatOrder players={view.nextOrder ? view.nextOrder.map(id => view.seats.find(p => p.id === id)) : view.seats}
                disabled={!ready} onChange={players => command("order", { value: players.map(p => p.id) })} />
            </details>}
            {inGame && <RulesSummary settings={view.settings} />}
            <div className="online-actions">
              {view.host && between && view.seats.map((player, seat) => player && !player.host && (
                <button className="online-secondary" disabled={!ready} key={seat} onClick={() => {
                  if (window.confirm(`Remove ${player.name} from this seat?`)) command("remove", { target: seat });
                }}>Remove {player.name}</button>
              ))}
              {view.owner && view.hasLedger && <button className="online-secondary" onClick={backup} disabled={busy}>Export ledger</button>}
              {view.host && view.phase !== "ended" && <button className="online-danger" disabled={!ready} onClick={() => {
                if (window.confirm("End this table? Completed deals will stay in the ledger.")) command("end");
              }}>End table</button>}
              {seated && !view.seats[view.seat]?.left && <button className="online-secondary" disabled={!ready}
                onClick={() => { if (window.confirm("Give up this seat?")) command("leave"); }}>{between ? "Give up seat" : "Leave game"}</button>}
            </div>
            {recoveryPanel}
          </details>
        ) : recoveryPanel}
      </TableMenu>
    </main>
  );
}

function CodeForm({ title, busy, onSubmit }) {
  return (
    <form className="online-actions" onSubmit={onSubmit}>
      <label>{title}<input name="code" pattern={codePattern} required autoCapitalize="none"
        autoComplete="off" spellCheck={false} /></label>
      <button className="online-secondary" disabled={busy}>{title}</button>
    </form>
  );
}

function TableMenu({ live, menu, tableId, children }) {
  if (!live) return children;
  return <dialog className="table-menu" aria-label="Table controls" ref={menu}
    onClick={event => { if (event.target === menu.current) menu.current.close(); }}>
    <div>
      <header>
        <Link to={`/ledger/${tableId}`}>Open ledger</Link>
        <button onClick={() => menu.current.close()}>Back to game</button>
      </header>
      {children}
    </div>
  </dialog>;
}
