import React from "react";
import { Card, money, tableStyle, thStyle, tdStyle } from "./ui.js";

export default function SettlementCard({ record }) {
  const { settlement, players, currency } = record;
  const side = record.gameType !== "regular";
  if (record.practice) return <p className="ledger-note">Practice game · No payout</p>;
  if (!record.settlementApplied || (!side && !settlement)) return null;
  // A regular game and each high call have distinct records. Never show
  // the running balance or a combined parent + side amount in this table.
  const amounts = side ? record.payouts : settlement.perPlayerDelta;
  const rows = side ? players : settlement.ranking;
  const byId = new Map(players.map(player => [player.id, player.name]));

  return (
    <Card>
      <h3 style={{ marginTop: 0 }}>Game payouts</h3>
      <table style={tableStyle} aria-label="Game payouts">
        <thead>
          <tr>
            {!side && <th style={thStyle}>#</th>}
            <th style={{ ...thStyle, textAlign: "left" }}>Player</th>
            {!side && <th style={thStyle}>Points</th>}
            <th style={thStyle}>Net</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr key={row.id}>
              {!side && <td style={tdStyle}>{settlement.winnerIds?.includes(row.id) ? 1 : index + 1}</td>}
              <td style={{ ...tdStyle, textAlign: "left" }}>{byId.get(row.id) ?? row.name}</td>
              {!side && <td style={tdStyle}>{Number(row.total).toFixed(1)}</td>}
              <td style={tdStyle}>
                <b className={amounts[row.id] < 0 ? "balance-debit" : "balance-credit"}>{money(amounts[row.id], currency, true)}</b>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}
