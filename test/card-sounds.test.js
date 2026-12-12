import assert from "node:assert/strict";
import { test } from "node:test";
import { cardSample } from "../client/src/pages/online/cardSounds.js";

test("paper sounds vary and decay to silence at phone sample rates without clipping", () => {
  for (const rate of [44100, 48000]) {
    const samples = Array.from({ length: 7 }, (_, i) => cardSample(rate, i));
    assert.equal(new Set(samples.map(s => s[1200])).size, samples.length);
    for (const data of samples) {
      assert.equal(data[0], 0);
      assert.ok(Math.max(...data.map(Math.abs)) < 1);
      assert.ok(data.some(sample => Math.abs(sample) > .15));
      assert.ok(data.slice(-120).every(sample => Math.abs(sample) < .002));
    }
  }
});
