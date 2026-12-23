import { DurableObject } from "cloudflare:workers";
import { randomIndex } from "../server/src/services/callbreakCards.js";

// One private directory per deployment. Only the Worker can call these
// methods. A code locates a public room and never carries a seat credential.
export class RoomDirectory extends DurableObject<unknown> {
  constructor(ctx: DurableObjectState, env: unknown) {
    super(ctx, env);
    ctx.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS invites (
        room TEXT PRIMARY KEY, code TEXT NOT NULL UNIQUE
      );
      CREATE TABLE IF NOT EXISTS retired (code TEXT PRIMARY KEY);
      CREATE TABLE IF NOT EXISTS attempts (
        visitor TEXT PRIMARY KEY, until INTEGER NOT NULL, count INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS attempts_expiry ON attempts (until);
    `);
  }

  // A limited number of lookups per source address, including misses.
  // Only a digest is stored. Expired buckets are collected on the next use.
  private allow(visitor: string, limit: number) {
    const sql = this.ctx.storage.sql;
    const now = Date.now();
    sql.exec("DELETE FROM attempts WHERE until <= ?", now);
    const [row] = sql.exec<{ count: number }>(
      "INSERT INTO attempts VALUES (?, ?, 1) ON CONFLICT(visitor) DO UPDATE SET count = count + 1 RETURNING count",
      visitor, now + 300_000);
    return row.count <= limit;
  }

  issue(room: string, visitor: string) {
    const sql = this.ctx.storage.sql;
    const [saved] = sql.exec<{ code: string }>("SELECT code FROM invites WHERE room = ?", room);
    if (saved) return saved.code;
    if (!this.allow("issue:" + visitor, 30)) return null;
    // No awaits between the lookup and insert. A collision can never
    // replace another room or change an existing invitation.
    for (let tries = 0; tries < 32; tries++) {
      const code = String(100000 + randomIndex(900000));
      const inserted = sql.exec(
        "INSERT OR IGNORE INTO invites SELECT ?, ? WHERE NOT EXISTS (SELECT 1 FROM retired WHERE code = ?)",
        room, code, code);
      if (inserted.rowsWritten) return code;
    }
    throw new Error("No available room code.");
  }

  resolve(code: string, visitor: string) {
    if (!this.allow("lookup:" + visitor, 20)) return { limited: true };
    const [entry] = this.ctx.storage.sql.exec<{ room: string }>("SELECT room FROM invites WHERE code = ?", code);
    return { room: entry?.room };
  }

  remove(room: string) {
    // A bookmarked six-digit URL must not open another group's ledger.
    // Keep only the retired number, with no room ID or player information.
    const sql = this.ctx.storage.sql;
    this.ctx.storage.transactionSync(() => {
      sql.exec("INSERT OR IGNORE INTO retired SELECT code FROM invites WHERE room = ?", room);
      sql.exec("DELETE FROM invites WHERE room = ?", room);
    });
  }
}
