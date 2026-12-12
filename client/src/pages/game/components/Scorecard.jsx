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

// Preserve seat order as points change. Former players keep their own column
// if a substitution would otherwise hide points from earlier in the game.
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
  return <Notebook players={players} caller={caller}>
    <tr>{players.map(({ id, wins }) => <td key={id} data-player-id={id}>
      <span className="score-ink" data-ring={id === caller?.id || undefined}
        data-missed={id === caller?.id && outcome === "LOSS" || undefined}>
        {wins ?? (id === caller?.id && outcome ? outcome === "WIN" ? "✓" : "×" : "–")}
      </span>
    </td>)}</tr>
  </Notebook>;
}

export default function Scorecard({ game, summary, board, round }) {
  const live = board?.rows;
  const roster = live ? [...live].sort((a, b) => (a.seat ?? Infinity) - (b.seat ?? Infinity)) :
    [...game.players, ...game.inactivePlayers.filter(({ id }) => summary.scoredPlayerIds?.includes(id))];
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
      const cells = players.map(({ id, bid, deal: score, wins }) => {
        const value = deal?.points?.[id] ?? (current ? score : null);
        const call = current ? bid : deal?.bids?.[id];
        const pending = value == null && call != null;
        return { id, value, pending, call, wins };
      });
      const high = Math.max(...cells.map(cell => cell.value ?? -Infinity));
      return <tr key={i} data-status={game.highBid?.round === i + 1 ? "HIGH_BID" : deal?.status}>
        {cells.map(({ id, value, pending, call, wins }) =>
          <td key={id} data-player-id={id} data-pending={pending || undefined}>
            {pending ? <span className="paper-bid">{current && wins != null ? wins + " / " : ""}{call}</span> :
              value != null && <span className="score-ink" data-missed={value < 0 || undefined}
                data-ring={value === high && high > 0 || undefined}>{points(value)}</span>}
          </td>)}
      </tr>;
    })}
  </Notebook>;
}
