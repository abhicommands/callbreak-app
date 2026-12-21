import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import CardFace, { Suit } from "../online/CardFace.jsx";
import { suits } from "../game/components/gameLogExport.js";
import { finalFrame, frameAt, playable, TRICK_FRAMES } from "./frames.js";
import "./replay.css";

const cardName = card => card.slice(1) + " of " + suits[card[0]][1];

function Rack({ item, active, won }) {
  const { player, holder, cards } = item;
  const sub = player.id !== holder.id;
  return <div className="rp-hand" role="group" aria-label={holder.name + "’s hand"}
    data-active={active || undefined} data-won={won || undefined}>
    <div className="rp-name">
      <strong title={holder.name}>{holder.name}</strong>
      <span aria-label={item.won + " won, bid " + player.bid}>{item.won} / {player.bid ?? "–"}</span>
    </div>
    {sub && <small>Playing for {player.name}</small>}
    <div className="rp-cards">
      {cards.map(card => <span key={card} data-suit={card[0]} data-card={card} title={cardName(card)} aria-label={cardName(card)}>
        {card.slice(1)}<Suit suit={card[0]} />
      </span>)}
      {!cards.length && <small>Hand complete</small>}
    </div>
  </div>;
}

function Table({ round, frame }) {
  const { index, plays, next, winner, seats } = frameAt(round, frame);
  const status = winner ? winner.name + " won trick " + (index + 1) :
    next.name + (plays.length ? " to play" : " leads trick " + (index + 1));
  return <div className="rp-table">
    {seats.map(item => <Rack key={item.seat} item={item}
      active={item.seat === next?.seat} won={item.seat === winner?.seat} />)}
    <section className="rp-center" aria-label="Cards on the table">
      <div className="rp-pile">
        {round.tricks[index].plays.map((play, i) => <div className="rp-place" key={play.card} data-seat={play.seat}>
          {i < plays.length ? <>
            <span className="playing-card" data-suit={play.card[0]} data-winner={play === winner || undefined}
              role="img" aria-label={play.name + " played " + cardName(play.card)}>
              <CardFace card={play.card} />
            </span>
            <strong>{play.name}</strong>
          </> : <><span className="rp-slot" aria-hidden="true">{i + 1}</span><span>{play.name}</span></>}
        </div>)}
      </div>
      <div className="rp-comment" role="status" data-winner={Boolean(winner) || undefined}>{status}</div>
    </section>
  </div>;
}

function Award({ round }) {
  return <section className="rp-award">
    <h2>Automatic award</h2><p>No cards were played.</p>
    {round.players.map(p => <div key={p.id}><strong>{p.name}</strong><span>Bid {p.bid}</span><b>+{p.points}</b></div>)}
  </section>;
}

export default function GameReplay({ number, rounds, startRound, startFrame = 0, onClose }) {
  const dialog = useRef(null);
  const logs = rounds.filter(row => playable(row) || row.autoAward);
  const [index, setIndex] = useState(() => Math.max(0, logs.findIndex(r => r.round === startRound)));
  const [frame, setFrame] = useState(startFrame);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const round = logs[index];
  const last = finalFrame(round);
  const atEnd = index === logs.length - 1 && frame === last;
  const trick = Math.floor(frame / TRICK_FRAMES) + 1;
  const delay = round.autoAward || frame === last ? 2600 : frame % TRICK_FRAMES === 4 ? 1750 : 920;

  useEffect(() => {
    const element = dialog.current;
    element.showModal();
    const pause = () => { if (document.hidden) setPlaying(false); };
    document.addEventListener("visibilitychange", pause);
    return () => {
      document.removeEventListener("visibilitychange", pause);
      element.close();
    };
  }, []);

  useEffect(() => {
    if (!playing) return;
    const timer = setTimeout(() => {
      if (atEnd) setPlaying(false);
      else if (frame === last) {
        setIndex(index + 1);
        setFrame(0);
      } else setFrame(frame + 1);
    }, delay / speed);
    return () => clearTimeout(timer);
  }, [playing, atEnd, frame, last, index, speed, delay]);

  function seek(position, nextIndex = index) {
    setPlaying(false);
    setIndex(nextIndex);
    setFrame(position);
  }
  function step(delta) {
    if (delta > 0 && frame === last) {
      if (!atEnd) seek(0, index + 1);
    } else if (delta < 0 && frame === 0) {
      if (index > 0) seek(finalFrame(logs[index - 1]), index - 1);
    } else seek(frame + delta);
  }
  function toggle() {
    if (!playing && atEnd) seek(0, 0);
    setPlaying(!playing);
  }
  return createPortal(<dialog ref={dialog} className="game-replay" aria-label="Game replay"
    onCancel={onClose} onKeyDown={event => {
      if (event.target.matches("select, input")) return;
      if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
        event.preventDefault();
        step(event.key === "ArrowRight" ? 1 : -1);
      }
    }}>
    <header className="rp-header">
      <strong>Game {number}<span> · Replay</span></strong>
      <select aria-label="Replay round" value={round.round}
        onChange={e => seek(0, logs.findIndex(r => r.round === Number(e.target.value)))}>
        {logs.map(r => <option key={r.round} value={r.round}>Round {r.round}</option>)}
      </select>
      {!round.autoAward && <select aria-label="Replay trick" value={trick}
        onChange={e => seek((Number(e.target.value) - 1) * TRICK_FRAMES)}>
        {round.tricks.map((_, i) => <option key={i} value={i + 1}>Trick {i + 1}</option>)}
      </select>}
      <button type="button" aria-label="Close replay" onClick={onClose}>×</button>
    </header>
    {round.autoAward ? <Award round={round} /> : <Table round={round} frame={frame} />}
    <footer className="rp-controls">
      <input type="range" aria-label="Replay position" min={0} max={last} disabled={!last} value={frame}
        aria-valuetext={round.autoAward ? "Automatic award" : "Trick " + trick + ", " + frame % TRICK_FRAMES + " cards played"}
        onChange={e => seek(Number(e.target.value))} />
      <div>
        <small>Won / Bid</small>
        <button aria-label="Previous card" disabled={!frame && !index} onClick={() => step(-1)}>‹</button>
        <button className="rp-toggle" aria-label={playing ? "Pause replay" : "Play replay"} onClick={toggle}>
          <svg width="18" height="18" viewBox="0 0 18 18" fill="currentColor" aria-hidden="true">
            <path d={playing ? "M3 2h4v14H3zm8 0h4v14h-4z" : "M4 2l12 7-12 7z"} />
          </svg>{playing ? "Pause" : atEnd ? "Restart" : "Play"}
        </button>
        <button aria-label="Next card" disabled={atEnd} onClick={() => step(1)}>›</button>
        <select aria-label="Replay speed" value={speed} onChange={e => setSpeed(Number(e.target.value))}>
          {[.5, 1, 1.5, 2, 4].map(n => <option value={n} key={n}>{n}×</option>)}
        </select>
      </div>
    </footer>
  </dialog>, document.body);
}
