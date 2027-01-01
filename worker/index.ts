import { DurableObject } from "cloudflare:workers";
import {
  applyCommand,
  createGame,
  getSummary,
  historyEntries,
  historyFor,
  nextDealerIdFor,
  upgradeHistory,
  publicGame,
} from "../server/src/services/gameService.js";
import { HttpError, assert } from "../server/src/utils/errors.js";
import {
  asObject, backupVerifier, bearer, credential, digest, eventFromExport, failure, json, jsonHeaders, matches, payloadFor, readJson,
  type Event, type Payload,
} from "./protocol";
import { OnlineTable, TABLE_KEY, TABLE_ROUTE } from "./onlineTable";
import { RoomDirectory, SETUP_SCOPE } from "./roomCodes";

export { RoomDirectory };

interface Env {
  LEDGER: DurableObjectNamespace<TableRoom>;
  ROOM_CODES: DurableObjectNamespace<RoomDirectory>;
  LEDGER_IDLE_SECONDS?: string;
  BOT_TEST_DELAY_MS?: string;
  BOT_ROLLOUT?: string;
}

type Game = ReturnType<typeof createGame>;
type LedgerRow = { revision: number; editor: string; recovery: string; game: string };
type AuditRow = { revision: number; action: string; payload: string; at: number };
type Receipt = { revision: number; fingerprint: string };

const ROUTE = /^\/api\/ledger\/([1-9][0-9]{5})(?:\/(snapshot|socket|command|setup|editor|recover|export|history|visit|claim)(?:\/([1-9][0-9]*(?:-[1-9][0-9]*)?))?)?$/;
const FORMAT = "callbreak-ledger";
const VERSION = 1;
const RESTORE_EVENTS = 10_000;
const BACKUP_BYTES = 8 * 1024 * 1024;
const IDLE_SECONDS = 7 * 24 * 60 * 60;
const EXPIRY_KEY = "expiresAt";
const EXPIRED_MESSAGE = "This ledger expired. Restore a backup from the home page to continue.";
const directory = (env: Env) => env.ROOM_CODES.getByName("room-codes");

function snapshot(game: Game, revision: number, expiresAt: number | null, table?: { phase: string; locked?: boolean; rematchLobby?: boolean }) {
  return { version: VERSION, revision, expiresAt, game: publicGame(game), summary: getSummary(game),
    ...(table && { onlineTable: true, tablePhase: table.phase, tableLocked: Boolean(table.locked) }),
    ...(table?.rematchLobby && { rematchLobby: true }),
    ...(table?.phase === "ended" && { tableEnded: true }) };
}

function parseGame(data: string): Game {
  return JSON.parse(data);
}

