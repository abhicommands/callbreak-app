import React, { useState } from "react";
import { suits } from "../game/components/gameLogExport.js";
import GameReplay from "../replay/GameReplay.jsx";
import { TRICK_FRAMES } from "../replay/frames.js";
import { actionText, gradeLabels, percent, signed } from "./format.js";

function MiniCard({ card, chosen, dim }) {
  const [symbol, suit] = suits[card[0]];
  return <span className="an-card" data-suit={card[0]} data-chosen={chosen || undefined} data-dim={dim || undefined}
    aria-label={card.slice(1) + " of " + suit + (chosen ? ", played" : "")}>
    {card.slice(1)}<b>{symbol}</b>
  </span>;
}

function Context({ row, decision: d }) {
  const winner = d.trick && row.tricks[d.trick - 1].winner;
  const p = row.players[d.seat];
  return <>
    <div className="an-between an-title" aria-live="polite">
      <h2>{d.actor.name}{p.bot && p.id === d.actor.id && <small> · Bot</small>}</h2>
      <span data-grade={d.grade}>{gradeLabels[d.grade]}</span>
    </div>
    <div className="an-felt">
      <div className="an-between"><b>{d.trick ? "Played " + actionText(d.actual) : "Bid " + d.actual}</b>
        <span>{d.trick ? d.table.length ? "Seat " + (d.table.length + 1) + " of 4" : "Led the trick"
          : row.order ? "Bidder " + (row.order.indexOf(d.seat) + 1) + " of 4" : "Bid order unknown"}</span></div>
      <div className="an-hand" aria-label="Hand at the decision">
        {d.hand.map(card => <MiniCard key={card} card={card} chosen={card === d.actual}
          dim={Boolean(d.trick && card !== d.actual && !d.options.some(o => o.value === card))} />)}
      </div>
      {d.table.length > 0 && <div className="an-table-cards">On table
        {d.table.map(play => <span key={play.seat}>{play.name} <MiniCard card={play.card} /></span>)}</div>}
      <div className="an-seats">
        {row.players.map((player, i) => <div key={i} data-actor={d.seat === i || undefined}>
          <b>{player.name}</b><span>{d.trick ? d.wins[i] + " / " + (d.bids[i] ?? "–") : d.bids[i] ?? "–"}</span>
          {!row.side && <small>{signed(row.totals[i], 1)} pts</small>}
        </div>)}
      </div>
      <small>{d.trick ? "Tricks won / bid before this play" : row.order ? "Bids so far" : "Earlier bids unknown"}{!row.side && " · Starting points"}</small>
    </div>
    <div className="an-actual">
      {d.trick ? <span>Trick {d.trick} went to <b>{row.tricks[d.trick - 1].plays.find(play => play.seat === winner).name}</b>.</span>
        : <span>{p.name} bid <b>{p.bid}</b> and took <b>{p.wins}</b>.</span>}
      {row.side ? <span>{row.players[row.side.bidder].name} {row.players[row.side.bidder].wins >= row.side.bid ? "made" : "missed"} the side call of {row.side.bid}.</span>
        : <span>{p.name} scored <b className={p.points < 0 ? "an-negative" : ""}>{signed(p.points, 1)}</b> this round.</span>}
    </div>
  </>;
}

