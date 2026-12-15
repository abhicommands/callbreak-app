import React, { useState } from "react";
import { payoutAmounts } from "../../../../server/src/services/tableSettings.js";
import DecisionDetail from "./DecisionDetail.jsx";
import { actionText, gradeLabels, signed, stepLabel } from "./format.js";

function RoundResults({ row, outcome }) {
  const caller = row.side && row.players[row.side.bidder];
  const title = caller ? caller.name + " called " + caller.bid + (outcome === "WIN" ? " and made it" : " and missed")
    : "Round " + row.round;
  return <section className="an-results">
    <h3>{title}</h3>
    {row.autoAward ? <p>Automatic award. Each player received their bid plus 0.1. No hands were recorded.</p>
      : row.scoreOnly && <p>Only scores were saved. The cards and available alternatives are unknown.</p>}
    <table>
      <thead><tr><th>Player</th><th>Won / bid</th><th>{caller ? "Role" : "Points"}</th><th>{caller ? "Result" : "Total"}</th></tr></thead>
      <tbody>{(row.order ?? [0, 1, 2, 3]).map(seat => {
        const p = row.players[seat];
        const success = caller && (caller === p) === (outcome === "WIN");
        return <tr key={seat}><th>{p.name}{p.bot && " · Bot"}</th><td>{p.wins ?? "–"} / {p.bid}</td>
          <td className={p.points < 0 ? "an-negative" : ""}>{caller ? caller === p ? "Caller" : "Defense" : signed(p.points, 1)}</td>
          <td>{caller ? success ? "Won" : "Lost" : signed(row.totals[seat] + p.points, 1)}</td></tr>;
      })}</tbody>
    </table>
    {row.bidNotes?.map((text, i) => text && <p key={i}><b>{row.players[i].name}</b> · {text}</p>)}
  </section>;
}

function Method({ game }) {
  return <details className="an-method">
    <summary>How estimates work</summary>
    <p>For each choice the model uses the player’s own hand, known bids, past rounds and cards already on the table.
      It counts unseen cards, rules out impossible suit holdings and gives more weight to hands consistent with the bids.</p>
    <p>Every legal alternative faces the same possible deals with a mix of cautious, aggressive and unpredictable opponents.
      In small endings the search explores every legal reply, assuming perfect play with the simulated hands visible.
      The recorded opponents’ cards are used only for the separate hindsight check.</p>
    <p>Expected net is average receipts minus payments. Average paid includes payouts on losses, with zero for a win.
      First share splits tied wins. The model favors expected net with an extra 20% cost for payments, plus smaller adjustments for
      first place, points and close rivals. It uses 32 possible paths for unplayed regular rounds, including doubles and special wins.</p>
    <p>On a high call the caller must make the target. Defenders want to break it. Bid estimates include the regular replay.
      Card estimates in a side game cover its payout alone. A total of nine awards bid + 0.1 in rounds 1–4 when allowed.
      The combined minimum is {Math.max(9, game.minimumBid)} in those rounds and off in round 5.</p>
    <p>Review marks a stronger modeled alternative after a margin for sampling noise. Close calls can go either way.
      The estimates can be wrong. Several moves can affect the same payout, so their differences should never be added up.</p>
  </details>;
}

