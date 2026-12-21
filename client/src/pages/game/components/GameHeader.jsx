import React from "react";
import { payoutLabel } from "../../online/readTableSettings.js";

export default function GameHeader({ game, connected, expanded, onMore }) {
  const number = game.displayNumber ?? game.gameIndex;
  const online = game.mode === "online";
  return <header className="ledger-mast">
    <div className="ledger-meta">
      {online ? <h1>Online Callbreak Ledger</h1> : <span>In person</span>}
      <span className="sync-state" data-online={connected || undefined}>Live sync: {connected ? "Online" : "Reconnecting"}</span>
      <button className="ledger-more" type="button" aria-label="More" aria-expanded={expanded}
        onClick={onMore} title="Sharing and settings">•••</button>
    </div>
    {online ? <h2>Game {number} · {game.name}</h2> : <h1>{game.name}</h1>}
    <div className="ledger-stakes">
      {!online && <strong>Game {number}</strong>}
      <span>Payouts {payoutLabel({ ...game.settlementConfig, currency: game.currency })}</span>
      {game.practice ? <strong>Practice · No balance changes</strong> :
        game.players.some(player => player.bot) && <strong>Bots included in balances</strong>}
    </div>
  </header>;
}
