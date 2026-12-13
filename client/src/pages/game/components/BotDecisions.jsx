import React, { useState } from "react";
import { suits } from "./gameLogExport.js";

function Choice({ value }) {
  if (typeof value === "number") return value;
  const [symbol, name] = suits[value[0]];
  return <span data-suit={value[0]} aria-label={value.slice(1) + " of " + name}>{value.slice(1)}{symbol}</span>;
}

export default function BotDecisions({ deal }) {
  const bots = deal.players.flatMap((player, seat) =>
    deal.botDecisions.some(note => note.seat === seat) ? [{ ...player, seat }] : []);
  const [selected, select] = useState(bots[0].seat);
  const notes = deal.botDecisions.filter(note => note.seat === selected);
  return <details className="bot-notes">
    <summary>Bot decisions</summary>
    <div className="bot-picker" role="group" aria-label="Bot to review">
      {bots.map(({ name, seat }) =>
        <button key={seat} aria-pressed={selected === seat} onClick={() => select(seat)}>{name}</button>)}
    </div>
    <p>Estimates use the bot’s cards and public play at the time. Seats are numbered from the top row.</p>
    <ol aria-label={deal.players[selected].name + " decisions"}>
      {notes.map(({ trick, value, alternative, samples, reason }) =>
        <li key={trick}>
          <div>
            <strong>{trick ? "Trick " + trick : "Bid"} · <Choice value={value} /></strong>
            {alternative != null && <span>Next best · <Choice value={alternative} /></span>}
            {samples > 0 && <small>{samples} scenarios</small>}
          </div>
          <p>{reason}</p>
        </li>)}
    </ol>
  </details>;
}
