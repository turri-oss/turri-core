// conformance tests of system:share-capacity

import assert from "node:assert/strict";
import { test } from "node:test";
import { system } from "./support.ts";

// conformance scenario ownership of system:share-capacity
test("share-capacity: ownership", async () => {
  const gate = new system.ConcurrencyGate(1);
  const acA = new AbortController();
  const releaseA = await gate.acquire(acA.signal);

  let bGranted = false;
  let cGranted = false;
  const pB = gate.acquire().then((release) => {
    bGranted = true;
    return release;
  });
  const pC = gate.acquire().then((release) => {
    cGranted = true;
    return release;
  });

  acA.abort("cancel A");
  await system.yieldToHost();
  assert.strictEqual(bGranted, false);
  assert.strictEqual(cGranted, false);

  releaseA();
  releaseA();
  const releaseB = await pB;
  assert.strictEqual(bGranted, true);
  assert.strictEqual(cGranted, false);
  assert.strictEqual(gate.active, 1);

  gate.resize(2.8);
  const releaseC = await pC;
  assert.strictEqual(cGranted, true);
  assert.strictEqual(gate.active, 2);
  assert.strictEqual(gate.full, true);

  releaseB();
  releaseC();
});
