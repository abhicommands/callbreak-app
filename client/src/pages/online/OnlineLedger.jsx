import React from "react";
import GameTotals, { DealScores } from "../game/components/GameTotals.jsx";
import GameLog from "../game/components/GameLog.jsx";
import "./online.css";

export function OnlineLedger({ game, summary, children }) {
  return <main className="ledger-sheet" id="standings" aria-label="Online ledger">
    {game.settlementSkipped && <p>Scores saved. Automatic payouts are skipped for games with substitutions.</p>}
    <GameTotals summary={summary} />
    <GameLog key={game.gameId} currentGame={game} />
    <DealScores game={game} />
    {children}
  </main>;
}
