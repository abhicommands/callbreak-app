import { DurableObject } from "cloudflare:workers";
import { randomIndex } from "../server/src/services/callbreakCards.js";

const WINDOW_MS = 300_000;
// Change with the room namespace. A pre-reset setup retry must never
// recreate an old invitation, even within the five-minute retry window.
export const SETUP_SCOPE = "v20-table-rooms";

// Keep this object's namespace and name across resets. Only the numbers
// are permanent. No room data, private credentials or aliases live here.
export class RoomDirectory extends DurableObject<{ LEDGER_IDLE_SECONDS?: string }> {
  constructor(ctx: DurableObjectState, env: { LEDGER_IDLE_SECONDS?: string }) {
    super(ctx, env);
    const sql = ctx.storage.sql;
    ctx.storage.transactionSync(() => {
      sql.exec("CREATE TABLE IF NOT EXISTS issued (code INTEGER PRIMARY KEY CHECK(code BETWEEN 100000 AND 999999))");
      // Upgrade the old directory once. Retain active and expired numbers
      // before discarding the old room IDs and the old rate-limit buckets.
      if (sql.exec("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='invites'").toArray().length) {
        sql.exec(`INSERT INTO issued SELECT CAST(code AS INTEGER) FROM invites
          UNION SELECT CAST(code AS INTEGER) FROM retired`);
        sql.exec("DROP TABLE invites; DROP TABLE retired; DROP TABLE IF EXISTS attempts");
      }
      sql.exec(`
        CREATE TABLE IF NOT EXISTS attempts (
          visitor TEXT PRIMARY KEY, until INTEGER NOT NULL, count INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS attempts_expiry ON attempts (until);
        CREATE TABLE IF NOT EXISTS recent_setups (
          request TEXT PRIMARY KEY, code INTEGER NOT NULL, until INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS setup_expiry ON recent_setups (until);
      `);
      if (ctx.storage.kv.get("setupScope") !== SETUP_SCOPE) {
        sql.exec("DELETE FROM recent_setups; DELETE FROM attempts");
        ctx.storage.kv.put("setupScope", SETUP_SCOPE);
      }
    });
  }

  // Remove transient request data even when the app goes quiet. One alarm
  // serves all visitors and never deletes anything from the issued list.
  private async scheduleCleanup(now: number) {
    if (await this.ctx.storage.getAlarm() === null) {
      await this.ctx.storage.setAlarm(now + WINDOW_MS);
    }
  }

  async alarm() {
    const sql = this.ctx.storage.sql;
    const now = Date.now();
    sql.exec("DELETE FROM attempts WHERE until <= ?", now);
    sql.exec("DELETE FROM recent_setups WHERE until <= ?", now);
    const [pending] = sql.exec(`SELECT 1 WHERE EXISTS (SELECT 1 FROM attempts)
      OR EXISTS (SELECT 1 FROM recent_setups)`);
    if (pending) await this.ctx.storage.setAlarm(now + WINDOW_MS);
  }

  private allow(visitor: string, limit: number, now: number) {
    const sql = this.ctx.storage.sql;
    sql.exec("DELETE FROM attempts WHERE until <= ?", now);
    const [row] = sql.exec<{ count: number }>(
      "INSERT INTO attempts VALUES (?, ?, 1) ON CONFLICT(visitor) DO UPDATE SET count = count + 1 RETURNING count",
      visitor, now + WINDOW_MS);
    return row.count <= limit;
  }

  // Count different room numbers, so following a game, reconnecting, or
  // reading a long history doesn't exhaust the shared network's budget.
  async admit(visitor: string, visit: string) {
    const sql = this.ctx.storage.sql;
    const now = Date.now();
    const [seen] = sql.exec<{ until: number }>("SELECT until FROM attempts WHERE visitor = ? AND until > ?", visit, now);
    if (seen) return seen.until;
    if (!this.allow("lookup:" + visitor, 20, now)) return 0;
    sql.exec("INSERT INTO attempts VALUES (?, ?, 0)", visit, now + WINDOW_MS);
    await this.scheduleCleanup(now);
    return now + WINDOW_MS;
  }

  async allocate(visitor: string, request: string) {
    const sql = this.ctx.storage.sql;
    const now = Date.now();
    const result = this.ctx.storage.transactionSync(() => {
      // HTTP retries use the same number, even if the first reply was lost.
      // The deduplication window ends before the earliest possible expiry.
      sql.exec("DELETE FROM recent_setups WHERE until <= ?", now);
      const [prior] = sql.exec<{ code: number }>("SELECT code FROM recent_setups WHERE request = ?", request);
      if (prior) return { code: String(prior.code) };
      if (!this.allow("issue:" + visitor, 30, now)) return { limited: true };
      const code = this.draw();
      if (code === null) return { exhausted: true };
      const ttl = Math.min(WINDOW_MS, Number(this.env.LEDGER_IDLE_SECONDS ?? 300) * 1000);
      sql.exec("INSERT INTO recent_setups VALUES (?, ?, ?)", request, code, now + ttl);
      return { code: String(code) };
    });
    await this.scheduleCleanup(now);
    return result;
  }

  private draw() {
    const sql = this.ctx.storage.sql;
    for (let tries = 0; tries < 16; tries++) {
      const code = 100000 + randomIndex(900000);
      if (sql.exec("INSERT OR IGNORE INTO issued VALUES (?)", code).rowsWritten) return code;
    }
    // A run of collisions near capacity cannot hide a remaining number.
    const [free] = sql.exec<{ code: number }>(`
      SELECT 100000 AS code WHERE NOT EXISTS (SELECT 1 FROM issued WHERE code = 100000)
      UNION ALL
      SELECT a.code + 1 FROM issued a LEFT JOIN issued b ON b.code = a.code + 1
      WHERE a.code < 999999 AND b.code IS NULL LIMIT 1
    `);
    if (!free) return null;
    sql.exec("INSERT INTO issued VALUES (?)", free.code);
    return free.code;
  }
}
