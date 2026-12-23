import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { test } from "node:test";
import { localWorker } from "./local-worker.js";

const hex = size => randomBytes(size).toString("hex");

async function get(origin, path, source) {
  const headers = source ? { "CF-Connecting-IP": source } : {};
  const response = await fetch(origin + path, { headers, signal: AbortSignal.timeout(5000) });
  return { status: response.status, body: await response.json() };
}

test("six digit codes open the correct online table and stay stable across concurrent requests", { timeout: 30_000 }, async t => {
  const worker = await localWorker();
  t.after(() => worker.dispose());
  await worker.start();

  const id = hex(16);
  const token = hex(32);
  const table = await fetch(worker.origin + "/api/table/" + id + "/setup", {
    method: "POST",
    headers: { Authorization: "Bearer " + token, "Idempotency-Key": randomUUID(), "Content-Type": "application/json" },
    body: JSON.stringify({ name: "Friday", player: "Host", settings: { bidSeconds: 20, playSeconds: 15 } }),
  });
  assert.equal(table.status, 201);

  const issued = await get(worker.origin, "/api/ledger/" + id + "/code");
  assert.equal(issued.status, 200);
  assert.match(issued.body.code, /^\d{6}$/);
  const [first, second, third] = await Promise.all([
    get(worker.origin, "/api/ledger/" + id + "/code"),
    get(worker.origin, "/api/ledger/" + id + "/code"),
    get(worker.origin, "/api/ledger/" + id + "/code"),
  ]);
  assert.deepEqual([first.body.code, second.body.code, third.body.code], Array(3).fill(issued.body.code));

  const opened = await get(worker.origin, "/api/rooms/" + issued.body.code);
  assert.equal(opened.status, 200);
  assert.deepEqual(opened.body, { id, mode: "play" });
  assert.equal((await get(worker.origin, "/api/table/" + id)).status, 200);
});

test("six digit codes open an existing ledger and unknown or invalid invitations fail", { timeout: 30_000 }, async t => {
  const worker = await localWorker();
  t.after(() => worker.dispose());
  await worker.start();

  const id = hex(16);
  const editor = hex(32);
  const response = await fetch(worker.origin + "/api/ledger/" + id + "/setup", {
    method: "POST",
    headers: { Authorization: "Bearer " + editor, "Idempotency-Key": randomUUID(), "Content-Type": "application/json" },
    body: JSON.stringify({ expectedRevision: 0, action: "create", payload: {
      name: "Friday", players: ["A", "B", "C", "D"], weights: [5, 10, 15], rulesVersion: 2,
    } }),
  });
  assert.equal(response.status, 201);

  const code = await get(worker.origin, "/api/ledger/" + id + "/code");
  assert.equal(code.status, 200);
  assert.match(code.body.code, /^\d{6}$/);
  assert.deepEqual(await get(worker.origin, "/api/rooms/" + code.body.code), {
    status: 200, body: { id, mode: "ledger" },
  });

  for (const invalid of ["000000", "12345", "abcdef"]) {
    const result = await get(worker.origin, "/api/rooms/" + invalid);
    assert.equal(result.status, 404);
    assert.match(result.body.error, /not found/i);
  }
  const nonexistent = await get(worker.origin, "/api/ledger/" + hex(16) + "/code");
  assert.equal(nonexistent.status, 404);
});

test("unknown-code checks are rate limited by the request source", { timeout: 30_000 }, async t => {
  const worker = await localWorker();
  t.after(() => worker.dispose());
  await worker.start();

  for (let attempt = 0; attempt < 20; attempt++) {
    const result = await get(worker.origin, "/api/rooms/" + String(100000 + attempt), "203.0.113.11");
    assert.equal(result.status, 404);
  }
  const limited = await get(worker.origin, "/api/rooms/999999", "203.0.113.11");
  assert.equal(limited.status, 429);
  assert.match(limited.body.error, /Too many code attempts/);

  const separateVisitor = await get(worker.origin, "/api/rooms/999999", "203.0.113.12");
  assert.equal(separateVisitor.status, 404);
});
