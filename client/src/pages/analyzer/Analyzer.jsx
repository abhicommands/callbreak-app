import React, { useEffect, useRef, useState } from "react";
import { createSession } from "./session.js";
import GameReview from "./GameReview.jsx";
import "./analyzer.css";

function SourceForm({ start, error, clearError, busy, reset }) {
  const [ledger, setLedger] = useState(false);
  const [file, setFile] = useState(null);
  const [code, setCode] = useState("");
  const [rates, setRates] = useState(["5", "10", "15"]);
  const [minimum, setMinimum] = useState("9");
  function submit(event) {
    event.preventDefault();
    start(ledger ? { code } : { file, weights: rates.map(Number), minimumBid: Number(minimum) });
  }
  return <section className="an-intro">
    <header>
      <div className="an-mark" aria-hidden="true">♠</div>
      <h1>Callbreak Analyzer</h1>
      <p>Revisit the calls, compare legal plays and see who stood to gain from each decision.</p>
    </header>
    <div className="an-panel an-source">
      <div className="an-tabs" role="tablist" aria-label="Source">
        {["Game log", "Ledger"].map((text, index) => <button type="button" key={text} id={"source-" + index}
          role="tab" aria-controls="an-source" aria-selected={ledger === Boolean(index)} disabled={!!busy}
          onClick={() => { setLedger(Boolean(index)); if (index) setFile(null); clearError(); }}
          onKeyDown={event => {
            if (["ArrowLeft", "ArrowRight"].includes(event.key)) {
              event.preventDefault();
              const tab = document.getElementById("source-" + (1 - index));
              tab.click();
              tab.focus();
            }
          }}>{text}</button>)}
      </div>
      <div role="tabpanel" id="an-source" aria-labelledby={"source-" + Number(ledger)}>
        <form key={String(ledger)} onSubmit={submit} onChange={clearError}>
          {ledger ? <>
            <label>Ledger link or code
              <input required type="text" value={code} onChange={e => setCode(e.target.value)} placeholder="Paste link or 32-character code"
                spellCheck={false} autoCapitalize="none" autoComplete="off" disabled={!!busy} />
            </label>
            <p>Reads each game’s public history, including side games. In-person entries show scores only.</p>
          </> : <>
            <label>Game log JSON
              <input type="file" accept=".json,application/json" required disabled={!!busy}
                onChange={e => setFile(e.target.files[0])} />
            </label>
            <p>Download one game from Game Log in your ledger. The file stays on this device.</p>
            <details className="an-rates">
              <summary>Table rules · {rates.join(" / ")} payouts</summary>
              <p>Game logs omit these rules. Set the three payout amounts and the combined minimum for rounds 1–4.</p>
              <div>{["2nd", "3rd", "4th"].map((label, i) => <label key={label}>{label}
                <input type="number" required inputMode="decimal" min="0" max="10000" step=".001" value={rates[i]}
                  disabled={!!busy} onChange={event => setRates(rates.map((r, j) => j === i ? event.target.value : r))} />
              </label>)}<label>Minimum
                <select value={minimum} disabled={!!busy} onChange={event => setMinimum(event.target.value)}>
                  {[9, 10, 11, 12, 13].map(n => <option key={n}>{n}</option>)}
                </select>
              </label></div>
            </details>
          </>}
          {error && <p role="alert">{error}</p>}
          {busy ? <div className="an-between"><span role="status">{busy}</span><button type="button" onClick={reset}>Cancel</button></div>
            : <button type="submit" className="an-primary" disabled={ledger ? !code.trim() : !file}>
              {ledger ? "Analyze ledger" : "Analyze game"}</button>}
        </form>
      </div>
    </div>
    <p className="an-foot">Analysis runs in your browser. Nothing is added to your table or ledger.</p>
  </section>;
}

function LedgerSummary({ items }) {
  const players = new Map();
  for (const game of items) for (const player of game.players) {
    const total = players.get(player.id) ?? { ...player, choices: 0, flagged: 0, bidFlags: 0 };
    for (const key of ["choices", "flagged", "bidFlags"]) total[key] += player[key];
    players.set(player.id, total);
  }
  if (items.length < 2 || !players.size) return null;
  return <details className="an-panel an-overview">
    <summary>Across {items.length} games · {items.reduce((n, item) => n + item.reviews, 0)} moves to review</summary>
    <table><thead><tr><th>Player</th><th>Choices</th><th>Review bids</th><th>Review cards</th></tr></thead>
      <tbody>{[...players.values()].map(p => <tr key={p.id}><th>{p.name}{p.bot && " · Bot"}</th>
        <td>{p.choices}</td><td>{p.bidFlags}</td><td>{p.flagged - p.bidFlags}</td></tr>)}</tbody></table>
    <p>Choices exclude forced plays and records without enough information. Flags mark stronger modeled alternatives.</p>
  </details>;
}

export default function Analyzer() {
  const session = useRef(null);
  const [items, setItems] = useState([]);
  const [skipped, setSkipped] = useState([]);
  const [report, setReport] = useState(null);
  const [busy, setBusy] = useState("");
  const [switching, setSwitching] = useState(0);
  const [error, setError] = useState("");
  useEffect(() => () => session.current?.close(), []);

  function reset() {
    session.current?.close();
    session.current = null;
    setReport(null);
    setItems([]);
    setSkipped([]);
    setError("");
    setSwitching(0);
    setBusy("");
  }

  async function start(source) {
    reset();
    let current;
    try {
      current = createSession();
      session.current = current;
      setBusy(source.file ? "Reviewing decisions…" : "Reading ledger…");
      await current.analyze(source,
        (index, length) => setBusy("Reviewing game " + (index + 1) + " of " + length + "…"),
        ({ report, skipped, summary }) => {
          if (current.signal.aborted) return;
          if (skipped) return setSkipped(list => [...list, skipped]);
          setItems(list => [...list, summary]);
          if (report) setReport(report);
        });
    } catch (err) {
      if (!current?.signal.aborted) setError(err.message);
    } finally {
      if (!current?.signal.aborted) setBusy("");
    }
  }

  async function select(number) {
    const current = session.current;
    setSwitching(number);
    setError("");
    try {
      const response = await current.select(number);
      if (!current.signal.aborted) setReport(response.report);
    } catch (err) {
      if (!current.signal.aborted) setError(err.message);
    } finally {
      if (!current.signal.aborted) setSwitching(0);
    }
  }

  return <main className="analyzer">
    {!report ? <SourceForm {...{ start, busy, error, reset }} clearError={() => setError("")} /> : <>
      <div className="an-between an-toolbar">
        <span className="an-kicker">Analyzer</span>
        {items.length > 1 && <select aria-label="Game" value={switching || report.gameNumber} disabled={!!switching}
          onChange={event => select(Number(event.target.value))}>
          {items.map(item => <option key={item.number} value={item.number}>Game {item.number}
            {item.type !== "regular" ? " · Side" : ""} · {item.count ? item.reviews + " to review" : "Scores"}</option>)}
        </select>}
        <button onClick={reset}>New analysis</button>
      </div>
      {(busy || switching > 0) && <p role="status">{switching ? "Opening game " + switching + "…" : busy}</p>}
      {error && <p role="alert">{error}</p>}
      {!!skipped.length && <details className="an-panel an-overview"><summary>{skipped.length} unavailable</summary>
        {skipped.map(item => <p key={item.number}>Game {item.number} · {item.reason}</p>)}</details>}
      <LedgerSummary items={items} />
      <GameReview key={report.gameNumber} game={report} />
    </>}
  </main>;
}
