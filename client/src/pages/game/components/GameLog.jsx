import React, { useEffect, useRef, useState } from "react";
import { ledgerPath, request } from "../../../api.js";
import { gameLogExport, logPlayers, suits } from "./gameLogExport.js";
import BotDecisions from "./BotDecisions.jsx";
import "./gameLogExport.css";

function TrickCard({ trick, seat, player }) {
  const index = trick.plays.findIndex((play) => play.seat === seat);
  const play = trick.plays[index];
  const [pip, suit] = suits[play.card[0]];
  const rank = play.card.slice(1);
  const winner = trick.winner === seat;
  const caller = play.name || player.name;
  const description = [caller, rank + " of " + suit, index === 0 && "lead", winner && "winner"].filter(Boolean).join(", ");
  return <td aria-label={description} title={description}>
    <span className="record-card" data-suit={play.card[0]} data-won={winner || undefined} data-led={index === 0 || undefined}>
      {rank}<span>{pip}</span>
    </span>
    {caller !== player.name && <small>{caller}</small>}
  </td>;
}

function downloadLog(record) {
  const data = gameLogExport(record);
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
  const link = document.createElement("a");
  link.download = `callbreak-game-${data.gameNumber}.json`;
  link.href = url;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function LogViewer({ record, onClose }) {
  const { logs } = record;
  const number = record.displayNumber ?? record.gameIndex;
  const [index, setIndex] = useState(logs.length - 1);
  const dialog = useRef(null);
  const deal = logs[index];
  const players = logPlayers(record, deal);
  useEffect(() => {
    const element = dialog.current;
    element.showModal();
    return () => element.close();
  }, []);

  return <dialog ref={dialog} aria-label={"Game " + number + " log"} className="game-log"
    onCancel={onClose}>
    <header>
      <strong>Game {number} · Game Log</strong>
      <button type="button" className="log-export" aria-label="Export game log as JSON"
        title="Download all completed rounds as JSON" onClick={() => downloadLog(record)}>
        <svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none"
          stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4" />
        </svg>JSON
      </button>
      <button type="button" aria-label="Close game log" onClick={onClose}>×</button>
    </header>
    <nav aria-label="Log rounds">
      <button type="button" aria-label="Previous round" disabled={!index} onClick={() => setIndex(index - 1)}>‹</button>
      <h3 aria-live="polite">Round {deal.round}</h3>
      <button type="button" aria-label="Next round" disabled={index === logs.length - 1} onClick={() => setIndex(index + 1)}>›</button>
    </nav>
    {deal.autoAward ? <div className="auto-award-note">
      <p>Bids totaled 9. Everyone received their bid + 0.1 without playing.</p>
      <table aria-label={"Round " + deal.round + " auto-award"}>
        <thead><tr><th scope="col">Player</th><th scope="col">Bid</th><th scope="col">Points</th></tr></thead>
        <tbody>{players.map(({ id, name, bid, points }) => <tr key={id}>
          <th scope="row">{name}</th><td>{bid}</td><td>{points}</td>
        </tr>)}</tbody>
      </table>
    </div> : <>
      <div className="log-scroll" key={index} tabIndex={0} role="region" aria-label="Cards by trick">
        <table aria-label={"Round " + deal.round + " cards"}>
          <thead><tr><th scope="col"><span className="log-player">Player <span>Won / Bid</span></span></th>
            {deal.tricks.map((_, i) => <th key={i} scope="col">{i + 1}</th>)}
          </tr></thead>
          <tbody>
            {players.map((player, seat) => <tr key={player.id}>
              <th scope="row" aria-label={`${player.name}, ${player.wins} tricks won, bid ${player.bid ?? "unknown"}`}>
                <span className="log-player">
                  <span className="log-player-name" title={player.name}>{player.name}</span>
                  <span className="log-count">{player.wins}/{player.bid ?? "–"}</span>
                </span>
              </th>
              {deal.tricks.map((trick, i) => <TrickCard key={i} trick={trick} seat={seat} player={player} />)}
            </tr>)}
          </tbody>
        </table>
      </div>
      <footer><span>Winning card</span><span>Opening card</span></footer>
    </>}
    {deal.botDecisions?.length > 0 && <BotDecisions key={index} deal={deal} />}
  </dialog>;
}

export default function GameLog({ record, currentGame }) {
  const [opened, setOpened] = useState(null);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState("");
  const { seriesId, gameId } = record ?? currentGame;
  const hasLog = record ? record.logs?.length : currentGame.hasGameLog ||
    Object.values(currentGame.roundData).some((deal) => deal.status === "PLAYED");
  if (!hasLog) return null;

  async function viewLog() {
    setLoading(true);
    setMessage("");
    try {
      const selected = record ?? await request(ledgerPath(seriesId) + "/history/" + gameId);
      if (selected.logs?.length) setOpened(selected);
      else setMessage("Card history isn’t available for this game.");
    } catch (error) {
      setMessage(error.message);
    } finally {
      setLoading(false);
    }
  }

  return <>
    <button className="ledger-primary" disabled={loading} onClick={viewLog}>Game Log</button>
    {message && <p role="status">{message}</p>}
    {opened && <LogViewer record={opened} onClose={() => setOpened(null)} />}
  </>;
}
