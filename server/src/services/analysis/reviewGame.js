import { DECK } from "../callbreakCards.js";
import { possibleOwners, seats } from "../botInference.js";
import { onlineMinimum } from "../tableSettings.js";
import { compare } from "./choices.js";
import { hindsight } from "./hindsight.js";
import { projection } from "./projections.js";
import { readLog } from "./records.js";

function startingPosition(game, round, history) {
  const earlier = round.players.map(({ id }) => history.flatMap(r => r.players.filter(p => p.id === id)));
  const previousPoints = earlier.map(rows => rows.map(p => p.points));
  const habits = earlier.map(rows => {
    const played = rows.filter(p => p.wins != null);
    return played.reduce((n, p) => n + Math.max(-2, Math.min(2, p.wins - p.bid - .5)), 0) / (3 + played.length);
  });
  return {
    round: game.interruptedRound ?? round.round, minimumBid: game.minimumBid,
    order: round.order, dealer: round.order?.at(-1), weights: game.weights, stake: game.stake, practice: game.practice,
    previousPoints, habits, totals: previousPoints.map(list => list.reduce((a, b) => a + b, 0)),
    rosterChanged: earlier.some(list => list.length !== history.length),
    bids: seats.map(() => null), wins: seats.map(() => 0), tricks: [], trick: [],
  };
}

function reviewRound(game, round, history) {
  const { notes, ...row } = round;
  const decisions = [];
  const view = startingPosition(game, round, history);
  const result = { ...row, decisions, totals: view.totals, rosterChanged: view.rosterChanged,
    missingScores: history.length < view.round - 1 };
  if (round.autoAward || round.scoreOnly) {
    result.bidNotes = round.players.map(p => notes.get(p.seat + "/0"));
    return result;
  }
  const total = round.players.reduce((n, p) => n + p.bid, 0);
  const legacy = total < onlineMinimum(view.minimumBid, view.round) ||
    (!round.side && ((total === 9 && view.round < 5) || round.players.some(p => p.bid >= 8)));
  const project = projection(view);
  const hands = seats.map(seat => {
    const cards = new Set(round.tricks.map(t => t.plays.find(p => p.seat === seat).card));
    return DECK.filter(card => cards.has(card));
  });

  function review({ id, name, seat }, actual, trick) {
    const hand = hands[seat].slice();
    const observation = { ...view, seat, hand };
    const analysis = trick || (round.order && !legacy) ? compare(observation, actual, !trick, project)
      : { grade: "record", options: [] };
    if (trick && analysis.options.length) hindsight(observation, hands, analysis.options);
    const unseen = possibleOwners(observation);
    decisions.push({
      kind: trick ? "play" : "bid", seat, actor: { id, name }, actual, trick, hand, unseen,
      table: view.trick.slice(), bids: view.bids.slice(), wins: view.wins.slice(),
      botNote: notes?.get(seat + "/" + trick), ...analysis,
    });
  }

  for (const seat of round.order ?? seats) {
    const bidder = round.players[seat];
    review(bidder, bidder.bid, 0);
    if (round.order) view.bids[seat] = bidder.bid;
  }
  if (round.side) {
    view.side = round.side;
    view.bids = seats.map(i => i === round.side.bidder ? round.side.bid : null);
  }
  for (const trick of round.tricks) {
    for (const play of trick.plays) {
      review(play, play.card, view.tricks.length + 1);
      const hand = hands[play.seat];
      hand.splice(hand.indexOf(play.card), 1);
      view.trick.push(play);
    }
    view.wins[trick.winner]++;
    view.tricks.push(trick);
    view.trick = [];
  }
  return result;
}

export function reviewGame(input, settings = {}) {
  const game = readLog(input, settings);
  const past = (settings.previousRounds ?? []).filter(r => r.round < game.interruptedRound);
  const rounds = game.rounds.map(round => {
    const report = reviewRound(game, round, past);
    past.push(round);
    return report;
  });
  return { ...game, rounds };
}
