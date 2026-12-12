import React from "react";
import Scorecard from "../game/components/Scorecard.jsx";
import GameLog from "../game/components/GameLog.jsx";
import "./online.css";

export function OnlineLedger({ game, summary, children }) {
  return <main className="ledger-sheet" id="standings" aria-label="Online ledger">
    <Scorecard game={game} summary={summary} />
    <GameLog key={game.gameId} currentGame={game} />
    {children}
  </main>;
}
