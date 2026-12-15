import { reviewGame } from "../../../../server/src/services/analysis/reviewGame.js";

// Keep compact inputs for switching games. A long ledger should not hold
// hundreds of full trees of alternative plays in a phone's memory.
const inputs = new Map();
const recent = new Map();

function summarize(report) {
  const players = new Map();
  let count = 0;
  let reviews = 0;
  for (const row of report.rounds) {
    for (const decision of row.decisions) {
      const { id, name } = decision.actor;
      const stats = players.get(id) ?? { id, name, choices: 0, flagged: 0, bidFlags: 0, bot: false };
      stats.bot ||= row.players[decision.seat].bot && row.players[decision.seat].id === id;
      count++;
      if (decision.options.length) stats.choices++;
      if (decision.grade === "review") {
        stats.flagged++;
        reviews++;
        if (decision.kind === "bid") stats.bidFlags++;
      }
      players.set(id, stats);
    }
  }
  return { number: report.gameNumber, type: report.gameType, count, reviews, players: [...players.values()] };
}

self.onmessage = ({ data: { id, input, number, show } }) => {
  try {
    const game = input ?? inputs.get(number);
    const report = recent.get(number) ?? reviewGame(game.log, game.settings);
    const key = report.gameNumber;
    if (input) inputs.set(key, game);
    recent.delete(key);
    recent.set(key, report);
    if (recent.size > 3) recent.delete(recent.keys().next().value);
    self.postMessage({ id, summary: input && summarize(report), report: show && report });
  } catch (error) {
    const message = error instanceof TypeError || error instanceof RangeError
      ? "This game log is incomplete or invalid." : error.message;
    self.postMessage({ id, error: message });
  }
};
