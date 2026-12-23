import { invitationPath } from "../invitations.js";
import React, { useRef, useState } from "react";
import Setup from "./Setup.jsx";
import { useNavigate } from "react-router-dom";
import { editorStorageKey, setupLedger } from "../api.js";
import { PayoutFields } from "./online/TableSettings.jsx";
import { readPayoutSettings } from "./online/readTableSettings.js";

export default function Home() {
  const [panel, setPanel] = useState(() => new URLSearchParams(location.search).has("open") ? "Open" : "New");
  const [name, setName] = useState("Callbreak Series");
  const [players, setPlayers] = useState([
    "Player 1",
    "Player 2",
    "Player 3",
    "Player 4",
  ]);
  const [startDealerIndex, setStartDealerIndex] = useState(0);
  const [autoAwardEnabled, setAutoAwardEnabled] = useState(false);
  const [openId, setOpenId] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [backupFile, setBackupFile] = useState(null);
  const pending = useRef(null);
  const navigate = useNavigate();

  async function submit(payload, action) {
    const input = JSON.stringify({ action, payload });
    if (pending.current?.input !== input) {
      pending.current = { input, ...setupLedger(payload, action) };
    }
    const attempt = pending.current;
    // Keep the editor key available even if the setup response is lost.
    localStorage.setItem(editorStorageKey(attempt.seriesId), attempt.editorKey);
    try {
      await attempt.submit();
    } catch (error) {
      if (error.status && error.status < 500) {
        localStorage.removeItem(editorStorageKey(attempt.seriesId));
        pending.current = null;
      }
      throw error;
    }
    navigate(`/ledger/${attempt.seriesId}`);
  }

  async function onCreate(event) {
    event.preventDefault();
    try {
      setBusy(true);
      setErr("");

      if (players.some((p) => !p.trim()))
        throw new Error("All 4 player names are required.");

      await submit({
        name,
        rulesVersion: 2,
        players,
        ...readPayoutSettings(new FormData(event.currentTarget)),
        startDealerIndex,
        autoAwardEnabled,
      }, "create");
    } catch (e) {
      setErr(e.message || "Create failed");
    } finally {
      setBusy(false);
    }
  }

  async function onRestore(event) {
    event.preventDefault();
    setBusy(true);
    setErr("");
    try {
      if (!backupFile || backupFile.size >= 8 * 1024 * 1024) throw new Error("Select a ledger backup under 8 MiB.");
      await submit(JSON.parse(await backupFile.text()), "restore");
    } catch (error) {
      setErr(error.message || "Restore failed.");
    } finally {
      setBusy(false);
    }
  }

  async function openLedger(event) {
    event.preventDefault();
    setBusy(true);
    setErr("");
    try { navigate(await invitationPath(openId, "ledger")); }
    catch (error) { setErr(error.message); }
    finally { setBusy(false); }
  }

  return <Setup title="Callbreak Ledger" choices={["New", "Open", "Restore"]} value={panel}
    onChange={next => { setPanel(next); setErr(""); }} error={err}>
    <form hidden={panel !== "New"} onSubmit={onCreate}>
      <label>Ledger name<input value={name} required maxLength={80} onChange={event => setName(event.target.value)} /></label>
      <div className="setup-players">{players.map((player, index) => <label key={index}>
        {index ? "Seat " + (index + 1) : "Seat 1 · Owner"}
        <input required maxLength={80} value={player} aria-label={"Player " + (index + 1)}
          onFocus={event => event.target.select()}
          onChange={event => setPlayers(players.map((value, i) => i === index ? event.target.value : value))} />
      </label>)}</div>
      <p className="setup-hint">Use four different names. Share the link only with your group.</p>
      <details className="setup-options">
        <summary>Scoring &amp; dealer</summary>
        <PayoutFields />
        <label>First dealer<select value={startDealerIndex} onChange={event => setStartDealerIndex(Number(event.target.value))}>
          {players.map((player, i) => <option key={i} value={i}>{player.trim() || "Player " + (i + 1)}</option>)}
        </select></label>
        <label className="setup-check">
          <input type="checkbox" checked={autoAwardEnabled} onChange={event => setAutoAwardEnabled(event.target.checked)} />
          Auto-award rounds 1–4 when bids total &lt; 10
        </label>
      </details>
      <button className="primary-action" disabled={busy}>{busy ? "Creating…" : "Create Ledger"}</button>
    </form>
    <form hidden={panel !== "Open"} onSubmit={openLedger}>
      <label>Room code or ledger link<input name="ledger-invite" required inputMode="numeric" value={openId} placeholder="Six-digit code or link" autoCapitalize="none"
        spellCheck="false" onChange={event => setOpenId(event.target.value)} /></label>
      <button className="primary-action" disabled={busy}>Open Ledger</button>
    </form>
    <form hidden={panel !== "Restore"} onSubmit={onRestore}>
      <p className="setup-hint">Restore scores, balances and history under a new link.</p>
      <label>Ledger backup<input type="file" accept=".json,application/json" required
        onChange={event => setBackupFile(event.target.files[0])} /></label>
      <button className="primary-action" disabled={busy}>Restore Backup</button>
    </form>
  </Setup>;
}
