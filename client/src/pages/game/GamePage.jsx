import { roomPath } from "../../invitations.js";
import React, { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { editorStorageKey, ledgerPath, request } from "../../api.js";
import useGameSubscription from "./hooks/useGameSubscription.js";
import PageWrap from "./components/PageWrap.jsx";
import GameHeader from "./components/GameHeader.jsx";
import ErrorBanner from "./components/ErrorBanner.jsx";
import RoundEditor from "./components/RoundEditor.jsx";
import PayoutLeaderboard from "./components/PayoutLeaderboard.jsx";
import Scorecard from "./components/Scorecard.jsx";
import GameHistory from "./components/GameHistory.jsx";
import SeatingControls from "./components/SeatingControls.jsx";
import AdminActions from "./components/AdminActions.jsx";
import GameSettingsPanel from "./components/GameSettingsPanel.jsx";
import LedgerAccess from "./components/LedgerAccess.jsx";
import TieSettlement from "./components/TieSettlement.jsx";
import LedgerControls from "./components/LedgerControls.jsx";
import { seatKey, tablePath } from "../online/useTable.js";
import PlayerClaim from "./components/PlayerClaim.jsx";
import PlayActions, { TableEntry } from "./components/PlayActions.jsx";
import "./ledger.css";

function sectionFromLink() {
  const hash = window.location.hash;
  if (hash === "#balances") return "Balances";
  if (hash === "#game-history" || hash === "#standings") return "History";
  if (hash === "#settings" || hash === "#ledger-access") return "More";
  return "Play";
}

const emptyRound = { bids: {}, actuals: {}, points: {} };

export default function GamePage({ seriesId, onReturn }) {
  const navigate = useNavigate();
  const path = ledgerPath(seriesId);
  const { snapshot, error, connected, acceptSnapshot } = useGameSubscription(seriesId);
  const { game, summary, revision } = snapshot || {};
  const [editorKey, setEditorKey] = useState("");
  const [member, setMember] = useState(false);
  const [hostId, setHostId] = useState(null);
  const [saving, setSaving] = useState(false);
  const [actionError, setActionError] = useState("");
  const [section, setSection] = useState(() => onReturn ? "History" : sectionFromLink());
  const [selection, setSelection] = useState(null);
  const pending = useRef(null);

  useEffect(() => {
    const key = editorStorageKey(seriesId);
    const tokens = [...new Set([localStorage.getItem(key), localStorage.getItem(seatKey(seriesId))].filter(Boolean))];
    let active = true;
    async function authorize() {
      for (const token of tokens) {
        try {
          const access = await request(path + "/editor", { token });
          if (active) { setEditorKey(token); setHostId(access.hostId); }
          return;
        } catch (err) {
          if (err.status !== 403) return;
          if (active && localStorage.getItem(key) === token) localStorage.removeItem(key);
        }
      }
      if (active) setEditorKey("");
    }
    authorize();
    return () => { active = false; };
  }, [seriesId, path, connected]);

  useEffect(() => {
    const token = localStorage.getItem(editorStorageKey(seriesId)) || localStorage.getItem(seatKey(seriesId));
    let active = true;
    if (token) request(path + "/visit", { token, body: {} })
      .then(() => { if (active) setMember(true); })
      .catch(() => { if (active) setMember(false); });
    return () => { active = false; };
  }, [path, seriesId, connected]);

  useEffect(() => {
    if (game || !error?.includes("Ledger not found")) return;
    let active = true;
    request(tablePath(seriesId)).then((table) => {
      if (active && !table.hasLedger) navigate(roomPath("play", seriesId), { replace: true });
    }).catch(() => {});
    return () => { active = false; };
  }, [game, error, seriesId, navigate]);

  function storeEditor(token, playerId) {
    setEditorKey(token);
    setHostId(playerId);
    setMember(Boolean(token));
    if (token) localStorage.setItem(editorStorageKey(seriesId), token);
    else {
      localStorage.removeItem(editorStorageKey(seriesId));
      if (localStorage.getItem(seatKey(seriesId)) === editorKey) localStorage.removeItem(seatKey(seriesId));
    }
    setActionError("");
  }

  const gameId = game?.gameId;
  const settled = game?.settlementApplied;
  useEffect(() => {
    if (!gameId || onReturn) return;
    function followLink() {
      const deal = window.location.hash.match(/^#deal-([1-5])$/);
      setSection(sectionFromLink());
      setSelection(deal ? { id: gameId, round: Number(deal[1]) } : null);
    }
    // An incoming game must not close the history or replay being read.
    if (window.location.hash) followLink();
    window.addEventListener("hashchange", followLink);
    return () => window.removeEventListener("hashchange", followLink);
  }, [gameId, onReturn]);

  async function command(action, payload = {}, expectedRevision = revision) {
    setSaving(true);
    setActionError("");
    const body = { expectedRevision, action, payload };
    const signature = JSON.stringify(body);
    if (pending.current?.signature !== signature) {
      pending.current = { signature, key: crypto.randomUUID() };
    }
    try {
      const result = await request(`${path}/command`, { body, token: editorKey, key: pending.current.key });
      acceptSnapshot(result.view);
      if (action === "set-actuals" || result.view.game.roundData[payload.round]?.status === "AUTO_AWARDED") {
        setSelection(null);
      }
      pending.current = null;
    } catch (err) {
      if (err.status && err.status < 500) pending.current = null;
      if (err.status === 403) storeEditor("");
      if (err.code === "STALE_REVISION") {
        try {
          acceptSnapshot(await request(`${path}/snapshot`));
        } catch {
          // The subscription also refreshes the snapshot on reconnect.
        }
      }
      throw err;
    } finally {
      setSaving(false);
    }
  }

  function save(action, payload) {
    return command(action, payload).catch((err) => setActionError(err.message));
  }

  if (!game) {
    return (
      <PageWrap>
        <h1>Callbreak Ledger</h1>
        {error ? (
          <>
            <ErrorBanner message={error} />
            <p><Link to="/ledger">Open or restore a ledger</Link></p>
          </>
        ) : <p>Loading ledger…</p>}
      </PageWrap>
    );
  }

  const online = game.mode === "online";
  const editable = !online && Boolean(editorKey) && !settled && !game.closedAt;
  const showEntry = editable && !game.settlementSkipped;
  const rounds = Array.from({ length: game.rounds }, (_, index) => index + 1);
  const allResolved = !game.highBid && rounds.every((round) =>
    ["AUTO_AWARDED", "PLAYED"].includes(game.roundData[round]?.status));
  const openRound = rounds.find((round) => !["AUTO_AWARDED", "PLAYED"].includes(game.roundData[round]?.status));
  const latestRecorded = Math.max(0, ...game.recordedRounds);
  const nextDealer = game.roundInfo[latestRecorded + 1]?.dealerId;
  const canSubstitute = editable && game.canSubstitute;
  const selected = selection?.id === gameId ? selection.round : openRound ?? game.rounds;
  const activeRound = game.highBid?.round ?? selected;

  function selectSection(name) {
    // Tab changes keep the permanent share URL. Clear a previous bookmark fragment.
    if (!onReturn && location.hash) history.replaceState(history.state, "", location.pathname + location.search);
    setSection(name);
  }

  function showGame() {
    setSelection(null);
    selectSection("Play");
  }

  return (
    <PageWrap>
      <GameHeader game={game} connected={connected} expanded={section === "More"}
        onMore={() => selectSection(section === "More" ? "Play" : "More")} />
      <nav className="ledger-jumps" aria-label="Ledger sections">
        {["Play", "History", "Balances"].map((name) => (
          <button type="button" key={name} aria-pressed={section === name}
            onClick={() => selectSection(name)}>{name}</button>
        ))}
      </nav>
      <ErrorBanner message={error || actionError} />
      {!onReturn && section !== "Play" && snapshot.onlineTable &&
        !["finished", "ended", "lobby"].includes(snapshot.tablePhase) &&
        <div className="ledger-live-entry">
          <strong role="status">Game in progress</strong>
          <TableEntry key={String(snapshot.tableLocked)} id={seriesId} phase={snapshot.tablePhase} locked={snapshot.tableLocked} />
        </div>}
      {section === "History" && <GameHistory game={game} revision={revision}
        current={online && (onReturn || game.hasGameLog) ? gameId : null} />}
      <div hidden={section !== "Play"}>
        {!onReturn && !snapshot.tableLocked && !editorKey && !member && <PlayerClaim game={game} onEditor={storeEditor} />}
        <PlayActions key={gameId} snapshot={snapshot} editorKey={editorKey} hostId={hostId} onReturn={onReturn}
          busy={saving} command={command} openRound={openRound} onPlay={showGame}
          onHistory={() => selectSection("History")} onBalances={() => selectSection("Balances")} />
        {showEntry && <nav className="deal-strip" aria-label="Five-deal scorecard">
          {rounds.map((round) => {
            const status = game.roundData[round]?.status;
            const label = ["PLAYED", "AUTO_AWARDED"].includes(status) ? "Scored" :
              game.highBid?.round === round ? "Side call" : status === "BIDS_SET" ? "Bids in" : "Open";
            return <button key={round} aria-current={round === activeRound ? "step" : undefined}
              disabled={Boolean(game.highBid && game.highBid.round !== round)}
              onClick={() => { selectSection("Play"); setSelection({ id: gameId, round }); }}>
              <strong>Deal {round}</strong><small>{label}</small>
            </button>;
          })}
        </nav>}
        <div className={showEntry ? "ledger-layout" : "ledger-single"}>
          {online ? <>
            {summary.pendingTie?.length > 0 && <TieSettlement players={summary.pendingTie} previews={summary.tiePreviews}
              ready={!saving} onSettle={editorKey && !snapshot.onlineTable ? (choice) => save("settle-game", choice) : null} />}
            {summary.pendingTie?.length > 0 && snapshot.onlineTable && <p>Resolve the tie at the online table.</p>}
          </> : <main>
            {!showEntry && !settled && !game.closedAt && !game.settlementSkipped &&
              <section id="spectate" className="ledger-sheet" aria-label="Spectate game"><Scorecard game={game} summary={summary} /></section>}
            {showEntry && rounds.map((round) => {
              const sideGameAttempt = game.highBid?.round === round ? game.highBid.attempt : 0;
              return (
                <div hidden={round !== activeRound} id={`deal-${round}`} key={`${gameId}:${round}:${sideGameAttempt}`}><RoundEditor round={round} info={game.roundInfo[round]}
                  players={game.players} data={game.roundData[round] || emptyRound} game={game}
                  revision={revision} editing={editable} saving={saving} command={command} /></div>
              );
            })}
            <div id="resolve-game"><AdminActions tiePreviews={summary.tiePreviews} isAdmin={Boolean(editorKey) && !game.closedAt} saving={saving}
              canResolve={allResolved} settlementApplied={settled} pendingTie={summary.pendingTie ?? []}
              onResolveGame={(choice) => save("settle-game", choice)} onNextGame={() => save("next-game")} /></div>
          </main>}

          {showEntry && <aside className="ledger-sidebar" id="standings">
            <Scorecard game={game} summary={summary} />
          </aside>}
        </div>
      </div>
      <section hidden={section !== "Balances"} className="ledger-single" id="balances">
        <PayoutLeaderboard summary={summary}>
          <LedgerControls key={gameId} snapshot={snapshot} editorKey={editorKey} busy={saving} command={command} />
        </PayoutLeaderboard>
      </section>
      <div hidden={section !== "More"} className={online ? "ledger-single" : "ledger-layout ledger-settings"}>
        <section id="ledger-access" aria-label="Sharing and backup">
          <LedgerAccess seriesId={seriesId} editorKey={editorKey} />
        </section>
        {!online && <div id="settings">
          <GameSettingsPanel autoAwardEnabled={game.settings.autoAwardEnabled}
            isAdmin={editable} saving={saving}
            onToggleAutoAward={() => save("settings", { autoAwardEnabled: !game.settings.autoAwardEnabled })} />
          {(nextDealer || canSubstitute) && (
            <SeatingControls players={game.players} isAdmin={editable} saving={saving}
              currentDealerId={nextDealer || game.roundInfo[1].dealerId}
              onSubmit={({ orderIds, dealerId }) => save("reorder-players", { newOrder: orderIds, startDealerId: dealerId })}
              inactivePlayers={game.inactivePlayers.filter((player) => !player.bot)} canSubstitute={canSubstitute}
              onSubstitute={(payload) => save("substitute", payload)} />
          )}
        </div>}
      </div>
    </PageWrap>
  );
}
