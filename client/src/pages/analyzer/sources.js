import { ledgerPath, request } from "../../api.js";
import { gameLogExport } from "../game/components/gameLogExport.js";

export function ledgerCode(input) {
  const text = input.trim();
  if (/^[a-f0-9]{32}$/i.test(text)) return text.toLowerCase();
  try {
    // Extract only the ID. The pasted origin, query and hash are never fetched.
    const url = new URL(text, "https://local.invalid");
    const match = url.pathname.match(/^\/(?:ledger|group|play)\/([a-f0-9]{32})\/?$/i);
    if (match && /^https?:$/.test(url.protocol)) return match[1].toLowerCase();
  } catch { /* Show the same error for malformed links and codes. */ }
  throw new Error("Enter a ledger link or its 32-character code.");
}

export async function ledgerIndex(code, signal) {
  const base = ledgerPath(code) + "/history";
  const items = new Map();
  let before;
  do {
    const path = before ? base + "?before=" + before : base;
    const page = await request(path, { signal });
    for (const game of page.games) {
      if (!/^[1-9]\d*(?:-[1-9]\d*)?$/.test(game.gameId)) throw new Error("Invalid game in the ledger.");
      items.set(game.gameId, game);
    }
    const next = page.nextBefore;
    if (next != null && (!Number.isSafeInteger(next) || next < 1 || next >= before)) {
      throw new Error("The ledger returned an invalid history page.");
    }
    before = next;
  } while (before);
  if (!items.size) throw new Error("This ledger has no games to review yet.");
  return [...items.values()].sort((a, b) => b.displayNumber - a.displayNumber);
}

// A side game interrupts a regular game. Use only the earlier rounds of
// that parent for starting scores and public bidding habits.
export function ledgerReader(code, signal) {
  const read = async id => ledgerInput(await request(ledgerPath(code) + "/history/" + id, { signal }));
  let parent;
  return async gameId => {
    const [id, side] = gameId.split("-");
    if (id !== parent?.id) {
      try {
        parent = { id, input: await read(id) };
      } catch (error) {
        if (!side || signal.aborted) throw error;
        parent = null;
      }
    }
    if (!side) return parent.input;
    const input = await read(gameId);
    input.settings.minimumBid = parent?.input.settings.minimumBid;
    input.settings.previousRounds = parent?.input.log.rounds
      .filter(row => row.round < input.log.interruptedRound)
      .map(({ round, players }) => ({ round, players }));
    return input;
  };
}

// Bring score-only games into the same report without inventing card plays.
// The review worker receives no table credentials, audit events or balances.
export function ledgerInput(record) {
  const log = gameLogExport(record);
  const game = record.ledger?.game;
  if (game) {
    const roster = new Map([...game.players, ...game.inactivePlayers].map(p => [p.id, p]));
    for (const [key, data] of Object.entries(game.roundData)) {
      const round = Number(key);
      if (!["PLAYED", "AUTO_AWARDED"].includes(data.status) || log.rounds.some(row => row.round === round)) continue;
      const order = game.roundInfo[round]?.bidderOrder ?? Object.keys(data.bids);
      const ids = order.filter(id => Object.hasOwn(data.bids, id));
      if (ids.length !== 4) continue;
      log.rounds.push({
        round, bidderOrder: order, scoreOnly: true, autoAward: data.status === "AUTO_AWARDED",
        tricks: [], players: ids.map((id, seat) => ({
          id, seat, name: roster.get(id)?.name ?? record.benchNames?.[id] ?? "Player " + id,
          bot: Boolean(roster.get(id)?.bot), bid: data.bids[id], wins: data.actuals?.[id] ?? null,
          points: data.points[id],
        })),
      });
    }
    log.rounds.sort((a, b) => a.round - b.round);
  } else if (!log.rounds.length && record.outcome) {
    log.rounds.push({ round: 1, tricks: [], scoreOnly: true,
      players: record.players.map(({ name, id, bot }, seat) =>
        ({ id, seat, name, bot, bid: record.bids[id], wins: null })) });
  }
  const terms = game?.settlementConfig ?? record.settlementConfig;
  return {
    log, settings: {
      ledger: true, weights: terms.weights, stake: terms.stake, currency: record.currency,
      minimumBid: game?.minimumBid, mode: record.mode,
    },
  };
}
