// conformance tests of system:compare-needs
import assert from "node:assert/strict";
import test from "node:test";
import { loadSystem } from "./support/system.ts";

// conformance scenario alternatives of system:compare-needs
await test("alternatives: reports only absent toolchains as missing and only present below-pin tools as older", async () => {
  const { needsAgainst } = await loadSystem();

  const present = new Set(["python", "go", "node"]);
  const versions = new Map<string, string | undefined>([
    ["Go", "1.24.9"],
    ["Java", "17"],
  ]);

  const results = needsAgainst([{ module: "app", reqs: ["Python Go 1.25 Java 21 Node 24"] }], (cmd) => present.has(cmd), versions);
  assert.strictEqual(results.length, 1);

  const app = results[0];
  assert.ok(app !== undefined, "expected app module result");
  assert.strictEqual(app.module, "app");
  assert.deepStrictEqual(
    app.missing.map((item) => item.toolchain),
    ["Java"],
  );
  assert.strictEqual(app.older.length, 1);

  const olderGo = app.older[0];
  assert.ok(olderGo !== undefined, "expected older Go entry");
  assert.strictEqual(olderGo.toolchain, "Go");
  assert.strictEqual(olderGo.version, "1.25");
  assert.strictEqual(olderGo.found, "1.24.9");
});