function Explanation({ row, decision, played, compare, payouts }) {
  const { seat, actual } = decision;
  const [a, b] = [played, compare].map(option => option.effects[seat]);
  const better = compare.score > played.score + 1e-9;
  const preferred = better ? compare : played;
  const [top, other] = better ? [b, a] : [a, b];
  const chosen = actionText(preferred.value);
  const advantage = top.net - other.net;
  const saved = other.loss - top.loss;
  const rival = row.players.filter(p => p.seat !== seat).map(p => ({
    name: p.name, delta: preferred.effects[p.seat].made - (better ? played : compare).effects[p.seat].made,
  })).sort((x, y) => Math.abs(y.delta) - Math.abs(x.delta))[0];
  const objective = !decision.trick && (played.side > .005 || compare.side > .005) ? "success"
    : row.side && decision.trick ? "side-game success" : "making the call";
  let summary;
  if (Math.abs(compare.score - played.score) < 1e-9) {
    summary = "The model sees no meaningful difference between these two choices.";
  } else if (payouts && saved > .01 && top.first < other.first - .005) {
    summary = chosen + " lowers average payments by " + saved.toFixed(2) +
      " but gives up " + percent(other.first - top.first) + " of first-place share.";
  } else if (payouts && advantage > .01) {
    summary = chosen + " improves expected net by " + advantage.toFixed(2) + (saved < -.01
      ? ", at the cost of " + (-saved).toFixed(2) + " more in average payments."
      : saved > .01 ? " and cuts average payments by " + saved.toFixed(2) + "." : ".");
  } else if (payouts && saved > .01) {
    summary = chosen + " cuts average payments by " + saved.toFixed(2) + ". That downside protection matters when the net results are close.";
  } else if (top.made > other.made + .005) {
    summary = chosen + " raises the chance of " + objective + " from " + percent(other.made) + " to " + percent(top.made) + ".";
  } else if (top.first > other.first + .005) {
    summary = chosen + " raises the projected share of first from " + percent(other.first) + " to " + percent(top.first) + ".";
  } else if (top.points > other.points + .005) {
    summary = chosen + " improves the expected round score by " + (top.points - other.points).toFixed(2) + " points.";
  } else {
    summary = chosen + " has a small edge after accounting for the other seats.";
  }
  return <div className="an-reason"><p>{summary}</p>
    {Math.abs(rival.delta) >= .02 && <p>With {chosen}, {rival.name}’s chance of {objective} is{" "}
      {Math.round(Math.abs(rival.delta) * 100)} percentage points {rival.delta < 0 ? "lower" : "higher"} than with {actionText(better ? actual : compare.value)}.</p>}
  </div>;
}

function CardCount({ row, decision }) {
  const [seat, setSeat] = useState("");
  const cards = Object.keys(decision.unseen).filter(card => seat === "" || decision.unseen[card] & (1 << Number(seat)));
  return <details>
    <summary>Card count · {Object.keys(decision.unseen).length} unseen</summary>
    <label>Possible cards<select value={seat} onChange={e => setSeat(e.target.value)}>
      <option value="">All opponents</option>
      {row.players.filter(p => p.seat !== decision.seat).map(p =>
        <option key={p.id} value={p.seat}>{p.name}</option>)}
    </select></label>
    <p>Excludes the player’s own cards and everything already played. Suit and overtake rules narrow down who can hold each card.</p>
    {Object.entries(suits).map(([suit, [symbol, name]]) => {
      const ranks = cards.filter(card => card[0] === suit).map(card => card.slice(1));
      return <div key={suit} className="an-unseen"><span data-suit={suit} aria-label={name}>{symbol}</span>
        <b>{ranks.length}</b> {ranks.join("  ") || "None"}</div>;
    })}
  </details>;
}

