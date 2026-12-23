import RoomCode from "../../RoomCode.jsx";
import { invitationPath } from "../../invitations.js";
import { readTableSettings } from "./readTableSettings.js";
import React, { useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import TableLedger from "./TableLedger.jsx";
import { ledgerPath, randomHex, request } from "../../api.js";
import useExpandedTable from "./useExpandedTable.js";
import touchButtonRef from "./touchButtonRef.js";
import { unlockAudio } from "./tableAudio.js";
import CardCounter from "./CardCounter.jsx";
import MatchTable from "./MatchTable.jsx";
import Leaderboard from "./Leaderboard.jsx";
import PlayerSettings from "./PlayerSettings.jsx";
import { HandRequests, TablePeople } from "./TablePeople.jsx";
import { PlayedCards, SpectatorControls } from "./Spectating.jsx";
import { usePlayerSettings } from "./usePlayerSettings.js";
import { tableStandings } from "../../../../server/src/services/tableStandings.js";
import Setup from "../Setup.jsx";
import SeatOrder from "../../SeatOrder.jsx";
import CopyLinkButton from "../../CopyLinkButton.jsx";
import TieSettlement from "../game/components/TieSettlement.jsx";
import { RulesSummary, SettingsFields } from "./TableSettings.jsx";
import { seatKey, tablePath, useTable } from "./useTable.js";
import "./online.css";
import "./spectators.css";

const tableIdPattern = /^[a-f0-9]{32}$/;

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
      createAttempt.current = { id: randomHex(16), token: randomHex(32), input };
    }
    const { id, token } = createAttempt.current;
    try {
      localStorage.setItem(seatKey(id), token);
      await request(`${tablePath(id)}/setup`, {
        token, key: crypto.randomUUID(), body: { name, player, settings },
      });
      navigate(`/play/${id}`);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function join(event) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try { navigate(await invitationPath(new FormData(event.currentTarget).get("invite"))); }
    catch (err) { setError(err.message); }
    finally { setBusy(false); }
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
      <label>Room code or invite link<input name="invite" inputMode="numeric" placeholder="Six-digit code or link" autoCapitalize="none" spellCheck={false} required /></label>
      <button className="primary-action" disabled={busy}>Open table</button>
    </form>
    <p className="setup-foot">Playing with your usual group? <Link to="/ledger?open">Open your ledger</Link></p>
  </Setup>;
}

export function OnlineTablePage({ tableId }) {
  if (!tableIdPattern.test(tableId)) {
    return <main className="online-page"><Link to="/play">Online Callbreak</Link><p>That table link is invalid.</p></main>;
  }
  return <Room tableId={tableId} />;
}

