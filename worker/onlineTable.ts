import { dealHands, FINAL_TRICK_MS, legalCards, nextSeat, randomIndex, shuffled, TRICK_SWEEP_MS,
  winningPlay } from "../server/src/services/callbreakCards.js";
import { awardsNine, highBidResult, highBidSeatIndices, highestBidder } from "../server/src/services/gameService.js";
import { DEFAULT_BOT_DELAY, minimumCall, onlineMinimum, REACTIONS, tableSettings } from "../server/src/services/tableSettings.js";
import { decideBid, decidePlay } from "../server/src/services/tableBots.js";
import { HttpError, assert } from "../server/src/utils/errors.js";
import { asObject, backupVerifier, bearer, credential, digest, json, matches, readJson, type Payload } from "./protocol";

import {
  addViewer, answerHand, beginSharing, blockedReason, dropViewer, protectSeat, rememberHand,
  requestHand, revokeAccess, samePerson, seatLimit, shareRequests, spectatorView, type Access, type Player, type Viewer,
} from "./tableAccess";

export const TABLE_ROUTE = /^\/api\/table\/([1-9][0-9]{5})(?:\/(setup|join|command|recover|socket|export))?$/;
export const TABLE_KEY = "onlineTable";
const SOCKET_TAG = "online-table";
const SOCKET_PROTOCOL = "callbreak";
const MAX_VIEWERS = 32;
const PRESENCE_MS = 45_000;
const HOST_GRACE_MS = 60_000;
const DELIVERY_GRACE_MS = 250;
const ROUNDS = 5;
const NEXT_DEAL_MS = 12_000;

type Identity = { id: string; name: string; bot?: true };
type Play = { seat: number; card: string; id?: string; name?: string };
type LoggedTrick = { plays: Play[]; winner: number };
type CompletedTrick = { plays: Play[]; winner: number; winnerId: string; number: number; completedAt: number; automatic?: true };
type Clock = { deadline: number | null; remainingMs: number; limitMs: number };
type BotDecision = {
  seat: number; trick: number; value: string | number; samples: number; reason: string; alternative?: string | number;
};
type Deal = {
  botDecisions?: BotDecision[];
  seen?: { token: string; name: string; seat: number }[];
  hands: string[][]; bids: (number | null)[]; wins: number[]; turn: number;
  trick: Play[]; lastTrick: CompletedTrick | null; penultimate?: CompletedTrick;
  taken?: CompletedTrick[];
  tricks?: LoggedTrick[];
  side?: { bidder: number; bid: number; outcome: "WIN" | "LOSS" | null };
  clock?: Clock | null;
  lastAuto?: { seat: number; action: "bid" | "play"; value: number | string } | null;
  bidders?: (Identity | null)[];
  ledgerBids?: boolean;
  settledBids?: number[];
};
type Common = {
  ownerName?: string; bans?: Viewer[];
  captain?: string; name: string; host: string; recovery: string; revision: number; hasLedger: boolean;
  settings?: ReturnType<typeof tableSettings>;
};
type Active = Common & {
  phase: "lobby" | "bidding" | "playing" | "between" | "finished" | "side-result";
  seats: (Player | null)[]; pending: Viewer[]; round: number; dealer: number;
  locked?: boolean;
  kicked?: string[];
  watches?: Access["watches"];
  deal: Deal | null; nextPlayer: number;
  seriesId?: string; gameIndex?: number;
  prepared?: boolean;
  rematchLobby?: boolean;
  hostAway?: number;
  emptySince?: number;
  sleeping?: boolean;
  pausedBy?: string;
  // The next deal maps display positions to actual seats. A replacement
  // inherits the open position without changing the order or any live hand.
  seatOrder?: number[];
  // Missing uses normal rotation. Null means the host requested a new draw.
  nextDealerId?: string | null;
  replacedByBots?: Record<string, Player>;
  nextDealAt?: number;
  reactions?: Record<string, { value: string; at: number; targetId?: string }>;
  notices?: Record<string, { action: "bid" | "play"; value: number | string; at: number }>;

  turnVersion?: number;
  lastCommand?: { token: string; key: string };
  recentMoves?: { token: string; key: string }[];
};
type Room = Active | (Common & { phase: "ended" });
type Attachment = { token: string; since: number };
type LedgerAccess = {
  roster(): { gameIndex: number; players: Identity[]; closed: boolean; nextDealerId?: string };
  exists(): boolean;
  expiresAt(): number | null;
  refresh(txn: DurableObjectTransaction, at: number): Promise<number | null>;
  schedule(txn: DurableObjectTransaction, deadline?: number | null): Promise<void>;
  write(id: string, action: string, payload: Payload, at: number): void;
  publish(): void;
  snapshot(): unknown;
  practiceBots(): boolean;
  testBotDelay(): number | undefined;
  pendingTie(): boolean;
  backup(): Response;
};

const betweenDeals = (room: Active) => ["lobby", "between", "finished", "side-result"].includes(room.phase);
const midDeal = (room: Active) => room.phase === "bidding" || room.phase === "playing";
const occupied = (room: Active) => room.seats.filter((player): player is Player => player !== null);
const identity = ({ id, name, bot }: Identity): Identity => ({ id, name, ...(bot && { bot }) });
const botTurn = (room: Room) => room.phase !== "ended" && room.deal && room.seats[room.deal.turn]?.bot;
const grace = (room: Room) => botTurn(room) ? 0 : DELIVERY_GRACE_MS;
const seatsReserved = (room: Active) => room.seats.every((player) => player?.token && !player.left);
const roundMinimum = (room: Active) => onlineMinimum(room.settings?.minimumBid, room.round);
const rulesFor = (input: unknown) => {
  const settings = tableSettings(input === undefined ? undefined :
    asObject(input, ["bidSeconds", "playSeconds", "weights", "stake", "currency", "minimumBid", "showBacks", "cardCounter", "botDelayMs"]));
  return { ...settings, minimumBid: onlineMinimum(settings.minimumBid) };
};
const turnClock = (room?: Room) => room && room.phase !== "ended" && midDeal(room) ? room.deal?.clock : null;
const turnVersion = (room: Active) => room.turnVersion ?? room.revision;
const captain = (room: Room) => room.captain ?? room.host;
const turnBlocked = (room: Active) => Boolean(room.pausedBy || room.sleeping || room.emptySince ||
  (room.deal && room.seats[room.deal.turn]?.left));
const alarmDeadline = (room: Room) => {
  const deadline = turnClock(room)?.deadline;
  const sleepAt = room.phase !== "ended" && room.emptySince && !room.sleeping ? room.emptySince + HOST_GRACE_MS : Infinity;
  const dealAt = room.phase === "ended" ? undefined : room.nextDealAt;
  const next = Math.min(deadline == null ? Infinity : deadline + grace(room), sleepAt, dealAt ?? Infinity);
  return Number.isFinite(next) ? next : null;
};
const revealUntil = (deal: Deal | null) => deal?.lastTrick?.automatic ?
  deal.lastTrick.completedAt + TRICK_SWEEP_MS + FINAL_TRICK_MS : 0;

function startingSeats(room: Active, previous: Identity[]) {
  const seated = occupied(room);
  if (room.seatOrder) return room.seatOrder.map(index => room.seats[index]!);
  if (!room.hasLedger) return shuffled(seated) as Player[];
  if (room.prepared || room.rematchLobby) return seated;
  // A fresh lobby can refill in any order. Keep returning players in their
  // previous seats and fill only the vacancies in arrival order.
  const newcomers = seated.filter(p => !previous.some(old => old.id === p.id));
  return previous.map(old => seated.find(p => p.id === old.id) ?? newcomers.shift()!);
}

function appendCard(room: Active, deal: Deal, seat: number, card: string) {
  const hand = deal.hands[seat];
  hand.splice(hand.indexOf(card), 1);
  const { id, name } = room.seats[seat]!;
  deal.trick.push({ seat, card, id, name });
  deal.turn = nextSeat(seat);
}

function nameFor(input: unknown) {
  assert(typeof input === "string" && input.trim().length > 0 && input.trim().length <= 80,
    400, "Enter a name between 1 and 80 characters.");
  return (input as string).trim();
}

export class OnlineTable {
  constructor(private ctx: DurableObjectState, private ledger: LedgerAccess) {}

  get room() {
    return this.ctx.storage.kv.get<Room>(TABLE_KEY);
  }

  memberTokens(): Record<string, string> {
    return this.ctx.storage.kv.get<Record<string, string>>("memberTokens") ?? {};
  }

  replaceMemberToken(previous: string, replacement: string) {
    const members = this.memberTokens();
    const id = Object.keys(members).find((key) => members[key] === previous);
    assert(!Object.values(members).includes(replacement), 409, "Use a new private code.");
    if (id) this.ctx.storage.kv.put("memberTokens", { ...members, [id]: replacement });
  }

