import React, { useEffect, useState } from "react";
import { ledgerPath, request } from "../../../api.js";
import Scorecard, { CallScorecard } from "./Scorecard.jsx";
import GameLog from "./GameLog.jsx";
import { PaymentReceipts } from "./LedgerControls.jsx";
import SettlementCard from "./SettlementCard.jsx";

const types = { regular: "Regular", "eight-bid": "Eight-bid", "ten-bid": "Ten-bid" };
const mode = (game) => game.mode === "online" ? "Online" : "In person";
const number = (game) => game.displayNumber ?? game.gameIndex;

function Record({ record }) {
  const { game, summary } = record.ledger ?? {};
  const { players, bidderId, outcome, bid, logs } = record;
  return <article className="game-record">
    <h3>Game {number(record)} · {game?.name ?? types[record.gameType]}</h3>
    {game ? <Scorecard game={game} summary={summary} /> :
      <CallScorecard players={players.map((player, seat) => ({ ...player, wins: logs?.[0]?.wins?.[seat] }))}
        caller={{ id: bidderId, bid }} outcome={outcome} />}
    {record.mode === "online" && <GameLog record={record} />}
    <SettlementCard record={record} />
    {game && <PaymentReceipts game={game} />}
  </article>;
}

function HistoryBrowser({ path, revision, current }) {
  const [entries, setEntries] = useState(null);
  const [before, setBefore] = useState();
  // Keep this game open if the host starts another while the log is on screen.
  const [choice, setChoice] = useState(current ?? "");
  const [result, setResult] = useState(null);
  const [error, setError] = useState("");
  const latest = entries?.find((game) => game.gameId === current)
    ?? entries?.find((game) => game.gameType === "regular" && game.settlementApplied)
    ?? entries?.find((game) => game.status === "Posted") ?? entries?.[0];
  const selected = choice || latest?.gameId;
  useEffect(() => {
    const controller = new AbortController();
    request(path, { signal: controller.signal }).then(({ games, nextBefore }) => {
      // A live update refreshes the newest page. Preserve the cursor of
      // older pages already loaded, including a null cursor at the end.
      setBefore(previous => previous === undefined ? nextBefore : previous);
      setEntries(previous => {
        const seen = new Map((previous ?? []).map(game => [game.gameId, game]));
        for (const game of games) seen.set(game.gameId, game);
        return [...seen.values()].sort((a, b) => number(b) - number(a));
      });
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
        setEntries(previous => {
          const seen = new Set(previous.map(g => g.gameId));
          return [...previous, ...page.games.reverse().filter(g => !seen.has(g.gameId))];
        });
        setBefore(page.nextBefore);
      } catch (err) { setError(err.message); }
    }}>Load older games</button>}
    {result?.id !== selected ? <p role="status">Loading game…</p> :
      result.error ? <p role="alert">{result.error}</p> : <Record key={selected} record={result.record} />}
  </div>;
}

export default function GameHistory({ game, revision, current }) {
  return <div id="game-history" className="ledger-archive">
    <HistoryBrowser key={game.seriesId} path={ledgerPath(game.seriesId) + "/history"} revision={revision} current={current} />
  </div>;
}
