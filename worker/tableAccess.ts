import { assert, HttpError } from "../server/src/utils/errors.js";

export type Participant = { token: string; name: string };
export type Viewer = Participant & { id: string };
export type Player = Participant & {
  id: string; bot?: true; left?: boolean; awaySince?: number; detached?: boolean;
};
type Watch = Participant & {
  playerId: string; playerToken: string; playerName: string;
  status: "pending" | "approved" | "denied" | "revoked";
};
type Seen = Participant & { seat: number };

export type Access = {
  pending: Viewer[];
  seats: (Player | null)[];
  locked?: boolean;
  bans?: Viewer[];
  kicked?: string[];
  watches?: Watch[];
  deal: { hands: string[][]; seen?: Seen[] } | null;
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

// Keep the spectator's pick even after a denial, disconnect, kick or seat
// change. A new game is the only operation that clears the choice.
export function samePerson(a: Participant, b: Participant) {
  return (a.token !== "" && a.token === b.token) || a.name === b.name;
}

export function choice(room: Access, viewer: Viewer) {
  return room.watches?.find(entry => samePerson(entry, viewer));
}

export function revokeAccess(room: Access, token: string) {
  for (const entry of room.watches ?? []) {
    if ((entry.playerToken === token || entry.token === token) &&
      (entry.status === "pending" || entry.status === "approved")) entry.status = "revoked";
  }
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

export function shareRequests(room: Access, player: Player) {
  return room.pending.flatMap(viewer => {
    const watch = choice(room, viewer);
    return watch && watch.token === viewer.token && watch.playerId === player.id && watch.playerToken === player.token &&
      (watch.status === "pending" || watch.status === "approved")
      ? [{ id: viewer.id, name: viewer.name, status: watch.status }] : [];
  });
}

export function requestHand(room: Access, viewer: Viewer, target: unknown) {
  assert(!choice(room, viewer), 409, "You can choose only one player per game.");
  assert(seatLimit(room, viewer) === undefined, 409, "Wait for the next deal to request a hand.");
  const player = room.seats.find(p => p?.id === target);
  if (!player || player.bot || player.left || !player.token) throw new HttpError(400, "Choose a seated human player.");
  (room.watches ??= []).push({ token: viewer.token, name: viewer.name, playerId: player.id,
    playerToken: player.token, playerName: player.name, status: "pending" });
}

export function answerHand(room: Access, player: Player, requestId: unknown, value: unknown) {
  const viewer = room.pending.find(p => p.id === requestId);
  const watch = viewer && choice(room, viewer);
  if (!watch || !viewer || watch.playerToken !== player.token || watch.playerId !== player.id ||
    watch.token !== viewer.token || watch.name !== viewer.name || player.left) {
    throw new HttpError(403, "Only the requested player can answer.");
  }
  if (value === "revoke") {
    assert(watch.status === "approved", 409, "This hand is not shared.");
    watch.status = "revoked";
    return;
  }
  assert(value === "approve" || value === "deny", 400, "Approve or deny the request.");
  assert(watch.status === "pending", 409, "This request has already been answered.");
  if (value === "approve") rememberHand(room, viewer, room.seats.indexOf(player));
  watch.status = value === "approve" ? "approved" : "denied";
}

function sharedSeat(room: Access, viewer: Viewer) {
  const watch = choice(room, viewer);
  if (watch?.status !== "approved" || watch.token !== viewer.token || watch.name !== viewer.name) return -1;
  return room.seats.findIndex(p => p && !p.left && p.id === watch.playerId && p.token === watch.playerToken);
}

export function beginSharing(room: Access) {
  room.seats.forEach((player, index) => {
    if (player && !player.bot) rememberHand(room, player, index);
  });
  for (const viewer of room.pending) {
    const index = sharedSeat(room, viewer);
    if (index >= 0) rememberHand(room, viewer, index);
  }
}

export function spectatorView(room: Access, viewer: Viewer, playing: boolean) {
  const watch = choice(room, viewer);
  const shared = sharedSeat(room, viewer);
  return {
    spectating: true, spectatorId: viewer.id,
    canRequestHand: playing && !watch && seatLimit(room, viewer) === undefined,
    watch: watch && { playerId: watch.playerId, name: watch.playerName,
      status: watch.token === viewer.token ? watch.status : "revoked" },
    sharedHand: playing && shared >= 0 ? room.deal?.hands[shared] : undefined,
  };
}

export function addViewer(room: Access, person: Participant) {
  assert(!room.locked, 403, "The host has locked this table.");
  assert(!room.pending.some(viewer => viewer.name === person.name || viewer.token === person.token),
    409, "This spectator is already at the table.");
  room.pending.push({ id: crypto.randomUUID(), token: person.token, name: person.name });
}

export function dropViewer(room: Access, viewer: Viewer) {
  revokeAccess(room, viewer.token);
  room.pending = room.pending.filter(entry => entry.id !== viewer.id);
}
