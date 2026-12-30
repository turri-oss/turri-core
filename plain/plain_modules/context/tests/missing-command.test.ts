// conformance tests of system:missing-command
import assert from "node:assert/strict";
import test from "node:test";
import { loadSystem } from "./support/system.ts";

// conformance scenario warning-or-cause of system:missing-command
await test("warning-or-cause: diagnoses exit 127 from earlier line, ignores exit 1 or 0, and gives unnamed on exit 69", async () => {
  const { missingToolchain } = await loadSystem();
  const output = "bash: cargo: command not found\ntests failed";

  assert.deepStrictEqual(missingToolchain({ exitCode: 127, output }), { command: "cargo" });
  assert.strictEqual(missingToolchain({ exitCode: 1, output }), undefined);
  assert.strictEqual(missingToolchain({ exitCode: 0, output }), undefined);
  assert.deepStrictEqual(missingToolchain({ exitCode: 69, output: "" }), {});
});

// conformance scenario ordinary-failure of system:missing-command
await test("ordinary-failure: distinguishes non-missing failure from exit 69/127 and trailing diagnostic lines", async () => {
  const { missingToolchain } = await loadSystem();

  assert.strictEqual(missingToolchain({ exitCode: 1, output: "python: No module named pip" }), undefined);
  assert.deepStrictEqual(missingToolchain({ exitCode: 69, output: "python: No module named pip" }), {});
  assert.deepStrictEqual(missingToolchain({ exitCode: 127, output: "python: No module named pip" }), {});

  const trailingOutput = "assertion failed\nbash: cargo: command not found\n\n";
  assert.deepStrictEqual(missingToolchain({ exitCode: 1, output: trailingOutput }), { command: "cargo" });
  assert.strictEqual(missingToolchain({ exitCode: 0, output: trailingOutput }), undefined);
});