export class TableRoom extends DurableObject<Env> {
  private table: OnlineTable = new OnlineTable(this.ctx, {
    practiceBots: () => this.env.BOT_ROLLOUT === "practice",
    testBotDelay: () => this.env.BOT_TEST_DELAY_MS === "100" ? 100 : undefined,
    exists: () => Boolean(this.findLedger()),
    roster: () => {
      const row = this.findLedger();
      if (!row) return { gameIndex: 0, players: [], closed: false };
      const game = parseGame(row.game);
      const nextDealerId = nextDealerIdFor(game);
      return { gameIndex: game.gameIndex, nextDealerId, players: [...game.players, ...game.inactivePlayers],
        closed: Boolean(game.settlementApplied || ("closedAt" in game && game.closedAt) || ("settlementSkipped" in game && game.settlementSkipped)) };
    },
    expiresAt: () => this.expiresAt(),
    refresh: (txn, at) => this.refreshExpiry(txn, at, this.expiresAt()),
    schedule: async (txn, deadline) => {
      const expiry = this.expiresAt();
      const next = expiry === null ? deadline ?? null : Math.min(expiry, deadline ?? expiry);
      if (next === await txn.getAlarm()) return;
      if (next === null) await txn.deleteAlarm();
      else await txn.setAlarm(next);
    },
    write: (seriesId, action, payload, at) => this.writeOnlineLedger(seriesId, action, payload, at),
    publish: () => {
      const row = this.requireLedger();
      this.broadcast(snapshot(parseGame(row.game), row.revision, this.expiresAt(), this.table.room));
    },
    backup: () => this.backup(),
    snapshot: () => {
      const row = this.findLedger();
      return row ? snapshot(parseGame(row.game), row.revision, this.expiresAt(), this.table.room) : null;
    },
    pendingTie: () => {
      const row = this.findLedger();
      return Boolean(row && getSummary(parseGame(row.game)).pendingTie.length);
    },
  });

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    // Existing series keep their URLs and regular IDs. Assign display numbers once,
    // in creation order, before serving any old sockets, requests or alarms.
    const row = this.findLedger();
    if (!row) return;
    if (!this.table.room) {
      const game = parseGame(row.game);
      const saved = Object.entries(this.table.memberTokens());
      const valid = saved.filter(([id]) => Object.hasOwn(game.balanceUnits, id));
      if (saved.length !== valid.length) ctx.storage.kv.put("memberTokens", Object.fromEntries(valid));
    }
    if (!env.LEDGER_IDLE_SECONDS) ctx.storage.kv.delete(EXPIRY_KEY);
    const game = parseGame(row.game);
    if (!("displayNumber" in game)) {
      ctx.storage.transactionSync(() => {
        let number = 1;
        for (const entry of this.sql.exec<{game: string}>("SELECT game FROM history ORDER BY game_index")) {
          const archived = parseGame(entry.game);
          number = upgradeHistory(archived, number);
          this.sql.exec("UPDATE history SET game = ? WHERE game_index = ?", JSON.stringify(archived), archived.gameIndex);
        }
        upgradeHistory(game, number);
        this.sql.exec("UPDATE ledger SET game = ? WHERE id = 1", JSON.stringify(game));
      });
    }
  }

  private get sql() {
    return this.ctx.storage.sql;
  }

  private initializeSchema() {
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS ledger (
        id INTEGER PRIMARY KEY CHECK (id = 1), revision INTEGER NOT NULL,
        editor TEXT NOT NULL, recovery TEXT NOT NULL, game TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS history (
        game_index INTEGER PRIMARY KEY, created_at INTEGER NOT NULL, game TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS audit (
        revision INTEGER PRIMARY KEY, action TEXT NOT NULL, payload TEXT NOT NULL, at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS receipt (
        command_key TEXT PRIMARY KEY, revision INTEGER NOT NULL, fingerprint TEXT NOT NULL
      );
    `);
  }

  private findLedger() {
    const schema = this.sql.exec("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'ledger'");
    if (!schema.toArray().length) return undefined;
    return this.sql.exec<LedgerRow>("SELECT revision, editor, recovery, game FROM ledger WHERE id = 1").toArray()[0];
  }

  private expiresAt() {
    return this.ctx.storage.kv.get<number>(EXPIRY_KEY) ?? null;
  }

  // Public invitations carry no player data. Recheck availability on every
  // resolution so a delayed alarm cannot reopen an expired room.
  invitationMode() {
    const deadline = this.expiresAt();
    if (deadline !== null && deadline <= Date.now()) return null;
    const room = this.table.room;
    if (room && room.phase !== "ended") return "play";
    return this.findLedger() ? "ledger" : null;
  }

  private requireActive(expiresAt: number | null) {
    if (expiresAt !== null && expiresAt <= Date.now()) throw new HttpError(410, EXPIRED_MESSAGE);
  }

  private requireLedger() {
    const row = this.findLedger();
    if (!row) throw new HttpError(404, "Ledger not found.");
    this.requireActive(this.expiresAt());
    return row;
  }

  private async refreshExpiry(txn: DurableObjectTransaction, at: number, current: number | null) {
    if (!this.env.LEDGER_IDLE_SECONDS && this.findLedger()) {
      if (current !== null) this.ctx.storage.kv.delete(EXPIRY_KEY);
      return null;
    }
    const idleSeconds = Number(this.env.LEDGER_IDLE_SECONDS ?? IDLE_SECONDS);
    assert(Number.isSafeInteger(idleSeconds) && idleSeconds > 0 && idleSeconds <= IDLE_SECONDS,
      500, "Invalid ledger expiration configuration.");
    const expiresAt = at + idleSeconds * 1000;
    this.ctx.storage.kv.put("retentionVersion", 2);
    this.ctx.storage.kv.put(EXPIRY_KEY, expiresAt);
    // The first alarm is committed with the saved state. Later saves only move the deadline.
    if (current === null) await txn.setAlarm(expiresAt);
    return expiresAt;
  }

  private extendLegacyDeadline() {
    const previous = this.expiresAt();
    if (previous && !this.env.LEDGER_IDLE_SECONDS && !this.ctx.storage.kv.get("retentionVersion")) {
      this.ctx.storage.kv.put(EXPIRY_KEY, previous + 6 * 86_400_000);
      this.ctx.storage.kv.put("retentionVersion", 2);
    }
  }

  async alarm() {
    return this.ctx.blockConcurrencyWhile(() => this.handleAlarm());
  }

  private async handleAlarm() {
    this.extendLegacyDeadline();
    const expiresAt = this.expiresAt();
    if (expiresAt === null) {
      if (this.table.room) return this.table.alarm();
      return;
    }
    if (expiresAt > Date.now()) {
      if (this.table.room) return this.table.alarm();
      await this.ctx.storage.setAlarm(expiresAt);
      return;
    }

    const kept = await this.ctx.storage.transaction(async (txn) => {
      const deadline = this.expiresAt();
      if (deadline === null || deadline > Date.now()) return true;
      const row = this.findLedger();
      if (row && Object.values(parseGame(row.game).balanceUnits).some(Boolean)) {
        const game = parseGame(row.game);
        if (!game.settlementApplied && !("closedAt" in game) && !("settlementSkipped" in game) && !getSummary(game).pendingTie.length) {
          this.writeOnlineLedger(game.seriesId, "close-group-game", {}, Date.now());
        }
        this.table.closeForGroup();
        this.ctx.storage.kv.delete(EXPIRY_KEY);
        await txn.deleteAlarm();
        return true;
      }
      return false;
    });
    if (kept) {
      this.table.notify();
      const row = this.findLedger();
      if (row) this.broadcast(snapshot(parseGame(row.game), row.revision, this.expiresAt(), this.table.room));
      return;
    }
    const sockets = this.ctx.getWebSockets();
    await this.ctx.storage.deleteAll();
    for (const socket of sockets) {
      try {
        socket.close(4004, "Ledger expired");
      } catch {
        // The client may already have disconnected.
      }
    }
  }

  private recordEvent(event: Event) {
    // Import limits protect the replay endpoint. They must never block a live deal.
    this.sql.exec("INSERT INTO audit VALUES (?, ?, ?, ?)", event.revision, event.action,
      JSON.stringify(event.payload), event.at);
  }

  private archive(game: Game) {
    this.sql.exec("INSERT INTO history VALUES (?, ?, ?)", game.gameIndex, game.createdAt, JSON.stringify(game));
  }

  private broadcast(view: ReturnType<typeof snapshot>) {
    const message = JSON.stringify(view);
    for (const socket of this.ctx.getWebSockets()) {
      if (this.table.ownsSocket(socket)) continue;
      try {
        socket.send(message);
      } catch {
        // A disconnected client fetches a snapshot when it reconnects.
      }
    }
  }

  private openSocket(request: Request) {
    if (request.headers.get("upgrade")?.toLowerCase() !== "websocket") {
      return json({ error: "WebSocket upgrade required." }, 426);
    }
    const row = this.requireLedger();
    const { 0: client, 1: server } = new WebSocketPair();
    this.ctx.acceptWebSocket(server);
    server.send(JSON.stringify(snapshot(parseGame(row.game), row.revision, this.expiresAt(), this.table.room)));
    return new Response(null, { status: 101, webSocket: client });
  }

  webSocketMessage(socket: WebSocket, message: string | ArrayBuffer) {
    if (this.table.ownsSocket(socket)) return this.table.socketMessage(socket, message);
    socket.close(1008, "Read-only connection");
  }

  webSocketClose(socket: WebSocket, code: number) {
    if (socket.readyState === WebSocket.CLOSING) {
      socket.close(code === 1005 || code === 1006 ? undefined : code);
    }
    if (this.table.ownsSocket(socket)) return this.table.socketClosed(socket);
  }

  webSocketError(socket: WebSocket) {
    if (this.table.ownsSocket(socket)) return this.table.socketClosed(socket);
  }

  private history(gameId?: string, before?: number) {
    const active = parseGame(this.requireLedger().game);
    if (gameId) {
      const [parentId] = gameId.split("-");
      if (active.gameId === parentId) return json(historyFor(active, gameId));
      const [entry] = this.sql.exec<{ game: string }>("SELECT game FROM history WHERE game_index = ?", parentId);
      if (!entry) return json({ error: "Game not found." }, 404);
      return json(historyFor(parseGame(entry.game), gameId));
    }
    // Page by regular ID so interrupted games never split across pages.
    const limit = before === undefined ? 100 : 25;
    const games: ReturnType<typeof historyEntries> = [];
    let count = 0;
    let last: number | null = null;
    let nextBefore: number | null = null;
    for (const row of this.sql.exec<{ game: string; game_index: number }>(
      "SELECT game_index, game FROM history WHERE game_index < ? ORDER BY game_index DESC LIMIT ?",
      before ?? Number.MAX_SAFE_INTEGER, limit + 1)) {
      if (count++ === limit) { nextBefore = last; break; }
      last = row.game_index;
      games.push(...historyEntries(parseGame(row.game)));
    }
    if (before === undefined || active.gameIndex < before) games.push(...historyEntries(active));
    games.sort((a, b) => a.displayNumber - b.displayNumber);
    return json({ currentGameId: active.gameId, games, nextBefore });
  }

  private ownerId(row: LedgerRow) {
    const owner = this.table.room?.host ?? row.editor;
    return Object.entries(this.table.memberTokens()).find(([, code]) => code === owner)?.[0] ??
      this.ctx.storage.kv.get<string>("ownerId") ?? "1";
  }

  private async claim(request: Request) {
    const token = await digest(bearer(request));
    const { data } = await readJson(request, 1024);
    const { name } = asObject(data, ["name"]);
    // A name is a trusted-group convenience. Throttle attempts per private link.
    const at = Date.now();
    const recent = (this.ctx.storage.kv.get<number[]>("claims") ?? []).filter(t => at - t < 60_000);
    this.requireLedger();
    assert(recent.length < 24, 429, "Too many attempts. Try again in a minute.");
    this.ctx.storage.kv.put("claims", [...recent, at]);
    const result = await this.ctx.storage.transaction(async (txn) => {
      const row = this.requireLedger();
      const game = parseGame(row.game);
      const roster = [...game.players, ...game.inactivePlayers];
      const players = roster.filter(p => p.name === name && !p.bot);
      assert(players.length === 1, 400, "Enter your exact registered player name.");
      const playerId = players[0].id;
      const room = this.table.room;
      const owner = playerId === this.ownerId(row);
      const members = this.table.memberTokens();
      assert(token !== (room?.recovery ?? row.recovery) &&
        (owner || token !== (room?.host ?? row.editor)) &&
        !Object.entries(members).some(([id, other]) => id !== playerId && token === other),
        409, "Use a fresh session for this player.");
      if (room) {
        this.table.claimPlayer(playerId, token, at);
        await this.table.schedule(txn);
      } else {
        this.ctx.storage.kv.put("memberTokens", { ...members, [playerId]: token });
      }
      if (owner) this.sql.exec("UPDATE ledger SET editor = ? WHERE id = 1", token);
      return { playerId, owner, online: Boolean(room && room.phase !== "ended") };
    });
    this.table.notify();
    return json(result);
  }

  private async editorRead(request: Request, route: string) {
    const verifier = await digest(bearer(request));
    const row = this.requireLedger();
    assert(matches(verifier, this.table.room?.host ?? row.editor), 403, "A valid editor credential is required.");
    if (route === "editor") return json({ authorized: true, hostId: this.ownerId(row) });
    return this.backup();
  }

  private backup() {
    // Capture the revision before streaming. The audit is append-only and a
    // concurrent move must not change the contents of an in-flight download.
    const row = this.requireLedger();
    const encoder = new TextEncoder();
    const header = JSON.stringify({ format: FORMAT, version: VERSION, ownerId: this.ownerId(row) });
    let after = 0;
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode(header.slice(0, -1) + ',"events":['));
      },
      pull: (controller) => {
        const page = this.sql.exec<AuditRow>(
          "SELECT * FROM audit WHERE revision > ? AND revision <= ? ORDER BY revision LIMIT 32", after, row.revision);
        for (const event of page) {
          const encoded = JSON.stringify({ ...event, payload: JSON.parse(event.payload) });
          controller.enqueue(encoder.encode((after ? "," : "") + encoded));
          after = event.revision;
        }
        if (after === row.revision) {
          controller.enqueue(encoder.encode("]}"));
          controller.close();
        }
      },
    });
    return new Response(stream, { headers: jsonHeaders });
  }

  private writeOnlineLedger(seriesId: string, action: string, payload: Payload, at: number) {
    const row = this.findLedger();
    const revision = (row?.revision ?? 0) + 1;
    const fields = payloadFor(action, payload);
    if (action === "create") {
      assert(!row, 409, "This ledger already exists.");
      this.initializeSchema();
      const game = createGame(seriesId, fields, at);
      this.sql.exec("INSERT INTO ledger VALUES (1, ?, '', '', ?)", revision, JSON.stringify(game));
    } else {
      if (!row) throw new HttpError(404, "Ledger not found.");
      const active = parseGame(row.game);
      const game = applyCommand(active, action, fields, at);
      if (active !== game) this.archive(active);
      this.sql.exec("UPDATE ledger SET revision = ?, game = ? WHERE id = 1", revision, JSON.stringify(game));
    }
    this.recordEvent({ revision, action, payload: fields, at });
  }

  private restore(seriesId: string, payload: unknown) {
    const { format, version, events, ownerId } = asObject(payload, ["format", "version", "events", "ownerId"]);
    if (format !== FORMAT || version !== VERSION || !Array.isArray(events) ||
        !events.length || events.length > RESTORE_EVENTS) {
      throw new HttpError(400, "Unsupported or oversized ledger backup.");
    }
    let active: Game | undefined;
    const archives: Game[] = [];
    const checked = events.map(eventFromExport);
    for (const { action, payload, at } of checked) {
      if (!active) active = createGame(seriesId, payload, at, true);
      else if (action !== "recover") {
        const next = applyCommand(active, action, payload, at, true);
        if (next !== active) archives.push(active);
        active = next;
      }
    }
    if (!active) throw new HttpError(400, "Backup is empty.");
    const humans = [...active.players, ...active.inactivePlayers].filter(player => !player.bot);
    const owner = ownerId === undefined ? humans.find(p => p.id === "1") ?? humans[0] : humans.find(p => p.id === ownerId);
    assert(owner, 400, "Choose a registered human owner.");
    return { active, archives, events: checked, ownerId: owner.id };
  }

  private async write(request: Request, seriesId: string, route: string) {
    const key = request.headers.get("idempotency-key");
    if (!key || !/^[a-f0-9-]{16,64}$/.test(key)) throw new HttpError(400, "Provide an idempotency key.");
    const token = bearer(request);
    const { raw, data } = await readJson(request, route === "setup" ? BACKUP_BYTES : 16_384);
    const { expectedRevision, action, payload, recoveryKey, newEditorKey } = asObject(data,
      route === "setup" ? ["expectedRevision", "action", "payload", "recoveryKey"] :
        route === "recover" ? ["expectedRevision", "newEditorKey"] :
          ["expectedRevision", "action", "payload"]);
    if (typeof expectedRevision !== "number" || !Number.isSafeInteger(expectedRevision) || expectedRevision < 0) {
      throw new HttpError(400, "Provide a valid expected revision.");
    }
    const [verifier, fingerprint, replacement] = await Promise.all([
      digest(token),
      digest(route + "\n" + raw),
      route === "setup" ? backupVerifier(recoveryKey) :
        route === "recover" ? digest(credential(newEditorKey)) : Promise.resolve(null),
    ]);
    if (replacement) assert(!matches(verifier, replacement), 400, "Use separate editor and recovery credentials.");

    const result = await this.ctx.storage.transaction(async (txn) => {
      const room = this.table.room;
      const row = this.findLedger();
      const currentExpiry = row ? this.expiresAt() : null;
      if (row) {
        this.requireActive(currentExpiry);
        assert(matches(verifier, route === "recover" ? row.recovery : room?.host ?? row.editor), 403, "Invalid credential.");
        const [receipt] = this.sql.exec<Receipt>("SELECT revision, fingerprint FROM receipt WHERE command_key = ?", key);
        if (receipt) {
          assert(matches(fingerprint, receipt.fingerprint), 409, "Idempotency key already used for a different request.");
          return {
            view: snapshot(parseGame(row.game), row.revision, currentExpiry, room),
            committedRevision: receipt.revision,
            replayed: true,
          };
        }
      }
      if (room) assert(route === "command" && ["group-next", "mark-paid"].includes(String(action)), 409,
        "This ledger is updated by the online table.");
      const previous = row?.revision ?? 0;
      if (previous !== expectedRevision) {
        throw new HttpError(409, "The ledger changed. Review the latest scores and try again.",
          { code: "STALE_REVISION", revision: previous });
      }
      const at = Date.now();
      let revision = previous + 1;
      let game: Game;
      if (route === "setup") {
        assert(!row && replacement, 409, "Ledger already exists.");
        this.initializeSchema();
        if (action === "restore") {
          const restored = this.restore(seriesId, payload);
          game = restored.active;
          this.ctx.storage.kv.put("ownerId", restored.ownerId);
          revision = restored.events.length;
          for (const archived of restored.archives) this.archive(archived);
          for (const event of restored.events) this.recordEvent(event);
        } else {
          assert(action === "create", 400, "Choose create or restore.");
          const fields = payloadFor("create", payload);
          assert(fields.mode === undefined && !fields.practice && fields.botIds === undefined, 400, "Create online ledgers from the table.");
          game = createGame(seriesId, fields, at);
          this.recordEvent({ revision, action: "create", payload: fields, at });
        }
        this.sql.exec("INSERT INTO ledger VALUES (1, ?, ?, ?, ?)", revision, verifier, replacement!, JSON.stringify(game));
      } else {
        if (!row) throw new HttpError(404, "Ledger not found.");
        const active = parseGame(row.game);
        if (route === "recover") {
          game = active;
          this.table.replaceMemberToken(row.editor, replacement!);
          this.recordEvent({ revision, action: "recover", payload: {}, at });
          this.sql.exec("UPDATE ledger SET editor = ?, revision = ? WHERE id = 1", replacement!, revision);
        } else {
          if (typeof action !== "string") throw new HttpError(400, "Provide a ledger command.");
          assert(!["record-online-round", "award-online-round", "record-online-bids", "record-online-highbid", "abandon-online-round", "next-online-game",
            "start-online-side", "score-online-side", "close-online-side", "seat-online-game", "register-member", "close-group-game"]
            .includes(action), 409, "Online games are recorded by the table.");
          if (action === "resolve-game") {
            assert(!getSummary(active).pendingTie.length, 409, "Choose a winner or split the tie in the ledger.");
          }
          const fields = payloadFor(action, payload);
          assert(fields.practice === undefined, 400, "Practice games are created by the table.");
          if (action === "finish-group-game") {
            assert(!room && !active.settlementApplied && !("closedAt" in active), 409, "This game is already finished.");
          }
          if (action === "group-next" && Array.isArray(fields.players)) {
            const members = this.table.memberTokens();
            for (const player of fields.players) {
              assert(player && typeof player.id === "string" && (!members[player.id] ||
                Object.hasOwn(active.balanceUnits, player.id)), 409, "This player ID is already reserved.");
            }
          }
          if (action === "group-next" && room) {
            // A rematch lobby still belongs to the settled game. A switch
            // to in-person play and Start both check this state atomically.
            const switching = room.phase === "lobby" && room.rematchLobby && fields.mode === "manual";
            assert(room.phase === "ended" || room.phase === "finished" || switching, 409, "Finish or end the table first.");
            if (room.phase === "ended" && !active.settlementApplied && !("settlementSkipped" in active) && !("closedAt" in active)) {
              applyCommand(active, "close-group-game", {}, at);
              this.recordEvent({ revision, action: "close-group-game", payload: {}, at });
              revision++;
            }
            this.table.remember(room);
          }
          game = applyCommand(active, action, fields, at);
          if (action === "group-next" || action === "open-online") {
            const hostId = this.ownerId(row);
            const host = room?.host ?? row.editor;
            const recovery = room?.recovery ?? row.recovery;
            this.sql.exec("UPDATE ledger SET editor = ?, recovery = ? WHERE id = 1", host, recovery);
            if (fields.mode === "online" || action === "open-online") {
              assert(action === "open-online" || fields.hostId === hostId, 409, "Keep the original host seat.");
              assert(game.players.some((p: {id: string}) => p.id === hostId), 400, "Include the ledger owner in the four seats.");
              const highestId = Math.max(...Object.keys(game.balanceUnits).map(Number), ...Object.keys(this.table.memberTokens()).map(Number));
              this.table.prepareGroup(seriesId, game.gameIndex, game.name, game.players, hostId,
                host, recovery, { ...game.pace, ...game.tableOptions, ...game.settlementConfig,
                  minimumBid: game.minimumBid, currency: game.currency }, highestId + 1, game.roundInfo[1].dealerId);
            } else {
              // Older tables could remember a guest credential without ever
              // recording that identity. Never let it attach to a future member.
              const saved = Object.entries(this.table.memberTokens()).filter(([id]) => Object.hasOwn(game.balanceUnits, id));
              this.ctx.storage.kv.put("memberTokens", Object.fromEntries(saved));
              this.ctx.storage.kv.delete(TABLE_KEY);
            }
          }
          if (game !== active) this.archive(active);
          if (action === "next-game") fields.dealerId = game.roundInfo[1].dealerId;
          this.recordEvent({ revision, action, payload: fields, at });
          this.sql.exec("UPDATE ledger SET revision = ?, game = ? WHERE id = 1", revision, JSON.stringify(game));
        }
      }
      this.sql.exec("INSERT INTO receipt VALUES (?, ?, ?)", key, revision, fingerprint);
      const expiresAt = await this.refreshExpiry(txn, at, currentExpiry);
      return { view: snapshot(game, revision, expiresAt, this.table.room), committedRevision: revision, replayed: false };
    });

    if (!result.replayed) {
      this.broadcast(result.view);
      if (this.table.room) this.table.notify();
      else if (action === "group-next") {
        for (const socket of this.ctx.getWebSockets("online-table")) socket.close(1000, "In-person game started");
      }
    }
    return route === "setup" ? json({ ...result, id: seriesId }, result.replayed ? 200 : 201) : json(result);
  }

  async fetch(request: Request): Promise<Response> {
    try {
      this.extendLegacyDeadline();
      const deadline = this.expiresAt();
      if (deadline !== null && deadline <= Date.now()) {
        const row = this.findLedger();
        if (row && Object.values(parseGame(row.game).balanceUnits).some(Boolean)) {
          await this.ctx.blockConcurrencyWhile(() => this.handleAlarm());
        }
      }
      const { pathname } = new URL(request.url);
      const table = pathname.match(TABLE_ROUTE);
      if (table) return await this.table.fetch(request, table[1], table[2]);
      const match = pathname.match(ROUTE);
      if (!match) return json({ error: "Route not found." }, 404);
      const [, seriesId, route = "snapshot", gameId] = match;
      if (gameId && route !== "history") return json({ error: "Route not found." }, 404);
      if (route === "claim" && request.method === "POST") return await this.claim(request);
      if (route === "visit" && request.method === "POST") {
        const token = await digest(bearer(request));
        const room = this.table.room;
        const row = this.findLedger();
        const member = matches(token, room?.host ?? row?.editor ?? "") ||
          (room && room.phase !== "ended" && room.seats.some((p) => p?.token === token)) ||
          Object.values(this.table.memberTokens()).includes(token);
        assert(member, 403, "Open with a member or editor credential.");
        await this.ctx.storage.transaction(async (txn) => {
          const at = Date.now();
          const deadline = this.expiresAt();
          this.requireActive(deadline);
          if (!deadline || at - (this.ctx.storage.kv.get<number>("lastVisit") ?? 0) > 3_600_000) {
            this.ctx.storage.kv.put("lastVisit", at);
            await this.refreshExpiry(txn, at, deadline);
          }
        });
        return json({ expiresAt: this.expiresAt() });
      }
      if (request.method === "GET") {
        if (route === "socket") return this.openSocket(request);
        if (route === "history") {
          const before = new URL(request.url).searchParams.get("before");
          if (before !== null) assert(Number.isSafeInteger(Number(before)) && Number(before) > 0, 400, "Invalid history page.");
          return this.history(gameId, before === null ? undefined : Number(before));
        }
        if (route === "editor" || route === "export") return await this.editorRead(request, route);
        if (route === "snapshot") {
          const row = this.requireLedger();
          return json(snapshot(parseGame(row.game), row.revision, this.expiresAt(), this.table.room));
        }
      }
      if (request.method === "POST" && ["setup", "command", "recover"].includes(route)) {
        return await this.write(request, seriesId, route);
      }
      return json({ error: "Method or route not supported." }, 405);
    } catch (error) {
      return failure(error);
    }
  }
}

// A short-lived local rate-limit decision keeps repeat requests to the
// same number off the directory. It never grants access to a seat or hand.
const visits = new Map<string, number>();
async function admit(env: Env, ip: string, code: string) {
  const visit = await digest(ip + "/" + code);
  if ((visits.get(visit) ?? 0) > Date.now()) return true;
  const until = await directory(env).admit(await digest(ip), visit);
  if (!until) return false;
  if (visits.size >= 1024) visits.delete(visits.keys().next().value!);
  visits.set(visit, until);
  return true;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const setup = url.pathname.match(/^\/api\/(ledger|table)\/setup$/);
    const check = url.pathname.match(/^\/api\/rooms\/([0-9]{6})$/);
    const match = url.pathname.match(ROUTE) ?? url.pathname.match(TABLE_ROUTE);
    // The internal per-room setup path is only reachable after allocation.
    if ((!setup && !check && !match) || match?.[2] === "setup") return json({ error: "API route not found." }, 404);
    const origin = request.headers.get("origin");
    if (origin && origin !== url.origin && (check || request.method !== "GET" || match?.[2] === "socket")) {
      return json({ error: "Use the ledger origin." }, 403);
    }
    const ip = request.headers.get("CF-Connecting-IP") ?? "local";
    try {
      if (setup) {
        if (request.method !== "POST") return json({ error: "Use POST to create a room." }, 405);
        const token = bearer(request);
        const key = request.headers.get("idempotency-key");
        if (!key || !/^[a-f0-9-]{16,64}$/.test(key)) throw new HttpError(400, "Provide an idempotency key.");
        const limit = setup[1] === "ledger" ? BACKUP_BYTES : 4096;
        assert(Number(request.headers.get("content-length")) <= limit, 413, "Request exceeds the ledger size limit.");
        assert(request.body && request.headers.get("content-type")?.split(";")[0].trim() === "application/json",
          415, "Send an application/json request.");
        const receipt = await digest([SETUP_SCOPE, setup[1], token, key].join("/"));
        const allocation = await directory(env).allocate(await digest(ip), receipt);
        if (allocation.limited) return json({ error: "Too many new rooms. Try again in a few minutes." }, 429);
        if (!allocation.code) return json({ error: "No unused room numbers remain." }, 503);
        const code = allocation.code;
        url.pathname = "/api/" + setup[1] + "/" + code + "/setup";
        return await env.LEDGER.getByName(code).fetch(new Request(url, request));
      }
      if (check && request.method !== "GET") return json({ error: "Use GET to open a room." }, 405);
      const code = check?.[1] ?? match![1];
      if (!await admit(env, ip, code)) {
        return json({ error: "Too many code attempts. Try again in a few minutes." }, 429);
      }
      const room = env.LEDGER.getByName(code);
      if (check) {
        const mode = await room.invitationMode();
        return mode ? json({ id: code, mode }) :
          json({ error: "Room not found. Check the six digits or ask for a fresh invitation." }, 404);
      }
      return await room.fetch(request);
    } catch (error) {
      return failure(error);
    }
  },
} satisfies ExportedHandler<Env>;
