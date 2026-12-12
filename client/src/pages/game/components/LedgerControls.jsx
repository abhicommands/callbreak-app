import React, { useState } from "react";
import { money } from "./ui.js";

function TransferList({ transfers, names, currency }) {
  return <ul className="transfers">{transfers.map(({ from, to, amount }) =>
    <li key={from + ":" + to}><span>{names.get(from)} pays {names.get(to)}</span><b>{money(amount, currency)}</b></li>)}</ul>;
}

export function PaymentReceipts({ game }) {
  if (!game?.payments?.length) return null;
  const names = new Map([...game.players, ...game.inactivePlayers].map((p) => [p.id, p.name]));
  return <details className="ledger-options"><summary>Payment receipts ({game.payments.length})</summary>
    {game.payments.map(({ at, transfers }, i) => <div key={i}>
      <h4>Paid · {new Date(at).toLocaleString()}</h4>
      <TransferList transfers={transfers} names={names} currency={game.currency} />
    </div>)}
  </details>;
}

export default function LedgerControls({ snapshot, editorKey, busy, command }) {
  const { game, summary, revision, onlineTable, tableEnded } = snapshot;
  const members = [...game.players, ...game.inactivePlayers];
  const names = new Map(members.map((p) => [p.id, p.name]));
  const [review, setReview] = useState(null);
  const [notice, setNotice] = useState("");
  const finished = game.closedAt || game.settlementApplied || game.settlementSkipped || tableEnded;

  async function submit(action, payload = {}, expected = revision) {
    setNotice("");
    try {
      await command(action, payload, expected);
      setNotice(action === "mark-paid" ? "Payment recorded." : "Game ended.");
    } catch (err) { setNotice(err.message); }
    finally { setReview(null); }
  }

  return <div className="ledger-controls">
    {Boolean(summary.transfersDue?.length) && (editorKey
      ? review ? <section><h3>Confirm these payments</h3>
        <TransferList transfers={review.transfers} names={names} currency={game.currency} />
        <button disabled={busy} onClick={() => submit("mark-paid", {}, review.revision)}>Confirm paid</button>
        <button disabled={busy} onClick={() => setReview(null)}>Cancel</button></section>
        : <button disabled={busy} onClick={() => setReview({ transfers: summary.transfersDue, revision })}>Settle up</button>
      : <TransferList transfers={summary.transfersDue} names={names} currency={game.currency} />)}
    <PaymentReceipts game={game} />
    {editorKey && !onlineTable && !finished && !summary.pendingTie?.length && <details className="ledger-options">
      <summary>End current game</summary><p>Keep recorded payouts and skip the remaining deals.</p>
      <button disabled={busy} onClick={() => {
        if (window.confirm("End this game without posting a final payout?")) submit("finish-group-game");
      }}>End this game</button></details>}
    {notice && <p role="status">{notice}</p>}
  </div>;
}
