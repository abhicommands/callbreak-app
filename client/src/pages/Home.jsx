import React, { useRef, useState } from "react";
import Setup from "./Setup.jsx";
import { useNavigate } from "react-router-dom";
import { editorStorageKey, recoveryStorageKey, setupLedger } from "../api.js";

export default function Home() {
  const [panel, setPanel] = useState(() => new URLSearchParams(location.search).has("open") ? "Open" : "New");
  const [name, setName] = useState("Callbreak Series");
  const [players, setPlayers] = useState([
    "Player 1",
    "Player 2",
    "Player 3",
    "Player 4",
  ]);
  const [weights, setWeights] = useState(["1", "2", "3"]); // strings for easy typing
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
    // Keep locally generated credentials available even if the setup response is lost.
    localStorage.setItem(editorStorageKey(attempt.seriesId), attempt.editorKey);
    sessionStorage.setItem(recoveryStorageKey(attempt.seriesId), attempt.recoveryKey);
    try {
      await attempt.submit();
    } catch (error) {
      if (error.status && error.status < 500) {
        localStorage.removeItem(editorStorageKey(attempt.seriesId));
        sessionStorage.removeItem(recoveryStorageKey(attempt.seriesId));
        pending.current = null;
      }
      throw error;
    }
    navigate(`/ledger/${attempt.seriesId}`);
  }

  async function onCreate() {
    try {
      setBusy(true);
      setErr("");

      if (players.some((p) => !p.trim()))
        throw new Error("All 4 player names are required.");

      const parsedWeights = weights.map((w) => {
        if (w === "" || w == null) throw new Error("Weights cannot be empty.");
        const n = Number(w);
        if (!Number.isFinite(n) || n < 0)
          throw new Error("Weights must be non-negative numbers.");
        return n;
      });
      if (parsedWeights.length !== 3)
        throw new Error("Provide exactly 3 weight values.");

      await submit({
        name,
        rulesVersion: 2,
        players,
        weights: parsedWeights,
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

  function openLedger(event) {
    event.preventDefault();
    const match = openId.trim().toLowerCase().match(/(?:^|\/(ledger|group)\/)([a-f0-9]{32})\/?$/);
    if (match) navigate("/" + (match[1] ?? "ledger") + "/" + match[2]);
    else setErr("Enter a ledger link or series ID.");
  }

  return <Setup title="Callbreak Ledger" choices={["New", "Open", "Restore"]} value={panel}
    onChange={next => { setPanel(next); setErr(""); }} error={err}>
    <form hidden={panel !== "New"} onSubmit={event => { event.preventDefault(); onCreate(); }}>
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
        <div className="setting-fields weights">{["2nd", "3rd", "4th"].map((place, i) =>
          <label key={place}>{place} pays
            <input type="number" min="0" max="10000" step=".001" required inputMode="decimal" value={weights[i]}
              onChange={event => setWeights(weights.map((value, index) => i === index ? event.target.value : value))} />
          </label>)}</div>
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
      <label>Ledger link or ID<input required value={openId} placeholder="Paste your link" autoCapitalize="none"
        spellCheck="false" onChange={event => setOpenId(event.target.value)} /></label>
      <button className="primary-action">Open Ledger</button>
    </form>
    <form hidden={panel !== "Restore"} onSubmit={onRestore}>
      <p className="setup-hint">Restore scores, balances and history under a new link.</p>
      <label>Ledger backup<input type="file" accept=".json,application/json" required
        onChange={event => setBackupFile(event.target.files[0])} /></label>
      <button className="primary-action" disabled={busy}>Restore Backup</button>
    </form>
  </Setup>;
}
