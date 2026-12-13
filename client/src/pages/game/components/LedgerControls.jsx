import React, { useState } from "react";
import { money } from "./ui.js";

function TransferList({ transfers, names, currency, waived = false }) {
  if (!transfers.length) return <p>No payments needed.</p>;
  return <ul className="transfers">{transfers.map(({ from, to, amount }) =>
    <li key={from + ":" + to}><span>{names.get(from)} {waived ? "→" : "pays"} {names.get(to)}</span>
      <b>{money(amount, currency)}</b></li>)}</ul>;
}

function WaivedTransfers({ transfers, names, currency }) {
  return <details className="ledger-options">
    <summary>Waived bot balances ({transfers.length})</summary>
    <TransferList transfers={transfers} names={names} currency={currency} waived />
  </details>;
}

export function PaymentReceipts({ game }) {
  if (!game?.payments?.length) return null;
  const names = new Map([...game.players, ...game.inactivePlayers].map((p) => [p.id, p.name]));
  return <details className="ledger-options"><summary>Payment receipts ({game.payments.length})</summary>
    {game.payments.map(({ at, transfers, withoutBots, waivedBotTransfers }, i) => <div key={i}>
      <h4>{withoutBots ? "Settled without bots" : "Paid"} · {new Date(at).toLocaleString()}</h4>
      <TransferList transfers={transfers} names={names} currency={game.currency} />
      {withoutBots && <WaivedTransfers transfers={waivedBotTransfers} names={names} currency={game.currency} />}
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
  const transfers = review?.withoutBots ? review.transfersWithoutBots : review?.transfersDue;

  async function submit(action, payload = {}, expected = revision) {
    setNotice("");
    try {
      await command(action, payload, expected);
      setNotice(action === "mark-paid" ? payload.withoutBots ? "Settled without bots." : "Payment recorded." : "Game ended.");
    } catch (err) { setNotice(err.message); }
    finally { setReview(null); }
  }

  return <div className="ledger-controls">
    {Boolean(summary.transfersDue?.length || summary.botTransfers?.length) && (editorKey
      ? review ? <section><h3>Confirm these payments</h3>
        {review.botTransfers && <label className="settle-without-bots">
          <input type="checkbox" checked={review.withoutBots} disabled={busy}
            onChange={event => setReview({ ...review, withoutBots: event.target.checked })} />
          Settle without bots
        </label>}
        {review.withoutBots && <>
          <p className="ledger-note">Clear all amounts owed to or by bots. Only payments between people remain.</p>
          <WaivedTransfers transfers={review.botTransfers} names={names} currency={game.currency} />
        </>}
        <TransferList transfers={transfers} names={names} currency={game.currency} />
        <button disabled={busy} onClick={() => submit("mark-paid", review.withoutBots ? { withoutBots: true } : {}, review.revision)}>
          {transfers.length ? "Confirm paid" : "Confirm reset"}
        </button>
        <button disabled={busy} onClick={() => setReview(null)}>Cancel</button></section>
        : <button disabled={busy} onClick={() => setReview({
          transfersDue: summary.transfersDue, transfersWithoutBots: summary.transfersWithoutBots,
          botTransfers: summary.botTransfers, withoutBots: false, revision,
        })}>Settle up</button>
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
