// conformance tests of system:share-capacity
import assert from "node:assert/strict";
import test from "node:test";
import { loadSystem } from "./support/system.ts";

// conformance scenario ownership of system:share-capacity
await test("ownership: preserves FIFO order, ignores post-grant cancel and duplicate release, and fills on resize", async () => {
  const { ConcurrencyGate, yieldToHost } = await loadSystem();

  const gate = new ConcurrencyGate(1);
  const controllerA = new AbortController();
  const releaseA = await gate.acquire(controllerA.signal);

  let bGranted = false;
  let cGranted = false;
  const grantB = gate.acquire().then((release) => {
    bGranted = true;
    return release;
  });
  const grantC = gate.acquire().then((release) => {
    cGranted = true;
    return release;
  });

  controllerA.abort(new Error("cancel A after grant"));
  await yieldToHost();
  assert.strictEqual(bGranted, false);
  assert.strictEqual(cGranted, false);
  assert.strictEqual(gate.active, 1);
  assert.strictEqual(gate.full, true);

  releaseA();
  releaseA();
  const releaseB = await grantB;
  await yieldToHost();
  assert.strictEqual(bGranted, true);
  assert.strictEqual(cGranted, false);
  assert.strictEqual(gate.active, 1);
  assert.strictEqual(gate.full, true);

  gate.resize(2.8);
  const releaseC = await grantC;
  assert.strictEqual(cGranted, true);
  assert.strictEqual(gate.limit, 2);
  assert.strictEqual(gate.active, 2);
  assert.strictEqual(gate.full, true);

  releaseB();
  releaseC();
  assert.strictEqual(gate.active, 0);
  assert.strictEqual(gate.full, false);
});