  remember(room: Room | undefined) {
    if (!room || room.phase === "ended" || !room.hasLedger) return;
    const members = this.memberTokens();
    const registered = new Set(this.ledger.roster().players.map(player => player.id));
    for (const player of occupied(room)) {
      if (player.token && !player.bot && registered.has(player.id)) {
        for (const [id, token] of Object.entries(members)) {
          if (id !== player.id && token === player.token) delete members[id];
        }
        members[player.id] = player.token;
      }
    }
    this.ctx.storage.kv.put("memberTokens", members);
  }

  async schedule(txn: DurableObjectTransaction) {
    const room = this.room;
    await this.ledger.schedule(txn, room ? alarmDeadline(room) : null);
  }

  // Shared by ledger claims and direct table joins, inside the caller's transaction.
  private assignToken(room: Room, playerId: string, token: string, at: number) {
    const members = this.memberTokens();
    const seat = room.phase !== "ended" ? occupied(room).find(player => player.id === playerId) : undefined;
    const previous = seat?.token || members[playerId];
    if (room.phase !== "ended") {
      const member = this.ledger.roster().players.find(p => p.id === playerId);
      const reason = blockedReason(room, token, seat?.name ?? member?.name);
      assert(!reason, 403, reason);
      assert(!room.locked || seat?.token === token, 403, "The host has locked this table.");
      const watching = room.pending.find(p => p.token === token || p.name === member?.name);
      assert(!watching || (watching.token === token && watching.name === member?.name && !seat),
        409, "This player is already at the table.");
      assert(!seat?.detached, 409, "Ask the host to assign you a seat.");
      if (seat) {
        protectSeat(seat, token, this.liveTokens(), at);
        if (midDeal(room)) rememberHand(room, { token, name: seat.name }, room.seats.indexOf(seat));
      }
      if (previous && previous !== token) revokeAccess(room, previous);
    }
    assert(!seat?.bot && !matches(token, room.recovery), 403, "Choose a registered human player.");
    assert(!Object.entries(members).some(([id, existing]) => id !== playerId && token === existing) &&
      (room.phase === "ended" || !occupied(room).some(p => p.token === token && p.id !== playerId)),
    409, "This device already has another seat.");
    if (previous && previous !== token) {
      if (room.host === previous) room.host = token;
      if (room.captain === previous) room.captain = token;
    }
    if (seat) {
      seat.token = token;
      if (token !== previous) seat.awaySince = at;
      delete seat.left;
    }
    if (room.hasLedger && this.ledger.roster().players.some(player => player.id === playerId)) {
      this.ctx.storage.kv.put("memberTokens", { ...members, [playerId]: token });
    }
    if (room.phase !== "ended") {
      room.pending = room.pending.filter(entry => entry.token !== token && entry.token !== previous);
      // A displaced human may reconnect from a different device before bots are removed.
      for (const player of Object.values(room.replacedByBots ?? {})) {
        if (player.id === playerId) player.token = token;
      }
      this.trackPresence(room, at, this.liveTokens(), token);
    }
    return token === room.host;
  }

  claimPlayer(playerId: string, token: string, at: number) {
    const room = this.requireRoom();
    if (room.phase !== "ended") {
      assert(!room.pending.some(p => p.token === token), 409, "Ask the host to assign you a seat.");
    }
    const owner = this.assignToken(room, playerId, token, at);
    if (room.phase !== "ended" && betweenDeals(room) && !occupied(room).some(player => player.id === playerId)) {
      const free = room.seats.indexOf(null);
      const member = this.knownPlayer(token);
      if (free !== -1 && member) {
        room.seats[free] = this.joinedPlayer(room, token, member.name, at);
        this.trackPresence(room, at, this.liveTokens(), token);
      }
    }
    room.revision++;
    this.ctx.storage.kv.put(TABLE_KEY, room);
    return owner;
  }

  prepareGroup(id: string, gameIndex: number, name: string, players: Identity[],
    hostId: string, host: string, recovery: string, settings: unknown, nextPlayer: number, dealerId?: string) {
    const members = this.memberTokens();
    const savedHost = Object.keys(members).find((key) => members[key] === host);
    assert((!savedHost || hostId === savedHost) && (!members[hostId] || members[hostId] === host),
      409, "Include your original host seat in the four players.");
    const seats = players.map((player) => ({
      ...identity(player), ...(player.id !== hostId && { awaySince: 0 }), token: player.bot ? "bot:" + player.id : player.id === hostId ? host : members[player.id] ?? "",
    }));
    assert(seats.some(p => !p.bot && p.id === hostId), 400, "Choose your own human seat.");
    const previous = this.room;
    const room: Active = { name, seriesId: id, phase: "lobby", prepared: true, seats, host, recovery,
      bans: previous?.bans, revision: (previous?.revision ?? 0) + 1, turnVersion: Date.now(),
      gameIndex, hasLedger: true, nextPlayer, pending: [], round: 0, dealer: 0, nextDealerId: dealerId,
      deal: null, settings: rulesFor(settings) };
    this.ctx.storage.kv.put(TABLE_KEY, room);
    this.remember(room);
  }

  private knownPlayer(token: string) {
    const knownId = Object.entries(this.memberTokens()).find(([, saved]) => saved === token)?.[0];
    return knownId ? this.ledger.roster().players.find(player => player.id === knownId) : undefined;
  }

  private limitClaims(at: number) {
    const times = (this.ctx.storage.kv.get<number[]>("tableClaims") ?? []).filter(time => at - time < 30_000);
    assert(times.length < 12, 429, "Too many seat changes. Please wait a moment.");
    this.ctx.storage.kv.put("tableClaims", [...times, at]);
  }

  private joinedPlayer(room: Active, token: string, name: string, at: number): Player {
    const reason = blockedReason(room, token, name);
    assert(!reason, 403, reason);
    assert(room.hasLedger || !room.ownerName || ((name === room.ownerName) === (token === room.host)),
      409, "Use the original owner session for this name.");
    const matches = this.ledger.roster().players.filter(p => p.name === name);
    const known = this.knownPlayer(token);
    assert(!known || known.name === name, 409, "Use your registered name on this device.");
    assert(!occupied(room).some(p => p.name === name) && matches.length <= 1 && !matches[0]?.bot,
      409, "Choose a unique human player name.");
    const saved = known ?? matches[0];
    if (!saved) return { id: String(room.nextPlayer++), name, token };
    if (!known) {
      this.limitClaims(at);
      this.assignToken(room, saved.id, token, at);
    }
    return { ...identity(saved), token };
  }

  private freshLobby(room: Room, id: string, token: string, name: string, at: number) {
    assert(!matches(token, room.recovery) && !this.ledger.pendingTie(), 409, "Settle any outstanding tie before starting again.");
    this.remember(room);
    const prior = this.ledger.roster();
    if (room.hasLedger && !prior.closed) {
      if (room.phase !== "ended" && midDeal(room) && room.deal?.side) {
        this.ledger.write(id, "close-online-side", { round: room.round, canceled: true }, at);
      }
      this.ledger.write(id, "close-group-game", {}, at);
    }
    const lobby: Active = {
      name: room.name, host: room.host, recovery: room.recovery, captain: token, phase: "lobby",
      bans: room.bans, ownerName: room.ownerName,
      hasLedger: room.hasLedger, seriesId: id, gameIndex: prior.gameIndex, revision: room.revision,
      turnVersion: Date.now(), round: 0, dealer: 0, deal: null, pending: [], seats: [null, null, null, null],
      settings: room.settings ?? rulesFor(undefined),
      nextPlayer: Math.max(0, ...prior.players.map(p => Number(p.id)), ...Object.keys(this.memberTokens()).map(Number)) + 1,
    };
    lobby.seats[0] = this.joinedPlayer(lobby, token, name, at);
    return lobby;
  }

  closeForGroup() {
    const room = this.room;
    if (!room || room.phase === "ended") return;
    this.remember(room);
    this.ctx.storage.kv.put(TABLE_KEY, { name: room.name, host: room.host, captain: room.captain, recovery: room.recovery,
      bans: room.bans, ownerName: room.ownerName,
      revision: room.revision + 1, phase: "ended", hasLedger: room.hasLedger, settings: room.settings } satisfies Room);
  }

  notify() { this.publish(); }

  private requireRoom() {
    const room = this.room;
    if (!room) throw new HttpError(404, "Table not found. It may have expired.");
    const expiresAt = this.ledger.expiresAt();
    if (expiresAt !== null && expiresAt <= Date.now()) throw new HttpError(410, "This table expired.");
    return room;
  }

  private socketToken(socket: WebSocket) {
    return (socket.deserializeAttachment() as Attachment).token;
  }

  ownsSocket(socket: WebSocket) {
    return this.ctx.getTags(socket).includes(SOCKET_TAG);
  }

  private liveTokens(exclude?: WebSocket) {
    const now = Date.now();
    return new Set(this.ctx.getWebSockets(SOCKET_TAG).flatMap((socket) => {
      if (socket === exclude || socket.readyState !== WebSocket.OPEN) return [];
      const { token, since } = socket.deserializeAttachment() as Attachment;
      const seen = Math.max(since, this.ctx.getWebSocketAutoResponseTimestamp(socket)?.getTime() ?? 0);
      return now - seen <= PRESENCE_MS ? [token] : [];
    }));
  }