function Explorer({ game, steps, players, mainStep }) {
  const [player, setPlayer] = useState("");
  const [round, setRound] = useState("");
  const [filter, setFilter] = useState("");
  const [selected, setSelected] = useState(mainStep.key);
  const matches = steps.filter(({ row, decision: d }) => (!player || d.actor.id === player) &&
    (!round || String(row.round) === round) && (!filter || (filter === "review" ? d.grade === filter : d.kind === filter)));
  if (filter === "review") matches.sort((a, b) => b.decision.swing - a.decision.swing);
  const index = Math.max(0, matches.findIndex(s => s.key === selected));
  const active = matches[index];
  const change = update => event => {
    update(event.target.value);
    setSelected("");
  };
  return <>
    <div className="an-filters">
      <label>Player<select value={player} onChange={change(setPlayer)}>
        <option value="">All players</option>{players.map(p => <option key={p.id} value={p.id}>
          {p.name}{p.bot ? " · Bot" : ""} · {p.flags} to review</option>)}
      </select></label>
      {game.rounds.length > 1 && <label>Round<select value={round} onChange={change(setRound)}>
        <option value="">All rounds</option>
        {game.rounds.filter(r => r.decisions.length).map(r => <option key={r.round} value={r.round}>Round {r.round}</option>)}
      </select></label>}
      <label>Show<select value={filter} onChange={change(setFilter)}>
        <option value="">All decisions</option><option value="review">To review</option>
        <option value="bid">Bids</option><option value="play">Cards</option>
      </select></label>
    </div>
    {!active ? <p className="an-panel">No decisions match these filters.</p> :
      <div className="an-workbench">
        <aside className="an-panel an-rail">
          <div className="an-between"><strong>{filter === "review" ? "Largest impact" : "Decisions"}</strong>
            <small>{index + 1} / {matches.length}</small></div>
          <div className="an-timeline">
            {matches.map(step => {
              const { decision: d, key } = step;
              return <button key={key} onClick={() => setSelected(key)}
                ref={node => {
                  if (node && key === active.key) {
                    const list = node.parentElement;
                    if (node.offsetTop < list.scrollTop || node.offsetTop + node.offsetHeight > list.scrollTop + list.clientHeight) {
                      list.scrollTop = node.offsetTop - list.clientHeight / 2;
                    }
                  }
                }}
                aria-current={key === active.key ? "step" : undefined}>
                <span><small>{stepLabel(step)}</small><b>{d.actor.name} · {actionText(d.actual)}</b></span>
                <small data-grade={d.grade}>{gradeLabels[d.grade]}</small>
              </button>;
            })}
          </div>
        </aside>
        <section className="an-panel an-focus" aria-label="Decision review">
          <div className="an-stepper">
            <button aria-label="Previous decision" disabled={!index} onClick={() => setSelected(matches[index - 1].key)}>‹</button>
            <select aria-label="Decision" value={active.key} onChange={e => setSelected(e.target.value)}>
              {matches.map((step, i) => <option key={step.key} value={step.key}>
                {i + 1}. {stepLabel(step)} · {step.decision.actor.name} · {actionText(step.decision.actual)}
                {step.decision.grade === "review" ? " · Review" : ""}
              </option>)}
            </select>
            <button aria-label="Next decision" disabled={index === matches.length - 1}
              onClick={() => setSelected(matches[index + 1].key)}>›</button>
          </div>
          <DecisionDetail key={active.key} game={game} {...active} />
        </section>
      </div>}
  </>;
}

function GameReview({ game }) {
  const players = new Map();
  const steps = game.rounds.flatMap(row => row.decisions.map((decision, index) => {
    const p = row.players[decision.seat];
    const actor = decision.actor;
    if (!players.has(actor.id)) players.set(actor.id, { ...actor, bot: p.id === actor.id && p.bot, flags: 0 });
    if (decision.grade === "review") players.get(actor.id).flags++;
    return { key: row.round + "/" + index, decision, row };
  }));
  const flagged = steps.filter(s => s.decision.grade === "review");
  const mainStep = flagged.sort((a, b) => b.decision.swing - a.decision.swing)[0] ?? steps[0];
  const side = game.rounds[0]?.side;
  return <>
    <div className="an-panel an-summary">
      <div className="an-between">
        <div><div className="an-kicker">{side ? "Side game · Call " + side.bid : game.mode === "manual" ? "In person" : "Online"} · {game.status}</div>
          <h1>Game {game.gameNumber}</h1></div>
        <div className="an-counts"><strong>{flagged.length} to review</strong><span>{steps.length} decisions</span></div>
      </div>
      <div className="an-between an-meta">
        <span>{game.practice ? "Practice" : "Payouts · " + (game.currency ? game.currency + " " : "") +
          payoutAmounts(game).join(" / ") + (game.currency ? "" : " units")}</span>
        {steps.length > 0 && <span>Estimates only</span>}
      </div>
      {game.rounds.some(row => row.missingScores) && <p>Earlier rounds are missing. Estimates start with zero for any missing scores.</p>}
      {game.rounds.some(row => row.rosterChanged) && <p>The lineup changed. After a change, ordinary plays are compared by points.</p>}
      {!!game.rounds.length && <details className="an-scorecard" open={!steps.length}>
        <summary>Recorded results</summary>
        {game.rounds.map(row => <RoundResults key={row.round} row={row} outcome={game.outcome} />)}
      </details>}
      {!game.rounds.length && <p>There are no completed deals with recorded results in this game yet.</p>}
    </div>
    {!!steps.length && <><Explorer {...{ game, steps, players: [...players.values()], mainStep }} /><Method game={game} /></>}
  </>;
}

export default React.memo(GameReview);
