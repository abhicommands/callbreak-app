import React from "react";
import "./scorecard.css";

const points = value => value == null ? "" : value.toFixed(1);

function Player({ player, call }) {
  const initials = player.name.trim().split(/\s+/).slice(0, 2).map(word => Array.from(word)[0]).join("");
  return <th scope="col" data-player-id={player.id} aria-label={player.name} title={player.name}>
    <span className="paper-avatar" aria-hidden="true">{initials}</span>
    <span className="paper-name">{player.name}</span>
    {call && <span className="paper-call" aria-label={"Called " + call}>{call}</span>}
  </th>;
}

function Notebook({ players, caller, children, totals, leaders = [] }) {
  return <div className="notebook">
    <div className="paper-scroll">
      <table aria-label="Scorecard" className="paper-table" style={{ "--players": players.length }}>
        <thead><tr>{players.map(player => <Player key={player.id} player={player}
          call={caller?.id === player.id && caller.bid} />)}</tr></thead>
        <tbody>{children}</tbody>
        {totals && <tfoot><tr>{players.map(({ id, total, confirmed }) =>
          <td key={id} data-player-id={id} data-leading={leaders.includes(id) || undefined}
            data-confirmed={points(confirmed)}
            title={confirmed !== total ? points(confirmed) + " confirmed" : undefined}>
            {points(total)}
          </td>)}</tr></tfoot>}
      </table>
    </div>
  </div>;
}

export function CallScorecard({ players, caller, outcome }) {
  const first = players.findIndex(player => player.id === caller?.id);
  const ordered = first > 0 ? [...players.slice(first), ...players.slice(0, first)] : players;
  return <Notebook players={ordered} caller={caller}>
    <tr>{ordered.map(({ id, wins }) => <td key={id} data-player-id={id}>
      <span className="score-ink" data-missed={id === caller?.id && outcome === "LOSS" || undefined}>
        {wins ?? (id === caller?.id && outcome ? outcome === "WIN" ? "✓" : "×" : "–")}
      </span>
    </td>)}</tr>
  </Notebook>;
}

export default function Scorecard({ game, summary, board, round }) {
  const live = board?.rows;
  const roster = live ? [...live] :
    [...game.players, ...game.inactivePlayers.filter(({ id }) => summary.scoredPlayerIds?.includes(id))];
  // Keep the opening order fixed as scores change. Substitutes get separate columns.
  const opening = new Map(game.roundInfo[1].bidderOrder.map((id, index) => [id, index]));
  const column = player => opening.get(player.id) ?? opening.size + (player.seat ?? 4);
  roster.sort((a, b) => column(a) - column(b));
  const players = roster.map(player => {
    const confirmed = summary.totalsPoints[player.id] ?? 0;
    const total = player.points ?? (game.mode !== "online" ? summary.projectedPoints?.[player.id] : null) ?? confirmed;
    return { ...player, confirmed, total };
  });
  const best = Math.max(...players.map(p => p.total));
  const leading = players.filter(p => p.total === best).map(p => p.id);
  const leaders = summary.settlement?.winnerIds ?? (leading.length === players.length ? [] : leading);
  return <Notebook players={players} totals leaders={leaders}>
    {Array.from({ length: game.rounds }, (_, i) => {
      const deal = game.roundData[i + 1];
      const current = live && round === i + 1;
      return <tr key={i} data-status={game.highBid?.round === i + 1 ? "HIGH_BID" : deal?.status}>
        {players.map(({ id, bid, deal: score, wins }) => {
          const value = deal?.points?.[id] ?? (current ? score : null);
          const call = current ? bid : deal?.bids?.[id];
          const pending = value == null && call != null;
          return <td key={id} data-player-id={id} data-pending={pending || undefined}>
            {pending ? <span className="paper-bid">{current && wins != null ? wins + " / " : ""}{call}</span> :
              value != null && <span className="score-ink" data-missed={value < 0 || undefined}>
                {points(value)}
              </span>}
          </td>;
        })}
      </tr>;
    })}
  </Notebook>;
}