function Room({ tableId }) {
  const navigate = useNavigate();
  const location = useLocation();
  const watchingOnly = new URLSearchParams(location.search).get("watch") === "1";
  const [token] = useState(() => {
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
  const [closedScores, setClosedScores] = useState(null);
  const preferences = usePlayerSettings(tableId, view?.seats?.[view.seat]?.name);
  const menu = useRef(null);
  const path = tablePath(tableId);
  const ready = connected && !busy;
  const between = ["lobby", "between", "finished", "side-result"].includes(view?.phase);
  const spectating = Boolean(view?.spectating);
  const seated = view?.seat >= 0 && !spectating;
  const inGame = view?.round > 0 && (spectating || (seated && !view.seats[view.seat]?.left));
  const requests = view?.handRequests?.filter(entry => entry.status === "pending").length ?? 0;
  const watching = view?.spectators?.length ?? 0;
  const rematch = view?.phase === "lobby" && view.hasLedger && !view.prepared;
  const sharing = view?.handRequests?.some(entry => entry.status === "approved");
  function openLedger(event) {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button > 0) return;
    event.preventDefault();
    event.currentTarget.closest("dialog")?.close();
    navigate({ search: location.search, hash: "#ledger" }, { state: { tableLedger: tableId } });
  }
  function closeLedger() {
    if (location.state?.tableLedger === tableId) navigate(-1);
    else navigate({ search: location.search, hash: "" }, { replace: true });
  }
  const ledgerLink = view?.hasLedger && <Link to={`/ledger/${tableId}`}
    onClick={inGame ? openLedger : undefined}>Open ledger</Link>;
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
  useEffect(() => {
    if (menu.current?.open) menu.current.close();
  }, [live, spectating, view?.watch?.status]);
  const hasBots = view?.seats?.some(p => p?.bot);
  const roomRef = useRef(null);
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

  function post(endpoint, body) {
    return request(`${path}/${endpoint}`, { token, key: crypto.randomUUID(), body });
  }

  function command(action, fields = {}) {
    if (action === "react") {
      // A reaction must never block a play or clear a selected card.
      return post("command", { revision: view.revision, action, ...fields }).catch(err => {
        if (err.status !== 409) setActionError(err.message);
      });
    }
    if (action === "bid" || action === "play") {
      return submit(() => sendMove({ revision: view.revision, turnVersion: view.turnVersion, action, ...fields }));
    }
    return submit(async () => {
      const sharing = action === "request-hand" || action === "answer-hand";
      await post("command", { revision: view.revision, action, ...(sharing && { gameIndex: view.gameIndex }), ...fields });
      if (view.phase === "ended" && action === "settle") {
        setClosedScores((await request(path, { token })).scores);
      }
    });
  }

  function join(event) {
    event.preventDefault();
    const name = String(new FormData(event.currentTarget).get("name"));
    submit(() => post("join", { name, ...(watchingOnly && { watch: true }) }));
  }

  const openMenu = () => menu.current.showModal();
  const inviteUrl = new URL(`/ledger/${tableId}`, window.location.href).href;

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

  return (
    <main ref={roomRef} onPointerDownCapture={unlockAudio} onClickCapture={unlockAudio} onKeyDownCapture={unlockAudio} data-live={live || undefined} data-expanded={fullscreen || undefined} className={`online-page table-room${inGame ? " online-in-game" : ""}`}>
      <header className="online-header">
        {!inGame && <Link to="/play">Online Callbreak</Link>}
        {inGame && <button ref={touchButtonRef} className="table-icon menu-toggle" aria-label="Table controls" title="Settings and table controls" aria-haspopup="dialog"
          onClick={openMenu}>
          <svg viewBox="0 0 24 24" aria-hidden="true" strokeLinejoin="round">
            <path d="M10.4 2h3.2l.6 2.3 1.7.7 2.1-1.2 2.2 2.2L19 8.1l.7 1.7 2.3.6v3.2l-2.3.6-.7 1.7 1.2 2.1-2.2 2.2-2.1-1.2-1.7.7-.6 2.3h-3.2l-.6-2.3-1.7-.7L6 20.2 3.8 18 5 15.9l-.7-1.7-2.3-.6v-3.2l2.3-.6L5 8.1 3.8 6 6 3.8 8.1 5l1.7-.7Z" />
            <circle cx="12" cy="12" r="3.3" />
          </svg>
          <span>Table controls</span>
          {requests > 0 ? <b>{requests}</b> : watching > 0 && <b className="watching">{watching}</b>}
        </button>}
        {inGame && (live && !fullscreen && (requests || sharing)
          ? <button className="hand-access" onClick={openMenu} aria-label={requests ? "Review hand request" : "Manage shared hand"}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                <path d="M2 12Q12 -3 22 12Q12 27 2 12Z" /><circle cx="12" cy="12" r="3" />
              </svg>
              <span>{requests ? "Hand request" : "Sharing"}</span>
            </button>
          : <h1>{view.name}</h1>)}
        {live && board && <Leaderboard view={view} board={board} tableId={tableId} onLedger={openLedger} />}
        {live && view.playedCards && <CardCounter played={view.playedCards} />}
        {live && !revealing && view.host && <button ref={touchButtonRef} className="table-icon" disabled={!ready}
          aria-label={view.sleeping ? "Resume table" : view.pausedBy ? "Resume game" : "Pause game"}
          onClick={() => command(view.sleeping || view.pausedBy ? "resume" : "pause")}>
          <svg viewBox="0 0 24 24" aria-hidden="true">{view.pausedBy || view.sleeping ?
            <path d="M6 4 20 12 6 20Z" fill="currentColor"/> : <path d="M8 5v14M16 5v14" strokeWidth="4" />}</svg>
        </button>}
        {(live || fullscreen) && <button ref={touchButtonRef} className="table-icon expand-table" aria-pressed={fullscreen}
          aria-label={fullscreen ? "Exit full screen" : "Full screen"} onClick={toggleFullscreen}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d={fullscreen ?
            "M3 8h5V3M16 3v5h5M3 16h5v5M16 21v-5h5" : "M3 9V3h6M15 3h6v6M3 15v6h6M15 21h6v-6"} /></svg>
        </button>}
        {!live && ledgerLink}
      </header>
      {!inGame && <h1>{view?.name || "Callbreak table"}</h1>}
      {(!view && !error) && <p role="status">Connecting to the table…</p>}
      {!live && view && !connected && view.phase !== "ended" && <p role="status">Reconnecting to the table…</p>}
      {(error || actionError) && <p role="alert" className="online-error">{error || actionError}</p>}
      {view?.blocked && <p className="online-panel" role="status">{view.blocked}</p>}
      {view?.kicked && <p role="status">The host removed you from the table. You can ask to join again.</p>}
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
                <li key={seat} data-open={!player || player.vacant || undefined}>
                  <strong>{player?.vacant ? "Open seat" : player?.name || "Open seat"}</strong>
                  <span>{player?.host ? "Host · " : ""}{seat === view.seat ? "You · " : ""}
                    {player?.vacant ? "Waiting" : player?.bot ? (view.practiceBots ? "Practice bot" : "Smart bot") : player?.left ? "Away" : player ? (player.reserved === false ? "Awaiting player" : player.online ? "Online" : "Offline · reserved") : "Waiting"}
                  </span>
                </li>
              ))}
            </ol>
          </section>}
          {inGame && <MatchTable key={`${view.gameIndex}:${view.seat}:${spectating}`} view={view} openMenu={openMenu} ready={ready} connected={connected}
            command={command} serverOffset={serverOffset} revealing={revealing}
            board={board} {...preferences.settings} />}
          {spectating && inGame && !live && <div className="spectator-results">
            <span>Spectating</span>
            <PlayedCards view={view} />
          </div>}
          {view.phase === "lobby" && view.host && (
            <section className="online-panel lobby-start">
              <h2>{rematch ? "Next game · " : ""}{view.seats.filter((player) => player?.reserved).length} of 4 seats reserved</h2>
              <RoomCode id={tableId} />
              <div className="online-actions">
                <CopyLinkButton url={inviteUrl} className="online-secondary">Copy invite link</CopyLinkButton>
                <button disabled={!ready || !view.seats.every((player) => player && player.reserved !== false)}
                  onClick={() => command("start")}>Start game</button>
              </div>
              <p className="online-muted">{view.locked ? "Table locked. Only seated sessions can return." : "Share only with friends. Extra players can watch once the table is full."}</p>
              <div className="lobby-tools">
                <button type="button" className="online-secondary" disabled={!ready || view.locked || (!hasBots &&
                  view.seats.every(player => player?.online))} onClick={() => command("bots")}>
                  {hasBots ? "Remove bots" : "Fill with bots"}
                </button>
                <span>{view.practiceBots ? "Practice bots play without changing balances." :
                  hasBots ? "Bots count in the ledger. You can exclude them at settlement." : "Smart bots can take the remaining seats."}</span>
              </div>
              <RulesSummary settings={view.settings} />
              {rematch && <Seating view={view} ready={ready} command={command} />}
              <details className="table-controls lobby-settings">
                <summary>Timers &amp; payouts</summary>
                <form onSubmit={(event) => {
                  event.preventDefault();
                  command("settings", { value: readTableSettings(new FormData(event.currentTarget), view.settings?.minimumBid) });
                }}>
                  <SettingsFields key={JSON.stringify(view.settings)} settings={view.settings} currencyLocked={view.hasLedger} />
                  <button disabled={!ready}>Save settings</button>
                </form>
              </details>
            </section>
          )}
          {!seated && !spectating && (
            <section className="online-panel join-room">
              <form className="online-actions" onSubmit={join}>
                {watchingOnly ? <p>Choose a name to watch the table. No seat will be taken.</p>
                  : view.seats.every(player => player?.reserved) ? <p>Table full. Join as a spectator or return with your registered name.</p>
                  : view.hasLedger && <p>Use your registered name to return. New players can watch until the host assigns a seat.</p>}
                <label>Your name<input name="name" autoCapitalize="none" spellCheck={false} defaultValue={view.savedName ?? ""} required maxLength={80} autoComplete="nickname" /></label>
                <button disabled={!ready}>{watchingOnly ? "Spectate game" : "Join table"}</button>
              </form>
            </section>
          )}
        </>
      )}
      <TableMenu live={inGame} menu={menu} ledgerLink={ledgerLink}>
        {inGame && actionError && <p className="online-error" role="alert">{actionError}</p>}
        {spectating && <SpectatorControls view={view} ready={ready} command={command} />}
        {seated && <HandRequests requests={view.handRequests} ready={ready} command={command} />}
        {inGame && seated && <PlayerSettings preferences={preferences} />}
        {view?.host && view.seats && <TablePeople view={view} ready={ready} command={command} />}
        {view?.canTakeHost && <button disabled={!ready} onClick={() => command("take-host")}>Take over hosting</button>}
        {!live && view?.sleeping && view.host && <button disabled={!ready} onClick={() => command("resume")}>Resume table</button>}
        {view?.canStartFresh && <form className="online-panel" onSubmit={event => {
          event.preventDefault();
          const name = seated ? view.seats[view.seat].name : new FormData(event.currentTarget).get("name");
          if (view.phase === "ended" || view.phase === "finished" || window.confirm("Start fresh? Recorded payouts stay on the ledger. The unfinished game ends without a final payout.")) {
            command("fresh", { value: name });
          }
        }}>
          {!seated && <label>Your name for the new game<input name="name" autoCapitalize="none" spellCheck={false} defaultValue={view.savedName ?? ""} required maxLength={80} /></label>}
          <button disabled={!ready}>Host a new game on this link</button>
        </form>}
        {seated && view.seats[view.seat]?.left && <button disabled={!ready} onClick={() => command("return")}>Return to game</button>}
        {(seated || view?.host) ? (
          <details className="online-panel table-controls" open={view.phase === "ended" || undefined}>
            <summary>{inGame ? "Manage game" : "Table controls"}</summary>
            {view.host && !rematch && between && <Seating view={view} ready={ready} command={command} />}
            {inGame && <>
              <RulesSummary settings={view.settings} />
              <RoomCode id={tableId} />
              <CopyLinkButton url={inviteUrl} className="online-secondary">Copy invite link</CopyLinkButton>
            </>}
            <div className="online-actions">
              {view.owner && view.hasLedger && <button className="online-secondary" onClick={backup} disabled={busy}>Export ledger</button>}
              {view.host && view.phase !== "ended" && <button className="online-danger" disabled={!ready} onClick={() => {
                if (window.confirm("End this table? Completed deals will stay in the ledger.")) command("end");
              }}>End table</button>}
              {seated && !view.host && !view.locked && !view.seats[view.seat]?.left && <button className="online-secondary" disabled={!ready}
                onClick={() => { if (window.confirm("Move to spectators and give up your seat?")) command("spectate"); }}>Spectate</button>}
              {seated && !view.seats[view.seat]?.left && <button className="online-secondary" disabled={!ready}
                onClick={() => { if (window.confirm("Give up this seat?")) command("leave"); }}>{between ? "Give up seat" : "Leave game"}</button>}
            </div>
          </details>
        ) : null}
      </TableMenu>
      {view?.hasLedger && location.hash === "#ledger" && <TableLedger tableId={tableId} onReturn={closeLedger}
        turn={live && !spectating && view.turn === view.seat && !view.pausedBy && !view.sleeping} />}
    </main>
  );
}

