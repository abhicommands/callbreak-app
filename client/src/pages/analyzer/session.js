import { resolveCode } from "../../invitations.js";
import { ledgerCode, ledgerIndex, ledgerReader } from "./sources.js";

export function createSession() {
  const controller = new AbortController();
  const { signal } = controller;
  const worker = new Worker(new URL("./analysis.worker.js", import.meta.url), { type: "module" });
  let serial = 0;
  const pending = new Map();
  worker.onmessage = ({ data }) => {
    const task = pending.get(data.id);
    if (!task) return;
    pending.delete(data.id);
    if (data.error) task.reject(new Error(data.error));
    else task.resolve(data);
  };
  let failed = false;
  worker.onerror = () => {
    failed = true;
    for (const task of pending.values()) task.reject(new Error("Could not start the Analyzer. Reload the page and try again."));
    pending.clear();
  };
  function run(payload) {
    const id = ++serial;
    return new Promise((resolve, reject) => {
      if (failed) return reject(new Error("Could not load the Analyzer."));
      pending.set(id, { resolve, reject });
      worker.postMessage({ id, ...payload });
    });
  }

  async function analyze({ file, code, weights, minimumBid }, progress, receive) {
    if (file) {
      if (file.size > 8 * 1024 * 1024) throw new Error("Choose a single Game Log file under 8 MB.");
      let log;
      try { log = JSON.parse(await file.text()); }
      catch { throw new Error("This file isn’t valid JSON. Choose the file downloaded from Game Log."); }
      if (!signal.aborted) receive(await run({ input: { log, settings: { weights, minimumBid } }, show: true }));
      return;
    }
    const { id: key } = await resolveCode(ledgerCode(code), signal);
    const entries = await ledgerIndex(key, signal);
    const read = ledgerReader(key, signal);
    let ready = false;
    for (const [i, game] of entries.entries()) {
      if (signal.aborted) return;
      progress(i, entries.length);
      try {
        const input = await read(game.gameId);
        if (signal.aborted) return;
        const result = await run({ input, show: !ready });
        receive(result);
        ready = true;
      } catch (error) {
        if (signal.aborted || failed) throw error;
        receive({ skipped: { number: game.displayNumber, reason: error.message } });
      }
    }
    if (!ready) throw new Error("No game could be read. Check the ledger and try again.");
  }
  return {
    analyze, signal, select: number => run({ number, show: true }),
    close() {
      controller.abort();
      worker.terminate();
      pending.clear();
    },
  };
}
