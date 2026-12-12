import React, { useEffect, useState } from "react";
import { ledgerPath, request } from "../../../api.js";
import GameTotals, { DealScores } from "./GameTotals.jsx";
import GameLog from "./GameLog.jsx";
import { PaymentReceipts } from "./LedgerControls.jsx";
import { formatBalance } from "./ui.js";

const types = { regular: "Regular", "eight-bid": "Eight-bid", "ten-bid": "Ten-bid" };
const mode = (game) => game.mode === "online" ? "Online" : "In person";
const number = (game) => game.displayNumber ?? game.gameIndex;

function SideResult({ record }) {
  const { players, bidderId, outcome, bid, payouts, multiplier, logs } = record;
  const caller = players.find(({ id }) => id === bidderId);
  const wins = logs?.[0]?.wins;
  return <>
    <h3>Game {number(record)} · {types[record.gameType]}</h3>
    <p>{caller?.name} called {bid} · {outcome === "WIN" ? "Won" : outcome === "LOSS" ? "Lost" : record.status}
      {multiplier != null && " · " + multiplier + "× payout"}</p>
    <table className="online-scores">
      <thead><tr><th scope="col">Player</th>{wins && <th scope="col">Won</th>}<th scope="col">Net payout</th></tr></thead>
      <tbody>{players.map(({ id, name }, seat) => <tr key={id}>
        <th scope="row">{name}</th>
        {wins && <td>{wins[seat]}</td>}
        <td>{formatBalance(payouts?.[id] ?? 0)}</td>
      </tr>)}</tbody>
    </table>
  </>;
}

function Record({ record }) {
  const { game, summary } = record.ledger ?? {};
  const config = record.settlementConfig ?? game.settlementConfig;
  const finished = record.completedAt ?? (game && record.resolvedAt);
  return <article className="game-record">
    <div className="record-meta">
      <span>{mode(record)} · {record.status}</span>
      <span>{config.weights.join(" / ")} × {config.stake}</span>
    </div>
    {record.practice && <p className="practice-note">Practice with bots · No balance changes</p>}
    {game ? <>
      <h3>Game {number(record)} · {game.name}</h3>
      <GameTotals summary={summary} archived={Boolean(game.settlementApplied || game.settlementSkipped || game.closedAt)} />
      {game.settlementSkipped && <p>Payout skipped after substitutions.</p>}
      <DealScores game={game} />
      <PaymentReceipts game={game} />
    </> : <SideResult record={record} />}
    <p className="ledger-note">Started {new Date(record.createdAt).toLocaleString()}
      {finished ? " · Finished " + new Date(finished).toLocaleString() :
        record.resolvedAt && " · Posted " + new Date(record.resolvedAt).toLocaleString()}</p>
    {record.mode === "online" && <GameLog record={record} />}
  </article>;
}

function HistoryBrowser({ path, revision }) {
  const [entries, setEntries] = useState(null);
  const [before, setBefore] = useState(null);
  const [choice, setChoice] = useState("");
  const [result, setResult] = useState(null);
  const [error, setError] = useState("");
  const latest = entries?.find((game) => game.gameType === "regular" && game.settlementApplied)
    ?? entries?.find((game) => game.status === "Posted") ?? entries?.[0];
  const selected = choice || latest?.gameId;
  useEffect(() => {
    const controller = new AbortController();
    request(path, { signal: controller.signal }).then(({ games, nextBefore }) => {
      setBefore(nextBefore);
      setEntries([...games].sort((a, b) => number(b) - number(a)));
      setError("");
    }).catch((err) => {
      if (!controller.signal.aborted) setError(err.message);
    });
    return () => controller.abort();
  }, [path, revision]);
  useEffect(() => {
    if (!selected) return;
    const controller = new AbortController();
    request(path + "/" + selected, { signal: controller.signal }).then((record) => {
      setResult({ id: selected, record });
    }).catch((err) => {
      if (!controller.signal.aborted) setResult({ id: selected, error: err.message });
    });
    return () => controller.abort();
  }, [path, revision, selected]);

  if (error) return <p role="alert">{error}</p>;
  if (!entries) return <p role="status">Loading history…</p>;
  if (!entries.length) return <p>Completed games appear here.</p>;
  return <div className="record-browser">
    <label>Past game
      <select value={selected} onChange={(event) => setChoice(event.target.value)}>
        {entries.map((item) => <option key={item.gameId} value={item.gameId}>
          Game {number(item)} · {types[item.gameType]} · {mode(item)} · {new Date(item.createdAt).toLocaleDateString()} · {item.status}
        </option>)}
      </select>
    </label>
    {before && <button onClick={async () => {
      try {
        const page = await request(path + "?before=" + before);
        setEntries([...entries, ...page.games.reverse()]);
        setBefore(page.nextBefore);
      } catch (err) { setError(err.message); }
    }}>Load older games</button>}
    <div className="record-list" aria-label="Games by number" role="group">
      {entries.map((item) => <button key={item.gameId} aria-pressed={selected === item.gameId}
        onClick={() => setChoice(item.gameId)}>
        <b>Game {number(item)} · {types[item.gameType]}</b>
        <span>{mode(item)} · {item.practice ? "Practice" : item.status}</span>
      </button>)}
    </div>
    {result?.id !== selected ? <p role="status">Loading game…</p> :
      result.error ? <p role="alert">{result.error}</p> : <Record key={selected} record={result.record} />}
  </div>;
}

export default function GameHistory({ game, revision, open, onToggle }) {
  return <div id="game-history" className="ledger-archive">
    <button aria-expanded={open} onClick={onToggle}>
      {game.mode === "online" ? "Game history" : open ? "Hide Game History" : "View Game History"}
      <span aria-hidden="true">{open ? "−" : "＋"}</span>
    </button>
    {open && <HistoryBrowser path={ledgerPath(game.seriesId) + "/history"} revision={revision} />}
  </div>;
}
