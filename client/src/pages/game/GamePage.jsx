import React, { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { editorStorageKey, ledgerPath, request } from "../../api.js";
import useGameSubscription from "./hooks/useGameSubscription.js";
import PageWrap from "./components/PageWrap.jsx";
import GameHeader from "./components/GameHeader.jsx";
import ErrorBanner from "./components/ErrorBanner.jsx";
import RoundEditor from "./components/RoundEditor.jsx";
import PayoutLeaderboard from "./components/PayoutLeaderboard.jsx";
import TotalPointsCard from "./components/TotalPointsCard.jsx";
import SettlementCard from "./components/SettlementCard.jsx";
import GameHistory from "./components/GameHistory.jsx";
import SeatingControls from "./components/SeatingControls.jsx";
import AdminActions from "./components/AdminActions.jsx";
import GameSettingsPanel from "./components/GameSettingsPanel.jsx";
import LedgerAccess from "./components/LedgerAccess.jsx";
import TieSettlement from "./components/TieSettlement.jsx";
import { OnlineLedger } from "../online/OnlineLedger.jsx";
import LedgerControls from "./components/LedgerControls.jsx";
import { seatKey, tablePath } from "../online/useTable.js";
import PlayerClaim from "./components/PlayerClaim.jsx";
import PlayActions from "./components/PlayActions.jsx";
import "./ledger.css";

const emptyRound = { bids: {}, actuals: {}, points: {} };

export default function GamePage({ seriesId }) {
  const navigate = useNavigate();
  const path = ledgerPath(seriesId);
  const { snapshot, error, connected, acceptSnapshot } = useGameSubscription(seriesId);
  const { game, summary, revision, expiresAt } = snapshot || {};
  const [editorKey, setEditorKey] = useState("");
  const [hostId, setHostId] = useState(null);
  const [saving, setSaving] = useState(false);
  const [actionError, setActionError] = useState("");
  const [showHistory, setShowHistory] = useState(false);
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
    if (token) request(path + "/visit", { token, body: {} }).catch(() => {});
  }, [path, seriesId]);

  useEffect(() => {
    if (game || !error?.includes("Ledger not found")) return;
    let active = true;
    request(tablePath(seriesId)).then((table) => {
      if (active && !table.hasLedger) navigate("/play/" + seriesId, { replace: true });
    }).catch(() => {});
    return () => { active = false; };
  }, [game, error, seriesId, navigate]);

  function storeEditor(token, playerId) {
    setEditorKey(token);
    setHostId(playerId);
    if (token) localStorage.setItem(editorStorageKey(seriesId), token);
    else {
      localStorage.removeItem(editorStorageKey(seriesId));
      if (localStorage.getItem(seatKey(seriesId)) === editorKey) localStorage.removeItem(seatKey(seriesId));
    }
    setActionError("");
  }

  const gameId = game?.gameId;
  const settled = game?.settlementApplied;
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
  const rounds = Array.from({ length: game.rounds }, (_, index) => index + 1);
  const allResolved = !game.highBid && rounds.every((round) =>
    ["AUTO_AWARDED", "PLAYED"].includes(game.roundData[round]?.status));
  const openRound = rounds.find((round) => !["AUTO_AWARDED", "PLAYED"].includes(game.roundData[round]?.status));
  const latestRecorded = Math.max(0, ...game.recordedRounds);
  const nextDealer = game.roundInfo[latestRecorded + 1]?.dealerId;
  const canSubstitute = editable && game.canSubstitute;

  return (
    <PageWrap>
      <GameHeader game={game} connected={connected} />
      {!editorKey && <PlayerClaim game={game} onEditor={storeEditor} />}
      <PlayActions key={gameId} snapshot={snapshot} editorKey={editorKey} hostId={hostId}
        busy={saving} command={command} openRound={openRound} onPlay={() => setShowHistory(false)} />
      {!online && <nav onClick={() => setShowHistory(false)} className="deal-strip" aria-label="Five-deal scorecard">
        {rounds.map((round) => {
          const status = game.roundData[round]?.status;
          const label = ["PLAYED", "AUTO_AWARDED"].includes(status) ? "Scored" :
            game.highBid?.round === round ? "Side call" : status === "BIDS_SET" ? "Bids in" : "Open";
          return <a key={round} href={`#deal-${round}`} aria-current={round === openRound && !game.closedAt ? "step" : undefined}>
            <strong>Deal {round}</strong><small>{label}</small>
          </a>;
        })}
      </nav>}
      <nav onClick={() => setShowHistory(false)} className="ledger-jumps" aria-label="Ledger sections">
        <a href="#standings">Scores</a>
        <a href="#balances">Balances</a>
        {!online && <a href="#settings">Settings</a>}
        <a href="#ledger-access">Sharing</a>
      </nav>
      <ErrorBanner message={error || actionError} />
      <GameHistory game={game} revision={revision} open={showHistory} onToggle={() => setShowHistory(!showHistory)} />
      <div className="ledger-layout" hidden={showHistory}>
        {online ? <OnlineLedger game={game} summary={summary}>
          {summary.pendingTie?.length > 0 && <TieSettlement players={summary.pendingTie} previews={summary.tiePreviews}
            ready={!saving} onSettle={editorKey && !snapshot.onlineTable ? (choice) => save("settle-game", choice) : null} />}
          {summary.pendingTie?.length > 0 && snapshot.onlineTable && <p>Resolve the tie at the online table.</p>}
        </OnlineLedger> : <main>
          {rounds.map((round) => {
            const sideGameAttempt = game.highBid?.round === round ? game.highBid.attempt : 0;
            return (
              <div id={`deal-${round}`} key={`${gameId}:${round}:${sideGameAttempt}`}><RoundEditor round={round} info={game.roundInfo[round]}
                players={game.players} data={game.roundData[round] || emptyRound} game={game}
                revision={revision} editing={editable} saving={saving} command={command} /></div>
            );
          })}
          <div id="resolve-game"><AdminActions tiePreviews={summary.tiePreviews} isAdmin={Boolean(editorKey) && !game.closedAt} saving={saving}
            canResolve={allResolved} settlementApplied={settled} pendingTie={summary.pendingTie ?? []}
            onResolveGame={(choice) => save("settle-game", choice)} onNextGame={() => save("next-game")} /></div>
        </main>}

        <aside className="ledger-sidebar">
          {!online && <TotalPointsCard players={summary.players} totalsPoints={summary.totalsPoints}
            projectedPoints={summary.projectedPoints} />}
          <section id="balances"><PayoutLeaderboard summary={summary}>
            <LedgerControls key={gameId} snapshot={snapshot} editorKey={editorKey} busy={saving} command={command} />
          </PayoutLeaderboard></section>
          {!online && <SettlementCard summary={summary} />}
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
        </aside>
      </div>
      <section id="ledger-access" aria-label="Sharing and backup">
        <LedgerAccess online={snapshot.onlineTable} seriesId={seriesId} revision={revision} editorKey={editorKey} expiresAt={expiresAt}
        onEditor={storeEditor} onSnapshot={acceptSnapshot} />
      </section>
    </PageWrap>
  );
}
