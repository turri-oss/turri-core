// conformance tests of system:node-support
import assert from "node:assert/strict";
import test from "node:test";
import { loadSystem } from "./support/system.ts";

// conformance scenario minimum of system:node-support
await test("minimum: rejects 22.18.99 and accepts 22.19.0 and 23.0.0", async () => {
  const { MIN_NODE, checkNode, nodeVersionOk } = await loadSystem();

  assert.deepStrictEqual(MIN_NODE, [22, 19]);
  assert.strictEqual(nodeVersionOk("22.18.99"), false);
  assert.strictEqual(nodeVersionOk("22.19.0"), true);
  assert.strictEqual(nodeVersionOk("23.0.0"), true);
  assert.strictEqual(nodeVersionOk(), true);

  const check = checkNode();
  assert.deepStrictEqual(check, {
    level: "ok",
    name: "Node",
    detail: process.versions.node,
  });
});
