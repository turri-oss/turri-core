// conformance tests of system:infer-stack
import assert from "node:assert/strict";
import test from "node:test";
import { loadSystem } from "./support/system.ts";

// conformance scenario pins of system:infer-stack
await test("pins: returns catalogue-ordered toolchains with distinct lowercase matches and highest supported pin", async () => {
  const { stackOf } = await loadSystem();

  const needs = stackOf("Go 1.9 Go 1.25 React REACT Node.js 22 Python 3.12");
  assert.strictEqual(needs.length, 3);

  const python = needs[0];
  const node = needs[1];
  const go = needs[2];
  assert.ok(python !== undefined, "expected Python entry");
  assert.ok(node !== undefined, "expected Node entry");
  assert.ok(go !== undefined, "expected Go entry");

  assert.strictEqual(python.toolchain, "Python");
  assert.deepStrictEqual(python.commands, ["python3", "python"]);
  assert.deepStrictEqual(python.words, ["python"]);
  assert.strictEqual(python.version, undefined);

  assert.strictEqual(node.toolchain, "Node");
  assert.deepStrictEqual(node.commands, ["node"]);
  assert.deepStrictEqual(node.words, ["react", "node.js"]);
  assert.strictEqual(node.version, "22");

  assert.strictEqual(go.toolchain, "Go");
  assert.deepStrictEqual(go.commands, ["go"]);
  assert.deepStrictEqual(go.words, ["go 1.9", "go 1.25"]);
  assert.strictEqual(go.version, "1.25");
});