function Alternatives({ game, row, decision: d }) {
  const played = d.options.find(o => o.value === d.actual);
  const others = d.options.filter(o => o !== played).sort((a, b) => b.score - a.score);
  const [choice, setChoice] = useState(others[0].value);
  const compare = others.find(o => o.value === choice);
  const actor = played.effects[d.seat];
  const alternative = compare.effects[d.seat];
  const sidePlay = Boolean(row.side && d.trick);
  const bidding = d.kind === "bid";
  const possibleSide = bidding && (played.side > .005 || compare.side > .005);
  const payouts = !game.practice && game.weights.some(w => w > 0) && (!row.rosterChanged || sidePlay || possibleSide);
  const goal = sidePlay ? row.side.bidder === d.seat ? "Make side call" : "Break side call"
    : possibleSide ? "Success" : "Make call";
  const rows = [
    ...(payouts ? [["Expected net", signed(actor.net), signed(alternative.net)],
      ["Average paid", actor.loss.toFixed(2), alternative.loss.toFixed(2)]] : []),
    [goal, percent(actor.made), percent(alternative.made)],
    ...(!sidePlay && !row.rosterChanged ? [["First share", percent(actor.first), percent(alternative.first)]] : []),
    ...(!sidePlay && !possibleSide ? [["Round points", signed(actor.points), signed(alternative.points)]] : []),
    ...(!bidding ? [["Take trick", percent(actor.take), percent(alternative.take)]] : []),
    ...(possibleSide ? [["Side game", percent(played.side), percent(compare.side)]] : []),
    ...(bidding && Math.max(played.award, compare.award) > .005 ?
      [["Auto-award", percent(played.award), percent(compare.award)]] : []),
  ];
  return <>
    <div className="an-compare">
      <div><small>Model pick</small><strong>{actionText(d.best)}</strong></div>
      <label>Compare with<select value={choice} onChange={e => setChoice(bidding ? Number(e.target.value) : e.target.value)}>
        {others.map(o => <option key={o.value} value={o.value}>
          {actionText(o.value)}{o.value === d.best ? " · Top pick" : ""}</option>)}
      </select></label>
    </div>
    <Explanation {...{ row, decision: d, played, compare, payouts }} />
    <table aria-label="Estimated outcomes">
      <thead><tr><th>Estimate</th><th>{actionText(d.actual)} · Actual</th><th>{actionText(choice)}</th></tr></thead>
      <tbody>{rows.map(([label, left, right]) => <tr key={label}><th>{label}</th><td>{left}</td><td>{right}</td></tr>)}</tbody>
    </table>
    {possibleSide && <p>Success means making a regular call or winning a side game as caller or defender. Payments include the regular replay.</p>}
    <details className="an-others">
      <summary>Effect on other players</summary>
      <p>Estimates change from {actionText(d.actual)} to {actionText(choice)}. {sidePlay && "Success for a defender means stopping the caller."}</p>
      <table><thead><tr><th>Player</th><th>{sidePlay || possibleSide ? "Success" : "Make call"}</th><th>{payouts ? "Net change" : sidePlay ? "Take trick" : "Point change"}</th></tr></thead>
        <tbody>{row.players.filter(p => p.seat !== d.seat).map(p => {
          const a = played.effects[p.seat];
          const b = compare.effects[p.seat];
          return <tr key={p.seat}><th>{p.name}</th><td>{percent(a.made)} → {percent(b.made)}</td>
            <td>{payouts ? signed(b.net - a.net) : sidePlay ? percent(a.take) + " → " + percent(b.take) : signed(b.points - a.points)}</td></tr>;
        })}</tbody>
      </table>
    </details>
    {!bidding && <details>
      <summary>Hindsight · Who could win this trick?</summary>
      <p>Using the actual remaining hands and every legal reply, these players could take the trick. This check has no effect on the recommendation.</p>
      {[played, compare].map(o => <p key={o.value}><b>{actionText(o.value)}</b> · {o.winners.map(i =>
        row.tricks[d.trick - 1].plays.find(p => p.seat === i).name).join(", ")}{o.winners.length === 1 ? " only" : ""}</p>)}
      <h3>Replay with the recorded hands</h3>
      <p>Both cards were replayed 32 times with the same hands and varied follow-up moves. Each column shows average final tricks and the chance of {sidePlay ? "winning the side game" : "making the call"}.</p>
      <table aria-label="Replay with recorded hands">
        <thead><tr><th>Player</th><th>{actionText(d.actual)}</th><th>{actionText(choice)}</th></tr></thead>
        <tbody>{row.players.map(p => <tr key={p.id}><th>{p.name}</th>
          {[played, compare].map(o => <td key={o.value}>{o.replay[p.seat].wins.toFixed(1)} · {percent(o.replay[p.seat].made)}</td>)}
        </tr>)}</tbody>
      </table>
    </details>}
    <p className="an-confidence">{d.searched ? "All " + d.samples + " possible hand layouts. The search assumes each simulated player sees all hands."
      : d.samples + " simulated deals per choice"} · {d.options.length} legal choices</p>
  </>;
}

export default function DecisionDetail({ game, row, decision }) {
  const d = decision;
  const [replaying, setReplaying] = useState(false);
  return <>
    <Context row={row} decision={d} />
    <button type="button" onClick={() => setReplaying(true)}>
      <span aria-hidden="true">▶</span> {d.trick ? "Replay this move" : "Replay round"}
    </button>
    {replaying && <GameReplay number={game.gameNumber} rounds={game.rounds} startRound={row.round}
      startFrame={d.trick ? (d.trick - 1) * TRICK_FRAMES + d.table.length + 1 : 0}
      onClose={() => setReplaying(false)} />}
    {d.botNote && <blockquote><b>Bot’s reasoning</b> {d.botNote}</blockquote>}
    {d.grade === "forced" && <p>{d.hand.length === 1 ? "This was the last card in hand."
      : "Only " + actionText(d.actual) + " was legal under the follow, cut and overtake rules."} No alternative to compare.</p>}
    {d.grade === "record" && <p>{!row.order ? "The original bidding order is unavailable." :
      "The recorded bids used different rules."} This bid is shown without a grade.</p>}
    {!!d.options.length && <Alternatives game={game} row={row} decision={d} />}
    <CardCount row={row} decision={d} />
  </>;
}
