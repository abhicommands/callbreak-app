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

async function setup(origin, mode, { token = hex(32), key = randomUUID(), body, path } = {}) {
  const response = await fetch(origin + (path ?? `/api/${mode}/setup`), {
    method: "POST",
    headers: { Authorization: "Bearer " + token, "Idempotency-Key": key, "Content-Type": "application/json" },
    body: JSON.stringify(body ?? (mode === "table" ? { name: "Friday", player: "Host" } : {
      expectedRevision: 0, action: "create", payload: {
        name: "Friday", players: ["A", "B", "C", "D"], weights: [5, 10, 15], rulesVersion: 2,
      },
    })),
  });
  return { status: response.status, body: await response.json() };
}

test("concurrent setups share one pool, and retries keep the same six-digit primary ID", async t => {
  const worker = await localWorker();
  t.after(() => worker.dispose());
  await worker.start();
  const { origin } = worker;
  const attempts = Array.from({ length: 8 }, (_, i) =>
    ({ mode: i % 2 ? "ledger" : "table", key: randomUUID(), token: hex(32) }));
  const rooms = await Promise.all(attempts.map(options => setup(origin, options.mode, options)));
  const ids = rooms.map(({ body }) => body.id);
  assert.equal(new Set(ids).size, attempts.length);
  for (const [i, { status, body }] of rooms.entries()) {
    assert.equal(status, 201);
    assert.match(body.id, /^[1-9]\d{5}$/);
    const { mode } = attempts[i];
    if (mode === "ledger") assert.equal(body.view.game.seriesId, body.id);
    const reads = await Promise.all(Array.from({ length: 3 }, () => get(origin, "/api/rooms/" + body.id)));
    for (const read of reads) {
      assert.deepEqual(read, { status: 200, body: { id: body.id, mode: mode === "ledger" ? "ledger" : "play" } });
    }
    const data = await get(origin, "/api/" + mode + "/" + body.id);
    assert.equal(data.status, 200);
    if (mode === "ledger") assert.equal(data.body.game.seriesId, body.id);
    else assert.equal(data.body.phase, "lobby");
    assert.equal((await get(origin, "/api/ledger/" + body.id + "/code")).status, 404);
  }
  await worker.stop();
  await worker.start();
  for (const options of attempts.slice(0, 2)) {
    const retries = await Promise.all([1, 2].map(() => setup(origin, options.mode, options)));
    assert.deepEqual(retries.map(r => r.status), [200, 200]);
    assert.ok(retries.every(r => r.body.id === ids[attempts.indexOf(options)]));
    const independent = await setup(origin, options.mode, { key: options.key });
    assert.equal(independent.status, 201);
    assert.ok(!ids.includes(independent.body.id));
  }
});

test("clients cannot choose, reassign or revive a room number through setup", async t => {
  const worker = await localWorker();
  t.after(() => worker.dispose());
  await worker.start();
  const { origin } = worker;
  const { body: { id } } = await setup(origin, "table");
  const other = id === "123456" ? "654321" : "123456";
  for (const kind of ["table", "ledger"]) {
    for (const code of [other, id, hex(16)]) {
      const response = await setup(origin, kind, { path: `/api/${kind}/${code}/setup` });
      assert.equal(response.status, 404);
    }
    assert.equal((await get(origin, `/api/${kind}/${other}`)).status, 404);
    assert.equal((await setup(origin, kind, { body: { id: other, player: "Amy", name: "One" } })).status, 400);
  }
  assert.equal((await get(origin, "/api/table/" + id)).body.name, "Friday");
  for (const invalid of ["000000", "12345", "abcdef", hex(16), other]) {
    const result = await get(origin, "/api/rooms/" + invalid);
    assert.equal(result.status, 404);
    assert.match(result.body.error, /not found/i);
  }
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

  // Direct table and ledger endpoints share the same throttle. Opening
  // several views of one code doesn't consume another distinct attempt.
  for (const route of ["/api/ledger/999999/history", "/api/table/999999"]) {
    assert.equal((await get(worker.origin, route, "203.0.113.11")).status, 429);
  }
  assert.equal((await get(worker.origin, "/api/table/100000", "203.0.113.11")).status, 404);
  const separateVisitor = await get(worker.origin, "/api/rooms/999999", "203.0.113.12");
  assert.equal(separateVisitor.status, 404);
});
