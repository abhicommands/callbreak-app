import React, { useEffect, useRef, useState } from "react";
import { Suit } from "../../online/CardFace.jsx";
import GameReplay from "../../replay/GameReplay.jsx";
import { playable, TRICK_FRAMES } from "../../replay/frames.js";
import { gameLogExport, logPlayers, suits } from "./gameLogExport.js";
import BotDecisions from "./BotDecisions.jsx";
import "./gameLogExport.css";

function TrickCard({ trick, seat, player, onReplay }) {
  const index = trick.plays.findIndex((play) => play.seat === seat);
  const play = trick.plays[index];
  const [, suit] = suits[play.card[0]];
  const rank = play.card.slice(1);
  const winner = trick.winner === seat;
  const caller = play.name || player.name;
  const description = [caller, rank + " of " + suit, index === 0 && "lead", winner && "winner"].filter(Boolean).join(", ");
  return <td aria-label={description} title={description}>
    <button type="button" aria-label={"Replay " + description} onClick={() => onReplay(index)} className="record-card" data-suit={play.card[0]} data-won={winner || undefined} data-led={index === 0 || undefined}>
      {rank}<Suit suit={play.card[0]} />
    </button>
    {caller !== player.name && <small title={caller}>{caller}</small>}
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

function TrickControls({ grid }) {
  const [edges, setEdges] = useState(0);
  useEffect(() => {
    const node = grid.current;
    const update = () => setEdges((node.scrollLeft > 1 ? 1 : 0) |
      (node.scrollLeft + node.clientWidth < node.scrollWidth - 1 ? 2 : 0));
    const observer = new ResizeObserver(update);
    observer.observe(node);
    observer.observe(node.firstElementChild);
    node.addEventListener("scroll", update, { passive: true });
    update();
    return () => { observer.disconnect(); node.removeEventListener("scroll", update); };
  }, [grid]);
  function page(direction) {
    const node = grid.current;
    const [names, trick] = node.querySelectorAll("thead th");
    const count = Math.max(1, Math.floor((node.clientWidth - names.offsetWidth) / trick.offsetWidth));
    node.scrollBy({ left: direction * count * trick.offsetWidth,
      behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
  }
  return <footer>
    {!!edges && <button type="button" aria-label="Earlier tricks" disabled={!(edges & 1)} onClick={() => page(-1)}>‹</button>}
    <span className="log-legend-won">Winner</span><span className="log-legend-led">Lead</span>
    <span className="log-help">Tap a card to replay</span>
    {!!edges && <button type="button" aria-label="Later tricks" disabled={!(edges & 2)} onClick={() => page(1)}>›</button>}
  </footer>;
}

function LogViewer({ record, onClose, onReplay }) {
  const { logs } = record;
  const number = record.displayNumber ?? record.gameIndex;
  const [index, setIndex] = useState(logs.length - 1);
  const dialog = useRef(null);
  const grid = useRef(null);
  const deal = logs[index];
  const players = logPlayers(record, deal);
  useEffect(() => {
    const element = dialog.current;
    element.showModal();
    return () => element.close();
  }, []);

  return <dialog ref={dialog} aria-label={"Game " + number + " log"} className="game-log"
    onCancel={onClose}>
    <div className="log-toolbar">
      <header>
        <strong>Game {number}<span> · Game Log</span></strong>
        {playable(deal) && <button type="button" className="log-replay" onClick={() => onReplay(deal.round, 0)}>
          <span aria-hidden="true">▶</span> Replay</button>}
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
    </div>
    <div className="log-content" key={index}>
      {deal.autoAward ? <div className="auto-award-note">
        <p>Bids totaled 9. Everyone received their bid + 0.1 without playing.</p>
        <table aria-label={"Round " + deal.round + " auto-award"}>
          <thead><tr><th scope="col">Player</th><th scope="col">Bid</th><th scope="col">Points</th></tr></thead>
          <tbody>{players.map(({ id, name, bid, points }) => <tr key={id}>
            <th scope="row">{name}</th><td>{bid}</td><td>{points}</td>
          </tr>)}</tbody>
        </table>
      </div> : <>
        <div className="log-scroll" ref={grid} tabIndex={0} role="region" aria-label="Cards by trick">
          <table aria-label={"Round " + deal.round + " cards"}>
            <thead><tr><th scope="col"><span className="log-player">Won / Bid</span></th>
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
                {deal.tricks.map((trick, i) => <TrickCard key={i} trick={trick} seat={seat} player={player}
                  onReplay={position => onReplay(deal.round, i * TRICK_FRAMES + position + 1)} />)}
              </tr>)}
            </tbody>
          </table>
        </div>
        <TrickControls grid={grid} />
      </>}
      {deal.botDecisions?.length > 0 && <BotDecisions deal={deal} />}
    </div>
  </dialog>;
}

export default function GameLog({ record }) {
  const [opened, setOpened] = useState(null);
  const [replay, setReplay] = useState(null);
  if (!record.logs?.length) return null;

  function watch(startRound, startFrame = 0) {
    // Keep this recording fixed if a new round finishes during playback.
    const source = opened ?? record;
    setReplay({
      number: source.displayNumber ?? source.gameIndex, startRound, startFrame,
      rounds: source.logs.map(log => ({ ...log, players: logPlayers(source, log) })),
    });
  }

  return <>
    <div className="log-actions">
      <button className="ledger-primary" onClick={() => setOpened(record)}>Game Log</button>
      {record.logs.some(playable) && <button className="ledger-primary" onClick={() => watch()}>
        <span aria-hidden="true">▶</span> Replay game
      </button>}
    </div>
    {opened && <LogViewer record={opened} onClose={() => setOpened(null)} onReplay={watch} />}
    {replay && <GameReplay {...replay} onClose={() => setReplay(null)} />}
  </>;
}
