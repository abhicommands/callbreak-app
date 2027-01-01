import { assert } from "../server/src/utils/errors.js";

export type Participant = { token: string; name: string };
export type Viewer = Participant & { id: string };
export type Player = Participant & {
  id: string; bot?: true; left?: boolean; awaySince?: number; detached?: boolean;
};
type Seen = Participant & { seat: number };

type Access = {
  pending: Viewer[];
  seats: (Player | null)[];
  locked?: boolean;
  bans?: Viewer[];
  deal: { seen?: Seen[] } | null;
};

export const SEAT_HOLD_MS = 60_000;

export function protectSeat(player: Player, token: string, live: Set<string>, at: number) {
  if (!player.token || player.left || player.token === token) return;
  assert(!live.has(player.token), 409, "This player is already at the table. Use a different name.");
  const remaining = SEAT_HOLD_MS - (at - (player.awaySince ?? at));
  assert(remaining <= 0, 409, `This seat is reserved for a reconnect. Try again in ${Math.ceil(remaining / 1000)}s.`);
}

export function blockedReason(room: Access, token: string, name?: string) {
  if (room.bans?.some(p => p.token === token || p.name === name)) return "The host has banned you from this table.";
  if (room.locked && !room.seats.some(p => p?.token === token && !p.left)) return "The host has locked this table.";
}

export function samePerson(a: Participant, b: Participant) {
  return (a.token !== "" && a.token === b.token) || a.name === b.name;
}

// A substitute must never be dealt a second perspective on the same deal.
export function seatLimit(room: Access, person: Participant) {
  return room.deal?.seen?.find(entry => samePerson(entry, person))?.seat;
}

export function rememberHand(room: Access, person: Participant, seat: number) {
  if (!room.deal) return;
  const seen = room.deal.seen ??= [];
  assert(!seen.some(entry => samePerson(entry, person) && entry.seat !== seat),
    409, "This player has seen another hand. Wait until the next deal.");
  if (!seen.some(entry => entry.name === person.name && entry.token === person.token)) {
    seen.push({ name: person.name, token: person.token, seat });
  }
}

export function rememberSeats(room: Access) {
  room.seats.forEach((player, index) => {
    if (player && !player.bot) rememberHand(room, player, index);
  });
}

export function addViewer(room: Access, person: Participant) {
  assert(!room.locked, 403, "The host has locked this table.");
  assert(!room.pending.some(viewer => viewer.name === person.name || viewer.token === person.token),
    409, "This spectator is already at the table.");
  room.pending.push({ id: crypto.randomUUID(), token: person.token, name: person.name });
}

export function dropViewer(room: Access, viewer: Viewer) {
  room.pending = room.pending.filter(entry => entry.id !== viewer.id);
}