  private claimable(room: Active, at: number) {
    const host = occupied(room).find(p => p.token === captain(room));
    return !host || host.left || (room.hostAway !== undefined && at - room.hostAway >= HOST_GRACE_MS);
  }

  private view(room: Room, token: string, live: Set<string>) {
    const host = matches(token, captain(room)) && (room.phase === "ended" || occupied(room).some(p => p.token === token && !p.left));
    const header = { owner: matches(token, room.host), name: room.name, revision: room.revision, phase: room.phase, host,
      hasLedger: room.hasLedger, expiresAt: this.ledger.expiresAt() };
    if (room.phase === "ended") return { ...header, savedName: this.knownPlayer(token)?.name, canStartFresh: !this.ledger.pendingTie() };
    const seat = room.seats.findIndex((player) => player?.token === token);
    const viewer = room.pending.find(entry => entry.token === token);
    const playing = midDeal(room);
    const participant = Boolean(viewer || (seat >= 0 && !room.seats[seat]?.left));
    const requests = host ? room.pending.map(entry => ({
      id: entry.id, name: entry.name, online: live.has(entry.token),
      seatLimit: playing ? seatLimit(room, entry) : undefined,
    })) : [];
    const online = room.seats.map((player) => Boolean(player && (player.bot || live.has(player.token))));
    const deal = room.deal;
    const canPlay = Boolean(participant && seat >= 0 && deal && room.phase === "playing" && deal.turn === seat && !turnBlocked(room));
    const now = Date.now();
    const last = deal?.lastTrick;
    const until = revealUntil(deal);
    const revealed = participant && last && now < (until || last.completedAt + TRICK_SWEEP_MS) ? last : null;
    return {
      ...header, seat, locked: Boolean(room.locked), kicked: room.kicked?.includes(token),
      ...(viewer && spectatorView(room, viewer, playing)),
      publicTricks: viewer ? deal?.tricks ?? [] : undefined,
      handRequests: seat >= 0 && participant ? shareRequests(room, room.seats[seat]!) : [],
      spectators: requests,
      bans: host ? (room.bans ?? []).map(({ id, name }) => ({ id, name })) : undefined,
      savedName: seat < 0 && room.hasLedger ? this.knownPlayer(token)?.name : undefined, pausedBy: room.pausedBy, sleeping: Boolean(room.sleeping),
      canTakeHost: seat >= 0 && !host && !room.seats[seat]?.left && this.claimable(room, now),
      canStartFresh: Boolean(!viewer && room.sleeping && (host || !occupied(room).some(p => !p.left && live.has(p.token))) && !this.ledger.pendingTie()),
      seatOrder: room.seatOrder, nextDealerId: room.nextDealerId,
      reactions: Object.fromEntries(Object.entries(room.reactions ?? {}).filter(([, reaction]) => now - reaction.at < 2500)),
      autoNotice: seat >= 0 ? room.notices?.[room.seats[seat]!.id] : undefined,
      turnVersion: turnVersion(room), round: room.round, dealer: deal?.side?.bidder ?? room.dealer,
      prepared: Boolean(room.prepared), regularDealer: room.dealer, revealUntil: until,
      nextDealAt: room.nextDealAt,
      // Only face-up plays enter the counter, never a hand or the future automatic reveal.
      playedCards: room.settings?.cardCounter && seat >= 0 && !room.seats[seat]?.left && deal && midDeal(room) ?
        [...(deal.tricks ?? []).flatMap(trick => trick.plays), ...deal.trick].map(play => play.card) : undefined,
      // Keep final trick counts even if a seat is vacated on the results screen.
      side: deal?.side && { ...deal.side, wins: deal.wins },
      gameIndex: room.gameIndex ?? Number(room.hasLedger),
      settings: room.settings, now, practiceBots: this.ledger.practiceBots(),
      pending: Boolean(viewer), requests,
      seats: room.seats.map((player, index) => player && {
        ...identity(player), host: player.token === captain(room), online: online[index], left: Boolean(player.left), vacant: Boolean(player.detached), reserved: Boolean(player.token && !player.left),
        bidderId: deal?.bidders?.[index]?.id, bidderName: deal?.bidders?.[index]?.name,
        bid: deal?.side && deal.side.bidder !== index ? null : deal?.bids[index] ?? null,
        wins: deal?.wins[index] ?? 0,
        cards: seat < 0 || (room.settings?.showBacks === false && index !== seat) ? undefined : deal?.hands[index].length ?? 0,
      }),
      turn: deal?.turn, trick: participant ? deal?.trick ?? [] : [], lastTrick: revealed, lastWinnerId: last?.winnerId,
      penultimate: revealed?.automatic && deal?.penultimate &&
        now < deal.penultimate.completedAt + TRICK_SWEEP_MS ? deal.penultimate : undefined,
      minimumCall: room.phase === "bidding" && deal ? minimumCall(deal.bids, roundMinimum(room)) : undefined,
      clock: botTurn(room) ? null : turnClock(room), lastAuto: deal?.lastAuto?.action === "play" && seat !== deal.lastAuto.seat
        ? { action: "play", seat: deal.lastAuto.seat } : deal?.lastAuto,
      hand: seat >= 0 && !room.seats[seat]?.left ? deal?.hands[seat] ?? [] : [],
      legal: canPlay && deal ? legalCards(deal.hands[seat], deal.trick) : [],
    };
  }

  private send(socket: WebSocket, room: Room, live: Set<string>, scores = this.ledger.snapshot()) {
    try {
      const token = this.socketToken(socket);
      const blocked = room.phase !== "ended" && blockedReason(room, token);
      if (blocked) {
        socket.send(JSON.stringify({ blocked, phase: "blocked", revision: room.revision, now: Date.now(),
          locked: Boolean(room.locked), hasLedger: room.hasLedger }));
        return;
      }
      socket.send(JSON.stringify({ ...this.view(room, token, live), scores }));
    } catch {
      // Closing sockets receive the current view on reconnect.
    }
  }

  private publish(exclude?: WebSocket) {
    const room = this.room;
    if (!room) return;
    const live = this.liveTokens(exclude);
    const scores = this.ledger.snapshot();
    for (const socket of this.ctx.getWebSockets(SOCKET_TAG)) {
      if (socket !== exclude) this.send(socket, room, live, scores);
    }
  }

  async socketMessage(socket: WebSocket, message: string | ArrayBuffer) {
    const attachment = socket.deserializeAttachment() as Attachment;
    const now = Date.now();
    if (now - attachment.since >= 4000) socket.serializeAttachment({ ...attachment, since: now });
    if (typeof message === "string" && /^sync:\d{1,8}$/.test(message)) {
      socket.send(JSON.stringify({ sync: message.slice(5), now }));
      return;
    }
    if (message !== "presence" && message !== "presence-v2") {
      if (typeof message === "string" && message.length < 1024) await this.socketMove(socket, message);
      else socket.close(1008, "Invalid table message");
      return;
    }
    const room = this.room;
    if (!room || (this.ledger.expiresAt() ?? Infinity) <= Date.now()) {
      socket.close(4004, "Table expired");
    } else if (room.phase !== "ended" && blockedReason(room, attachment.token)) {
      this.send(socket, room, this.liveTokens(), null);
    } else if (await this.updatePresence()) {
      this.publish();
    } else if (message === "presence-v2") {
      if (room.phase === "ended") return;
      const live = this.liveTokens();
      const canTakeHost = this.claimable(room, now) && captain(room) !== attachment.token &&
        occupied(room).some(player => player.token === attachment.token && !player.left);
      socket.send(JSON.stringify({ canTakeHost, revision: room.revision,
        presence: room.seats.map(player => Boolean(player && (player.bot || live.has(player.token)))) }));
    } else {
      this.send(socket, this.room ?? room, this.liveTokens());
    }
  }