function Seating({ view, ready, command }) {
  const players = view.nextOrder ? view.nextOrder.map(id => view.seats.find(p => p?.id === id)) : view.seats;
  const full = players.every(p => p?.reserved);
  const dealer = players.findIndex(p => p?.id && p.id === view.nextDealerId);
  return <div className="table-seating">
    {["lobby", "finished"].includes(view.phase) && <>
      <label>First dealer
        <select value={dealer < 0 ? "" : view.nextDealerId} disabled={!ready}
          onChange={event => command("dealer", { value: event.target.value })}>
          <option value="" disabled>Automatic draw</option>
          {view.seats.filter(Boolean).map(player => <option key={player.id} value={player.id}>{player.name}</option>)}
        </select>
      </label>
      {full && dealer >= 0 && (view.nextOrder || view.hasLedger) &&
        <p className="online-muted">{players[(dealer + 1) % players.length].name} opens the bidding.</p>}
    </>}
    {full && <details className="lobby-settings">
      <summary>Arrange seats</summary>
      <SeatOrder players={players} disabled={!ready} onChange={order => command("order", { value: order.map(p => p.id) })} />
    </details>}
  </div>;
}

function TableMenu({ live, menu, ledgerLink, children }) {
  if (!live) return children;
  return <dialog className="table-menu" aria-label="Table controls" ref={menu}
    onClick={event => { if (event.target === menu.current) menu.current.close(); }}>
    <div>
      <header>
        {ledgerLink}
        <button onClick={() => menu.current.close()}>Back to game</button>
      </header>
      {children}
    </div>
  </dialog>;
}