  private async socketMove(socket: WebSocket, message: string) {
    const arrival = Date.now();
    let key: unknown;
    try {
      const { key: moveKey, ...move } = asObject(JSON.parse(message), ["key", "action", "revision", "turnVersion", "value"]);
      key = moveKey;
      assert(typeof key === "string" && /^[a-f0-9-]{16,64}$/.test(key), 400, "Invalid move key.");
      assert(move.action === "bid" || move.action === "play", 400, "Invalid move.");
      const room = this.requireRoom();
      assert(room.phase !== "ended" && room.seriesId, 409, "The table is closed.");
      if (room.phase === "ended" || !room.seriesId) return;
      await this.mutate(room.seriesId, "command", this.socketToken(socket), move, "", key as string, arrival);
      socket.send(JSON.stringify({ ack: key }));
    } catch (error) {
      if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ ack: key ?? null,
        error: error instanceof HttpError ? error.message : "The move could not be confirmed.",
        status: error instanceof HttpError ? error.status : 500 }));
    }
  }

  async socketClosed(socket: WebSocket) {
    if (socket.readyState === WebSocket.OPEN) socket.close(1011, "Connection lost");
    await this.updatePresence(socket);
    this.publish(socket);
  }

  private async connect(request: Request) {
    assert(request.headers.get("upgrade")?.toLowerCase() === "websocket", 426, "WebSocket upgrade required.");
    const [protocol, secret, extra] = (request.headers.get("sec-websocket-protocol") ?? "").split(/,\s*/);
    assert(protocol === SOCKET_PROTOCOL && !extra, 403, "A table credential is required.");
    const token = await digest(credential(secret));
    await this.updatePresence();
    const room = this.requireRoom();
    const { 0: client, 1: server } = new WebSocketPair();
    this.ctx.acceptWebSocket(server, [SOCKET_TAG]);
    server.serializeAttachment({ token, since: Date.now() } satisfies Attachment);
    this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
    if (!roomHasToken(room, token)) {
      this.send(server, room, this.liveTokens());
    } else {
      await this.updatePresence(undefined, token);
      this.publish();
    }
    return new Response(null, {
      status: 101, webSocket: client, headers: { "Sec-WebSocket-Protocol": SOCKET_PROTOCOL },
    });
  }

  private resetClock(room: Active, at: number) {
    if (!room.deal) return;
    room.turnVersion = turnVersion(room) + 1;
    const seconds = room.phase === "bidding" ? room.settings?.bidSeconds : room.settings?.playSeconds;
    const pace = room.phase === "bidding" ? 1600 : room.deal.hands[room.deal.turn].length <= 2 ? 1100 : DEFAULT_BOT_DELAY;
    const limitMs = botTurn(room) ? this.ledger.testBotDelay() ?? pace : (seconds ?? 0) * 1000;
    room.deal.clock = midDeal(room) && limitMs ? { deadline: at + limitMs, remainingMs: limitMs, limitMs } : null;
  }

  private alignClock(room: Active, at: number) {
    const ready = (room.phase === "between" || room.phase === "side-result") &&
      seatsReserved(room) && !room.sleeping && !room.emptySince && !room.pausedBy;
    if (ready) {
      if (room.nextDealAt !== undefined) return false;
      room.nextDealAt = Math.max(at, revealUntil(room.deal)) + NEXT_DEAL_MS;
      return true;
    }
    if (room.nextDealAt !== undefined) {
      delete room.nextDealAt;
      return true;
    }
    const clock = turnClock(room);
    if (!clock) return false;
    const running = !turnBlocked(room);
    if (running && clock.deadline === null) {
      clock.deadline = at + clock.remainingMs;
      return true;
    }
    if (!running && clock.deadline !== null) {
      clock.remainingMs = Math.max(0, clock.deadline - at);
      clock.deadline = null;
      return true;
    }
    return false;
  }

  private trackPresence(room: Active, at: number, live: Set<string>, arriving?: string) {
    const { hostAway, emptySince, sleeping, captain: priorCaptain } = room;
    let seatChanged = false;
    for (const player of occupied(room)) {
      if (player.bot || player.left || !player.token) continue;
      const before = player.awaySince;
      if (live.has(player.token)) delete player.awaySince;
      else player.awaySince ??= at;
      seatChanged ||= before !== player.awaySince;
    }
    const present = occupied(room).filter(player => !player.left && live.has(player.token));
    const wasEmpty = emptySince !== undefined;
    if (wasEmpty && at - emptySince >= HOST_GRACE_MS) room.sleeping = true;
    if (room.sleeping && wasEmpty && present.length) {
      room.captain = (present.find(p => p.token === arriving) ?? present[0]).token;
      // A completed game has no turn to resume. Keep the roster, settings
      // and final scores until the host explicitly chooses what comes next.
      if (room.phase === "finished") delete room.sleeping;
    }
    if (present.length) delete room.emptySince;
    else room.emptySince ??= at;
    if (present.some(player => player.token === captain(room))) delete room.hostAway;
    else room.hostAway ??= at;
    const clockChanged = this.alignClock(room, at);
    return seatChanged || clockChanged || hostAway !== room.hostAway || emptySince !== room.emptySince ||
      sleeping !== room.sleeping || priorCaptain !== room.captain;
  }

  private async updatePresence(exclude?: WebSocket, arriving?: string) {
    const room = this.room;
    const live = this.liveTokens(exclude);
    if (!room || room.phase === "ended" || !this.trackPresence(room, Date.now(), live, arriving)) return false;
    return this.ctx.storage.transaction(async (txn) => {
      const latest = this.room;
      if (!latest || latest.phase === "ended" || !this.trackPresence(latest, Date.now(), this.liveTokens(exclude), arriving)) return false;
      latest.revision++;
      this.ctx.storage.kv.put(TABLE_KEY, latest);
      await this.ledger.schedule(txn, alarmDeadline(latest));
      return true;
    });
  }

  private botMove(room: Active, deal: Deal, seat: number) {
    // Pass a separate observation, never the room, the other hands, consent
    // state, stored decisions, or a seed derived from the true shuffle.
    type Result = { status: string; points: Record<string, number>; actuals: Record<string, number>; bids: Record<string, number> };
    const { game } = this.ledger.snapshot() as { game: { roundData: Record<string, Result>; rosterChanged?: boolean } };
    const past = Object.values(game.roundData).filter(r => r.status === "PLAYED" || r.status === "AUTO_AWARDED");
    const ids = room.seats.map((p, i) => (deal.bidders?.[i] ?? p)!.id);
    const previousPoints = ids.map(id => past.flatMap(r => r.points[id] === undefined ? [] : [r.points[id]]));
    const habits = ids.map(id => {
      // Shrink sparse observations toward neutral and ignore auto-awards.
      const played = past.filter(r => r.status === "PLAYED" && r.actuals[id] !== undefined);
      return played.reduce((sum, r) => sum + Math.max(-2, Math.min(2, r.actuals[id] - r.bids[id] - .5)), 0) / (3 + played.length);
    });
    const settings = room.settings ?? tableSettings();
    const view = {
      fastPolicy: this.ledger.practiceBots(),
      seat, hand: deal.hands[seat].slice(), trick: deal.trick, tricks: deal.tricks ?? [], wins: deal.wins,
      dealer: room.dealer, round: room.round, minimumBid: settings.minimumBid,
      bids: deal.bids.map((bid, i) => deal.side && deal.side.bidder !== i ? null : bid),
      weights: settings.weights, stake: settings.stake, side: deal.side, habits, previousPoints,
      totals: previousPoints.map(scores => scores.reduce((sum, p) => sum + p, 0)),
      rosterChanged: game.rosterChanged || previousPoints.some(list => list.length !== past.length),
    };
    const bidding = room.phase === "bidding";
    const decision = bidding ? decideBid(view) : decidePlay(view);
    (deal.botDecisions ??= []).push({ ...decision, seat, trick: bidding ? 0 : view.tricks.length + 1 });
    return decision;
  }

  async alarm() {
    const result = await this.ctx.storage.transaction(async (txn) => {
      const room = this.room;
      const at = Date.now();
      if (!room || room.phase === "ended" || (this.ledger.expiresAt() ?? Infinity) <= at) {
        await this.ledger.schedule(txn);
        return {};
      }
      let changed = this.trackPresence(room, at, this.liveTokens());
      let ledgerChanged = false;
      const deadline = turnClock(room)?.deadline;
      if (room.nextDealAt !== undefined && room.nextDealAt <= at) {
        this.nextDeal(room, at);
        changed = true;
      } else if (room.seriesId && room.deal && deadline != null && deadline + grace(room) <= at) {
        const { deal } = room;
        const seat = deal.turn;
        const bot = room.seats[seat]!.bot;
        const decision = bot ? this.botMove(room, deal, seat) : null;
        if (room.phase === "bidding") {
          const value = decision ? Number(decision.value) : Math.max(minimumCall(deal.bids, roundMinimum(room)), 1 + randomIndex(4));
          ledgerChanged = this.bid(room, deal, seat, value, room.seriesId, at);
          deal.lastAuto = { seat, action: "bid", value };
        } else {
          const allowed = legalCards(deal.hands[seat], deal.trick);
          const value = decision ? String(decision.value) : allowed[randomIndex(allowed.length)];
          ledgerChanged = this.play(room, deal, seat, value, room.seriesId, at);
          deal.lastAuto = { seat, action: "play", value };
        }
        if (bot) deal.lastAuto = null;
        else (room.notices ??= {})[room.seats[seat]!.id] = { action: deal.lastAuto.action, value: deal.lastAuto.value, at };
        this.resetClock(room, at);
        this.alignClock(room, at);
        changed = true;
      }
      if (changed) { room.revision++; this.ctx.storage.kv.put(TABLE_KEY, room); }
      await this.ledger.schedule(txn, alarmDeadline(room));
      return { changed, ledgerChanged };
    });
    if (result.changed) this.publish();
    if (result.ledgerChanged) this.ledger.publish();
  }

  // Manual and timed advances use the same rotation. A side call replays
  // the interrupted regular deal with its original dealer.
  private nextDeal(room: Active, at: number) {
    if (room.phase === "between") {
      room.round++;
      room.dealer = nextSeat(room.dealer);
    }
    if (room.seatOrder) {
      const dealer = room.seats[room.dealer]!.id;
      room.seats = room.seatOrder.map(index => room.seats[index]);
      room.dealer = room.seats.findIndex(p => p!.id === dealer);
      delete room.seatOrder;
    }
    delete room.nextDealAt;
    this.startDeal(room);
    this.resetClock(room, at);
  }

  private startDeal(room: Active) {
    delete room.reactions;
    const first = nextSeat(room.dealer);
    room.phase = "bidding";
    room.deal = { hands: dealHands(), bids: [null, null, null, null], wins: [0, 0, 0, 0],
      turn: first, trick: [], tricks: [], lastTrick: null };
    beginSharing(room);
  }

  private bid(room: Active, deal: Deal, seat: number, value: unknown, seriesId: string, at: number) {
    assert(room.phase === "bidding", 409, "Bidding is closed.");
    assert(typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 13,
      400, "Bid from 1 to 13 tricks.");
    const minimum = roundMinimum(room);
    const required = minimumCall(deal.bids, minimum);
    assert((value as number) >= required, 400, `Bid at least ${required} to reach a total of ${minimum}.`);
    deal.bidders ??= [null, null, null, null];
    deal.bidders[seat] = identity(room.seats[seat]!);
    deal.bids[seat] = value as number;
    deal.turn = nextSeat(seat);
    if (deal.bids.includes(null)) return false;
    const total = deal.bids.reduce<number>((sum, bid) => sum + (bid ?? 0), 0);
    if (awardsNine(room.round, total, minimum)) {
      this.ledger.write(seriesId, "award-online-round", {
        round: room.round, ...this.ledgerBids(room, deal), botDecisions: deal.botDecisions,
      }, at);
      // The unplayed hands never become part of the public trick history.
      deal.hands = [[], [], [], []];
      room.phase = "between";
      return true;
    }
    room.phase = "playing";
    const order = [1, 2, 3, 4].map((offset) => (room.dealer + offset) % 4);
    const high = highestBidder(order, (index) => deal.bids[index]);
    if (high !== undefined) {
      deal.side = { bidder: high, bid: deal.bids[high]!, outcome: null };
      deal.turn = high;
      this.ledger.write(seriesId, "start-online-side",
        { round: room.round, bidderId: (deal.bidders?.[high] ?? room.seats[high]!).id, ...this.ledgerBids(room, deal) }, at);
      return true;
    }
    return this.bookBids(room, deal, seriesId, at);
  }

  private ledgerBids(room: Active, deal: Deal) {
    const players = occupied(room).map((player, index) => deal.bidders?.[index] ?? identity(player));
    return { players, dealerId: players[room.dealer].id, bids: Object.fromEntries(players.map(({ id }, index) => [id, deal.bids[index]])) };
  }

  private bookBids(room: Active, deal: Deal, id: string, at: number) {
    if (deal.ledgerBids || deal.side) return false;
    this.ledger.write(id, "record-online-bids", { round: room.round, ...this.ledgerBids(room, deal) }, at);
    deal.ledgerBids = true;
    return true;
  }

  private play(room: Active, deal: Deal, seat: number, card: unknown, id: string, at: number) {
    assert(room.phase === "playing", 409, "Wait until bidding is complete.");
    assert(typeof card === "string" && legalCards(deal.hands[seat], deal.trick).includes(card),
      400, "Choose a legal card from your hand.");
    const ledgerChanged = this.bookBids(room, deal, id, at);
    appendCard(room, deal, seat, card as string);
    if (deal.trick.length < 4) return ledgerChanged;

    const scored = this.completeTrick(room, deal, id, at);
    if (seatsReserved(room) && deal.hands.every((hand) => hand.length === 1)) {
      deal.penultimate = deal.lastTrick ?? undefined;
      for (let index = 0; index < 4; index++) {
        const seat = deal.turn;
        const value = deal.hands[seat][0];
        if (room.seats[seat]?.bot) (deal.botDecisions ??= []).push({
          seat, trick: 13, value, samples: 0, reason: "Last card in hand. The table played it automatically.",
        });
        appendCard(room, deal, seat, value);
      }
      return this.completeTrick(room, deal, id, at, true);
    }
    return ledgerChanged || scored;
  }

  private completeTrick(room: Active, deal: Deal, id: string, at: number, automatic = false) {
    const winner = winningPlay(deal.trick).seat;
    deal.wins[winner]++;
    const remaining = deal.hands[winner].length;
    deal.lastTrick = { plays: deal.trick, winner, winnerId: room.seats[winner]!.id,
      number: 13 - remaining, completedAt: at, ...(automatic ? { automatic: true } : {}) };
    // Deals started by an earlier Worker lack the opening plays. Never invent those.
    deal.tricks?.push({ plays: deal.trick, winner });
    deal.trick = [];
    deal.turn = winner;
    if (deal.side) {
      const side = deal.side;
      const won = deal.wins[side.bidder];
      const result = highBidResult(side.bid, won, remaining);
      let changed = false;
      if (side.outcome === null && result !== null) {
        this.ledger.write(id, "score-online-side", { round: room.round, won, remaining }, at);
        side.outcome = result ? "WIN" : "LOSS";
        changed = true;
      }
      if (remaining) return changed;
      this.ledger.write(id, "close-online-side", { round: room.round, tricks: deal.tricks, botDecisions: deal.botDecisions }, at);
      room.phase = "side-result";
      return true;
    }
    deal.settledBids ??= [];
    let ledgerChanged = false;
    for (const bidder of highBidSeatIndices(deal.bids)) {
      if (deal.settledBids.includes(bidder) || highBidResult(deal.bids[bidder], deal.wins[bidder], remaining) === null) continue;
      this.ledger.write(id, "record-online-highbid", { round: room.round, bidderId: (deal.bidders?.[bidder] ?? room.seats[bidder]!).id,
        won: deal.wins[bidder], remaining }, at);
      deal.settledBids.push(bidder);
      ledgerChanged = true;
    }
    if (remaining) return ledgerChanged;

    const { players, bids, dealerId } = this.ledgerBids(room, deal);
    this.ledger.write(id, "record-online-round", {
      round: room.round, players, dealerId, tricks: deal.tricks, botDecisions: deal.botDecisions,
      bids,
      actuals: Object.fromEntries(players.map(({ id: playerId }, index) => [playerId, deal.wins[index]])),
    }, at);
    room.phase = room.round === ROUNDS ? "finished" : "between";
    if (room.phase === "finished") room.nextDealerId = this.ledger.roster().nextDealerId;
    return true;
  }

  private toggleBots(room: Active, live: Set<string>) {
    assert(!room.locked, 409, "Unlock the table to change bot seats.");
    assert(room.phase === "lobby", 409, "Change bot seats in the lobby.");
    if (occupied(room).some(p => p.bot)) {
      room.seats = room.seats.map(player => {
        if (!player?.bot) return player;
        const prior = room.replacedByBots?.[player.id];
        if (room.nextDealerId === player.id) room.nextDealerId = prior?.id;
        if (!prior || blockedReason(room, prior.token, prior.name) ||
          occupied(room).some(p => p.id === prior.id || samePerson(p, prior))) return null;
        const watching = room.pending.find(viewer => samePerson(viewer, prior));
        if (watching) {
          // A matching name on a different device does not grant a seat.
          if (watching.token !== prior.token || watching.name !== prior.name) return null;
          dropViewer(room, watching);
        }
        return prior;
      });
      delete room.replacedByBots;
      return;
    }
    const roster = this.ledger.roster().players;
    const available = roster.filter(p => p.bot);
    const usedNames = new Set([...roster, ...occupied(room), ...room.pending].map(p => p.name));
    const names = ["Bot Cedar", "Bot Maple", "Bot Alder"];
    let next = 0;
    room.seats = room.seats.map(player => {
      if (player && (player.token === room.host || player.token === captain(room) || live.has(player.token))) return player;
      let bot = available.shift();
      if (!bot) {
        while (usedNames.has(names[next])) next++;
        const id = String(room.nextPlayer++);
        let name = names[next++] ?? "Bot " + id;
        while (usedNames.has(name)) name += "·";
        usedNames.add(name);
        bot = { id, name, bot: true };
      }
      if (player) {
        (room.replacedByBots ??= {})[bot.id] = player;
        if (room.nextDealerId === player.id) room.nextDealerId = bot.id;
      }
      return { ...identity(bot), token: "bot:" + bot.id };
    });
    assert(occupied(room).some(p => p.bot), 409, "All four seats are already in use.");
  }

  private vacate(room: Active, seat: number, disposition: "spectate" | "kick" | "ban" | "remove") {
    const previous = room.seats[seat];
    if (!previous || previous.detached) throw new HttpError(409, "That seat is already open.");
    const person = previous.token && !previous.bot;
    if (disposition === "spectate") {
      assert(person && !previous.left, 409, "Choose a seated player.");
      addViewer(room, previous);
    }
    if (person) {
      revokeAccess(room, previous.token);
      if (midDeal(room)) rememberHand(room, previous, seat);
    }
    if (disposition === "ban") {
      assert(person, 409, "Choose a human player to ban.");
      (room.bans ??= []).push({ id: crypto.randomUUID(), name: previous.name, token: previous.token });
    } else if (disposition === "kick" && person) {
      (room.kicked ??= []).push(previous.token);
    }
    if (midDeal(room)) {
      const deal = room.deal!;
      // Once a bid has been made the original bidder keeps the points.
      deal.bidders ??= [null, null, null, null];
      if (deal.bids[seat] !== null) deal.bidders[seat] ??= identity(previous);
      room.seats[seat] = { ...identity(previous), token: "", left: true, detached: true };
      room.turnVersion = turnVersion(room) + 1;
    } else {
      room.seats[seat] = null;
    }
  }

  private assignViewer(room: Active, viewer: Viewer, target: number, at: number, live: Set<string>) {
    assert(!room.locked, 403, "Unlock the table to assign a seat.");
    assert(live.has(viewer.token), 409, "Wait for the spectator to reconnect.");
    const previous = room.seats[target];
    const during = midDeal(room);
    if (during) rememberHand(room, viewer, target);
    dropViewer(room, viewer);
    if (previous && !previous.detached) {
      const stays = !previous.left && !previous.bot && previous.token && live.has(previous.token);
      this.vacate(room, target, stays ? "spectate" : "remove");
    }
    room.seats[target] = null;
    const incoming = this.joinedPlayer(room, viewer.token, viewer.name, at);
    if (during && room.deal) {
      const deal = room.deal;
      const anotherSeat = (play: Play) => play.seat !== target && play.id === incoming.id;
      assert(!deal.bidders?.some((p, index) => index !== target && p?.id === incoming.id) &&
        !deal.trick.some(anotherSeat) && !deal.tricks?.some(t => t.plays.some(anotherSeat)),
        409, "This player has already held another hand in this deal.");
    }
    room.seats[target] = incoming;
    if (room.nextDealerId === previous?.id && previous) room.nextDealerId = incoming.id;
    if (during && room.deal?.turn === target) this.resetClock(room, at);
  }

  private command(room: Active, token: string, id: string, data: Payload, at: number, live: Set<string>, arrival: number) {
    const host = matches(token, captain(room));
    const seat = room.seats.findIndex((player) => player?.token === token);
    const { action, value, requestId, target, replace } = data;
    const viewer = room.pending.find(entry => entry.token === token);
    if (viewer && action === "leave") {
      dropViewer(room, viewer);
      return { room, refresh: false };
    }
    if (viewer && action === "request-hand") {
      assert(midDeal(room), 409, "Request a hand during a deal.");
      requestHand(room, viewer, target);
      return { room, refresh: false };
    }
    assert(seat >= 0, 403, "You do not have a seat at this table.");
    if (action === "answer-hand") {
      answerHand(room, room.seats[seat]!, requestId, value);
      return { room, refresh: false };
    }
    if (action === "spectate" && target === undefined) {
      assert(!host, 409, "Make another player host before spectating.");
      this.vacate(room, seat, "spectate");
      return { room };
    }
    if (action === "react") {
      const player = room.seats[seat]!;
      assert(!player.left && midDeal(room) && typeof value === "string" && REACTIONS.includes(value),
        400, "Choose a reaction during the deal.");
      const last = room.reactions?.[player.id];
      assert(!last || at - last.at >= 2500, 429, "Please wait before reacting again.");
      const recipient = typeof target === "string" ? occupied(room).find(p => p.id === target) :
        typeof target === "number" && Number.isInteger(target) ? room.seats[target] : null;
      assert(target === undefined || (recipient && !recipient.left),
        400, "Choose a seated player.");
      const targetId = recipient?.id;
      (room.reactions ??= {})[player.id] = { value: value as string, at, targetId };
      return { room, refresh: false };
    }
    if (action === "bid" || action === "play") {
      assert(!turnBlocked(room), 409, "The current turn is paused.");
      const deal = room.deal;
      if (!deal || deal.turn !== seat) throw new HttpError(409, "It is not your turn.");
      assert(deal.clock?.deadline == null || deal.clock.deadline + DELIVERY_GRACE_MS > arrival, 409, "Time is up.");
      const ledgerChanged = action === "play" ? this.play(room, deal, seat, value, id, at) : this.bid(room, deal, seat, value, id, at);
      deal.lastAuto = null;
      if (room.notices) delete room.notices[room.seats[seat]!.id];
      this.resetClock(room, at);
      return { room, ledgerChanged };
    }
    if (action === "take-host") {
      const previous = occupied(room).find(p => p.token === captain(room));
      assert(!host && !room.seats[seat]!.left && live.has(token) &&
        (!previous || previous.left || (!live.has(previous.token) && this.claimable(room, at))), 409, "The host is still available.");
      room.captain = token;
      delete room.hostAway;
      return { room };
    }
    if (action === "leave") {
      revokeAccess(room, token);
      if (midDeal(room)) rememberHand(room, room.seats[seat]!, seat);
      // Before the first ledger exists the lobby is the only record of
      // the owner's identity. Keep it available for exact-name returns.
      if (midDeal(room) || (!room.hasLedger && token === room.host)) room.seats[seat]!.left = true;
      else {
        assert(betweenDeals(room), 409, "Finish the current deal first.");
        room.seats[seat] = null;
      }
      return { room };
    }
    if (action === "return") {
      assert(room.seats[seat]?.left, 409, "You already have your seat.");
      delete room.seats[seat]!.left;
      return { room };
    }
    assert(host && !room.seats[seat]!.left, 403, "Only the active host can manage this table.");
    if (action === "lock") {
      assert(typeof value === "boolean", 400, "Choose a lock setting.");
      assert(!value || seatsReserved(room), 409, "Reserve all four seats before locking.");
      room.locked = Boolean(value);
      if (room.locked) {
        for (const watcher of room.pending) revokeAccess(room, watcher.token);
        room.pending = [];
      }
      return { room, ledgerChanged: room.hasLedger };
    }
    if (action === "transfer-host") {
      const next = typeof target === "number" && Number.isInteger(target) && target !== seat ? room.seats[target] : null;
      assert(next && !next.bot && !next.left && live.has(next.token), 409, "Choose another connected player to host.");
      room.captain = next!.token;
      delete room.hostAway;
      return { room };
    }
    if (action === "unban") {
      assert(room.bans?.some(person => person.id === target), 409, "This ban is no longer active.");
      room.bans = room.bans!.filter(person => person.id !== target);
      return { room };
    }
    if (action === "kick" || action === "ban" || action === "spectate") {
      if (typeof target === "string" && action !== "spectate") {
        const watcher = room.pending.find(person => person.id === target);
        if (!watcher) throw new HttpError(409, "This spectator already left.");
        dropViewer(room, watcher);
        if (action === "ban") (room.bans ??= []).push(watcher);
        else (room.kicked ??= []).push(watcher.token);
      } else {
        if (typeof target !== "number" || !Number.isInteger(target) || target === seat || target < 0 || target > 3) {
          throw new HttpError(400, "Choose another seat.");
        }
        this.vacate(room, target, action);
      }
      return { room };
    }
    if (action === "pause") {
      assert(midDeal(room) && !room.pausedBy && !room.sleeping, 409, "There is no running turn to pause.");
      room.pausedBy = room.seats[seat]!.name;
      room.turnVersion = turnVersion(room) + 1;
      return { room };
    }
    if (action === "resume") {
      assert(room.pausedBy || room.sleeping, 409, "The table is already running.");
      delete room.pausedBy;
      delete room.sleeping;
      room.turnVersion = turnVersion(room) + 1;
      return { room };
    }
    assert(!room.sleeping || action === "settle" || action === "end" || action === "rematch", 409, "Resume the table first.");
    if (action === "bots") {
      this.toggleBots(room, live);
      return { room };
    }
    if (action === "dealer") {
      assert(["lobby", "finished"].includes(room.phase) && (value === "" || occupied(room).some(p => p.id === value && !p.detached)),
        400, "Choose a seated dealer before the next game.");
      room.nextDealerId = value === "" ? null : value as string;
      return { room };
    }
    if (action === "shuffle") {
      assert(room.phase === "lobby" && seatsReserved(room), 409, "Reserve four seats in the lobby before shuffling.");
      assert(value === undefined && requestId === undefined && target === undefined && replace === undefined,
        400, "Shuffling seats takes no parameters.");
      const order = room.seatOrder ?? [0, 1, 2, 3];
      // Draw uniformly from the other 23 orders. Preview the result for
      // everyone and keep it through Start, just like a manual seat swap.
      do {
        room.seatOrder = shuffled(order);
      } while (room.seatOrder.every((position, i) => position === order[i]));
      return { room };
    }
    if (action === "swap") {
      const index = (n: unknown): n is number => typeof n === "number" && Number.isInteger(n) && n >= 0 && n < 4;
      if (!betweenDeals(room) || !index(target) || !index(value) || target === value) {
        throw new HttpError(409, "Choose two different seats between deals.");
      }
      const order = room.seatOrder ?? [0, 1, 2, 3];
      const first = order.indexOf(target);
      const second = order.indexOf(value);
      [order[first], order[second]] = [order[second], order[first]];
      room.seatOrder = order;
      return { room };
    }
    if (action === "order") {
      const ids = occupied(room).map(p => p.id);
      assert(betweenDeals(room) && seatsReserved(room) && Array.isArray(value) && value.length === 4 &&
        new Set(value).size === 4 && value.every(id => ids.includes(id)), 409, "Choose all four seats between deals.");
      room.seatOrder = (value as string[]).map(id => ids.indexOf(id));
      return { room };
    }
    if (action === "end") {
      assert(!this.ledger.pendingTie(), 409, "Settle the first-place tie before ending the table.");
      this.remember(room);
      const { name, host, recovery, revision, hasLedger, settings } = room;
      const abandoned = midDeal(room) && Boolean(room.deal?.ledgerBids || room.deal?.side);
      if (abandoned) this.ledger.write(id, room.deal?.side ? "close-online-side" : "abandon-online-round",
        room.deal?.side ? { round: room.round, canceled: true } : { round: room.round }, at);
      return { room: { name, host, captain: room.captain, recovery, revision, hasLedger, settings,
        bans: room.bans, ownerName: room.ownerName, phase: "ended" } satisfies Room, ledgerChanged: hasLedger };
    }
    if (action === "settle") {
      assert(room.phase === "finished", 409, "Finish all five deals first.");
      this.ledger.write(id, "settle-game", asObject(value, ["winnerId", "splitTie"]), at);
      return { room, ledgerChanged: true };
    }
    if (action === "settings") {
      assert(room.phase === "lobby", 409, "Set the rules in the lobby.");
      const settings = rulesFor(value);
      if (room.hasLedger) {
        const currency = room.settings?.currency ?? "USD";
        assert(!value || !Object.hasOwn(value, "currency") || settings.currency === currency,
          409, "Keep the ledger currency.");
        settings.currency = currency;
      }
      room.settings = settings;
      return { room };
    }
    if (action === "start" || action === "next" || action === "rematch") {
      // These actions request a fresh server deal. They have no client options.
      assert(value === undefined && requestId === undefined && target === undefined && replace === undefined,
        400, "Starting a deal takes no parameters.");
      const available = { start: "lobby", next: "between", rematch: "finished" } as const;
      const resumeRegular = action === "next" && room.phase === "side-result";
      assert(room.phase === available[action] || resumeRegular, 409, "You cannot start a deal right now.");
      assert(revealUntil(room.deal) <= at, 409, "The final trick is still being shown.");
      if (action === "rematch") {
        assert(!this.ledger.pendingTie(), 409, "Settle the first-place tie before playing again.");
        // Keep the finished game in history until Start. Everyone returns
        // to the same lobby, including bots and spectators. No fresh deal,
        // duplicate posting or clock while the host edits the next game.
        room.phase = "lobby";
        room.rematchLobby = true;
        room.round = 0;
        room.deal = null;
        delete room.sleeping;
        room.turnVersion = turnVersion(room) + 1;
        delete room.reactions;
        delete room.notices;
        delete room.watches;
        delete room.nextDealAt;
        return { room, ledgerChanged: true };
      }
      assert(seatsReserved(room), 409, "Reserve all four seats first.");
      if (action === "next") {
        this.nextDeal(room, at);
        return { room };
      }
      const prior = this.ledger.roster();
      const previous = prior.players.slice(0, 4);
      const players = startingSeats(room, previous);
      delete room.rematchLobby;
      const hasBots = players.some(player => player.bot);
      const practice = hasBots && this.ledger.practiceBots();
      const dealerId = room.nextDealerId === undefined ? prior.nextDealerId : room.nextDealerId;
      let dealer = players.findIndex(player => player.id === dealerId);
      if (dealer < 0 && dealerId !== null) dealer = previous.findIndex(player => player.id === prior.nextDealerId);
      delete room.seatOrder;
      delete room.nextDealerId;
      delete room.replacedByBots;
      room.seats = players;
      room.dealer = dealer < 0 ? randomIndex(4) : dealer;
      room.round = 1;
      if (!room.prepared) room.gameIndex = (room.gameIndex ?? Number(room.hasLedger)) + 1;
      if (room.prepared) {
        this.ledger.write(id, "seat-online-game", {
          players: players.map(identity), dealerId: players[room.dealer].id, practice, settings: room.settings,
        }, at);
        delete room.prepared;
      } else if (room.hasLedger) {
        this.ledger.write(id, "group-next", { mode: "online", settings: room.settings, practice,
          players: players.map(identity), dealerId: players[room.dealer].id }, at);
      } else {
        players.forEach((player, index) => { player.id = String(index + 1); });
        room.nextPlayer = 5;
        const settings = room.settings ?? tableSettings();
        this.ledger.write(id, "create", { name: room.name, players: players.map(({ name }) => name),
          ...(hasBots && { practice, botIds: players.filter(player => player.bot).map(p => p.id) }),
          rulesVersion: 2, pace: { bidSeconds: settings.bidSeconds, playSeconds: settings.playSeconds,
            botDelayMs: settings.botDelayMs, showBacks: settings.showBacks, cardCounter: settings.cardCounter },
          weights: settings.weights, stake: settings.stake, currency: settings.currency, minimumBid: settings.minimumBid,
          startDealerIndex: room.dealer, autoAwardEnabled: false, mode: "online" }, at);
        if (room.ownerName && !players.some(p => p.token === room.host)) {
          // The original owner may have handed off hosting and gone to watch
          // before the first shuffle. Keep their ledger identity on the bench.
          const ownerId = String(room.nextPlayer++);
          this.ledger.write(id, "register-member", { id: ownerId, name: room.ownerName }, at);
          this.ctx.storage.kv.put("ownerId", ownerId);
          this.ctx.storage.kv.put("memberTokens", { [ownerId]: room.host });
        }
        room.hasLedger = true;
      }
      delete room.watches;
      this.startDeal(room);
      this.resetClock(room, at);
      return { room, ledgerChanged: true };
    }
    if (action === "reject") {
      const entry = room.pending.find(person => person.id === requestId);
      if (!entry) throw new HttpError(409, "That spectator already left.");
      dropViewer(room, entry);
      return { room, refresh: false };
    }
    if (action === "approve" || action === "remove") {
      if (typeof target !== "number" || !Number.isInteger(target) || target < 0 || target > 3 || target === seat) {
        throw new HttpError(400, "Select a guest seat.");
      }
      if (action === "remove") {
        assert(betweenDeals(room), 409, "A guest seat can be removed between deals.");
        this.vacate(room, target, "remove");
        return { room };
      }
      const incoming = room.pending.find(entry => entry.id === requestId);
      if (!incoming) throw new HttpError(409, "That spectator already left.");
      assert(!room.seats[target] || replace === true, 409, "Confirm the seat change. Players rejoin using their own name.");
      this.assignViewer(room, incoming, target, at, live);
      return { room };
    }
    throw new HttpError(400, "Unknown table action.");
  }

  async fetch(request: Request, id: string, route?: string) {
    const arrival = Date.now();
    if (request.method === "GET") {
      if (route === "socket") return this.connect(request);
      const room = this.requireRoom();
      const token = request.headers.has("authorization") ? await digest(bearer(request)) : "";
      const host = matches(token, captain(room));
      const owner = matches(token, room.host);
      if (route === "export") {
        assert(owner && room.hasLedger, 403, "Only the ledger owner can export this ledger.");
        return this.ledger.backup();
      }
      const blocked = room.phase !== "ended" && blockedReason(room, token);
      if (!route && blocked) return json({ phase: "blocked", blocked, hasLedger: room.hasLedger });
      const ownSeat = token && room.phase !== "ended" ? occupied(room).find(p => p.token === token) : undefined;
      if (!route) return json({ name: room.name, phase: room.phase, host, owner, hasLedger: room.hasLedger,
        seated: Boolean(ownSeat && !ownSeat.left),
        ...(host && room.phase === "finished" && { revision: room.revision }),
        ...(ownSeat?.left && { away: true, revision: room.revision }),
        ...(owner && { hostId: Object.entries(this.memberTokens()).find(([, code]) => code === room.host)?.[0] }),
        ...(room.phase === "ended" && host ? { revision: room.revision, scores: this.ledger.snapshot() } : {}) });
    }
    if (request.method !== "POST" || !route || !["setup", "join", "recover", "command"].includes(route)) {
      return json({ error: "Method or route not supported." }, 405);
    }
    const token = await digest(bearer(request));
    const { data } = await readJson(request, 4096);
    const fields = asObject(data, route === "setup" ? ["name", "player", "recovery", "settings"] :
      route === "join" ? ["name", "watch"] : route === "recover" ? ["newToken"] :
        ["revision", "turnVersion", "gameIndex", "action", "value", "requestId", "target", "replace"]);
    const replacement = route === "setup" ? await backupVerifier(fields.recovery) :
      route === "recover" ? await digest(credential(fields.newToken)) : "";
    if (replacement) assert(token !== replacement, 400, "Use separate table and recovery codes.");
    const key = request.headers.get("idempotency-key");
    if (route === "command") assert(key && /^[a-f0-9-]{16,64}$/.test(key), 400, "Provide an idempotency key.");
    const status = await this.mutate(id, route, token, fields, replacement, key, arrival);
    return json(route === "setup" ? { accepted: true, id } : { accepted: true }, status);
  }

  private async mutate(id: string, route: string, token: string, fields: Payload,
    replacement: string, key: string | null, arrival: number) {
    const result = await this.ctx.storage.transaction(async (txn) => {
      const at = Date.now();
      let updated: Room;
      let ledgerChanged = false;
      let refresh = true;
      if (route === "setup") {
        const existing = this.room;
        if (existing && matches(token, existing.host) && matches(replacement, existing.recovery)) {
          this.requireRoom();
          return { status: 200 };
        }
        assert(!existing && !this.ledger.exists(), 409, "This table already exists.");
        const ownerName = nameFor(fields.player);
        updated = { name: nameFor(fields.name), ownerName, host: token, recovery: replacement, hasLedger: false,
          revision: 0, phase: "lobby", seats: [{ id: "1", name: ownerName, token }, null, null, null],
          pending: [], nextPlayer: 2, round: 0, dealer: 0, deal: null, seriesId: id, gameIndex: 0,
          settings: rulesFor(fields.settings) };
      } else {
        const room = this.requireRoom();
        if (room.phase !== "ended") {
          const reason = blockedReason(room, token, route === "join" ? String(fields.name) : undefined);
          assert(!reason, 403, reason);
        }
        if (route === "recover") {
          assert(matches(token, room.recovery), 403, "The host recovery code is incorrect.");
          assert(!roomHasToken(room, replacement) || matches(replacement, room.host), 409, "Use a new seat code.");
          if (matches(replacement, room.host)) return { status: 200 };
          this.replaceMemberToken(room.host, replacement);
          const previous = room.phase !== "ended" && occupied(room).find((player) => player.token === room.host);
          if (room.phase !== "ended") {
            assert(!blockedReason(room, replacement), 403, "This session is blocked.");
            revokeAccess(room, room.host);
          }
          if (previous) {
            if (midDeal(room)) rememberHand(room, { name: previous.name, token: replacement }, room.seats.indexOf(previous));
            previous.token = replacement;
            previous.awaySince = at;
          }
          if (room.captain === room.host) room.captain = replacement;
          room.host = replacement;
          updated = room;
          refresh = false;
        } else if (route === "command" && fields.action === "fresh") {
          if (room.phase === "lobby" && room.lastCommand?.key === key && room.lastCommand.token === token) return { status: 200 };
          assert(fields.revision === room.revision, 409, "The table changed. Review it first.");
          const live = this.liveTokens();
          assert(room.phase === "ended" || room.sleeping && !room.pending.some(p => p.token === token) &&
            (captain(room) === token || !occupied(room).some(p => !p.left && live.has(p.token))), 409, "This table is still in use.");
          updated = this.freshLobby(room, id, token, nameFor(fields.value), at);
          updated.lastCommand = { token, key: key! };
          ledgerChanged = updated.hasLedger;
        } else {
          if (room.phase === "ended") {
            assert(route === "command" && matches(token, captain(room)) && ["end", "settle"].includes(fields.action as string),
              410, "The host ended this table.");
            if (fields.action === "end" || !this.ledger.pendingTie()) return { status: 200 };
            assert(fields.revision === room.revision, 409, "Reload the table to review the latest scores.");
            this.ledger.write(id, "settle-game", asObject(fields.value, ["winnerId", "splitTie"]), at);
            updated = room;
            ledgerChanged = true;
          } else if (route === "join") {
            const name = nameFor(fields.name);
            assert(name === fields.name, 400, "Enter your exact name without extra spaces.");
            assert(fields.watch === undefined || fields.watch === true, 400, "Invalid spectator option.");
            const existing = occupied(room).find(player => player.token === token);
            assert(!fields.watch || !existing, 409, "This device already has a seat. Return to the game.");
            if (existing) {
              assert(existing.name === name, 409, "This device already has another seat.");
              if (!existing.left) return { status: 200 };
            }
            assert(!matches(token, room.recovery), 403, "Keep the host recovery code private.");
            const spectator = room.pending.find(p => p.token === token || p.name === name);
            if (spectator) {
              if (spectator.token === token && spectator.name === name) return { status: 200 };
              assert(spectator.token !== token && !this.liveTokens().has(spectator.token),
                409, "This spectator is already at the table.");
              dropViewer(room, spectator);
            }
            const matching = occupied(room).find(player => player.name === name && !player.detached);
            const free = room.seats.indexOf(null);
            const saved = this.ledger.roster().players.find(p => p.name === name);
            const known = this.knownPlayer(token);
            assert(!saved?.bot && !matching?.bot && (!known || known.name === name), 409, "Use your own registered human name.");
            // A request to watch must never reclaim a name or take an empty seat.
            assert(!fields.watch || !matching, 409, "This player has a seat. Use another name to watch.");
            if (matching) {
              assert(!saved || saved.id === matching.id, 409, "Choose a unique human player name.");
              this.limitClaims(at);
              this.assignToken(room, matching.id, token, at);
            } else if (!fields.watch && free !== -1 && (room.phase === "lobby" || (room.hasLedger && betweenDeals(room) && saved))) {
              room.seats[free] = this.joinedPlayer(room, token, name, at);
            } else {
              // A spectator has no seat and does not assume a ledger identity.
              if (room.pending.length >= MAX_VIEWERS) {
                const live = this.liveTokens();
                const absent = room.pending.find(entry => !live.has(entry.token));
                if (absent) dropViewer(room, absent);
              }
              assert(room.pending.length < MAX_VIEWERS, 409, "The spectator list is full.");
              assert(room.hasLedger || !room.ownerName || ((name === room.ownerName) === (token === room.host)),
                409, "Use the original owner session for this name.");
              addViewer(room, { name, token });
              refresh = false;
            }
            room.kicked = room.kicked?.filter(removed => removed !== token);
            updated = room;
          } else {
            const move = fields.action === "bid" || fields.action === "play";
            if ((room.lastCommand?.token === token && room.lastCommand.key === key) ||
              (move && room.recentMoves?.some((entry) => entry.token === token && entry.key === key))) return { status: 200 };
            // Emotes and sharing use stable player or request IDs, rechecked
            // below. A card play does not invalidate consent for this game.
            const directed = fields.action === "react" && typeof fields.target === "string";
            const sharing = (fields.action === "request-hand" || fields.action === "answer-hand") &&
              fields.gameIndex !== undefined && fields.gameIndex === room.gameIndex;
            assert(directed || sharing || (move && fields.turnVersion !== undefined
              ? fields.turnVersion === turnVersion(room) : fields.revision === room.revision),
            409, move ? "That turn has already moved on." : "The table updated. Review it and try again.");
            const change = this.command(room, token, id, fields, at, this.liveTokens(), arrival);
            updated = change.room;
            ledgerChanged = Boolean(change.ledgerChanged);
            if (updated.phase !== "ended" && updated.locked && !seatsReserved(updated)) {
              delete updated.locked;
              ledgerChanged = updated.hasLedger;
            }
            refresh = change.refresh !== false;
            if (updated.phase !== "ended") {
              updated.lastCommand = { token, key: key! };
              if (move) updated.recentMoves = [...(updated.recentMoves ?? []).slice(-15), updated.lastCommand];
            }
          }
        }
      }
      // Register a substitute before remembering a credential, even when
      // another player gets credit for this deal and the table ends immediately.
      // A fresh lobby still points at the previous game until the host starts.
      // Its new players belong to the next roster, never to the closed record.
      if (updated.hasLedger && updated.phase !== "ended" && updated.phase !== "finished" &&
          (updated.phase !== "lobby" || updated.prepared) &&
          (route === "join" || fields.action === "approve")) {
        const known = new Set(this.ledger.roster().players.map(player => player.id));
        for (const player of occupied(updated)) {
          if (!player.bot && !known.has(player.id)) {
            this.ledger.write(id, "register-member", { id: player.id, name: player.name }, at);
            ledgerChanged = true;
          }
        }
      }
      if (route === "recover" || route === "join" || ["start", "approve", "rematch", "fresh"].includes(String(fields.action))) this.remember(updated);
      updated.revision++;
      if (updated.phase !== "ended") {
        updated.seriesId ??= id;
        if (updated.deal) delete updated.deal.taken;
        this.trackPresence(updated, at, this.liveTokens());
      }
      this.ctx.storage.kv.put(TABLE_KEY, updated);
      if (refresh) await this.ledger.refresh(txn, at);
      await this.ledger.schedule(txn, alarmDeadline(updated));
      return { status: route === "setup" ? 201 : 200, changed: true, ledgerChanged };
    });
    if (result.changed) this.publish();
    if (result.ledgerChanged) this.ledger.publish();
    return result.status;
  }
}

function roomHasToken(room: Room, token: string) {
  return room.phase !== "ended" && (occupied(room).some((player) => player.token === token) ||
    room.pending.some((entry) => entry.token === token));
}
