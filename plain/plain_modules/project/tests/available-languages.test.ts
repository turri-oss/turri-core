// conformance tests of system:available-languages
import assert from "node:assert/strict";
import test from "node:test";
import { loadSystem } from "./support/system.ts";

// conformance scenario combined-check of system:available-languages
await test("combined-check: requires JDK for Java under combined check, while command presence alone admits Java but not TypeScript", async () => {
  const { languagesOnMachine, toolchainCheck } = await loadSystem();

  const present = new Set(["uv", "node", "java"]);
  const hasCommand = (cmd: string): boolean => present.has(cmd);

  const combined = languagesOnMachine(toolchainCheck(hasCommand, () => false));
  assert.deepStrictEqual(
    combined.ready.map((entry) => entry.language),
    ["Python"],
  );
  assert.deepStrictEqual(
    combined.missing.map((entry) => entry.language),
    ["TypeScript", "Go", "Rust", "Java"],
  );

  const commandOnly = languagesOnMachine(hasCommand);
  assert.deepStrictEqual(
    commandOnly.ready.map((entry) => entry.language),
    ["Python", "Java"],
  );
  assert.deepStrictEqual(
    commandOnly.missing.map((entry) => entry.language),
    ["TypeScript", "Go", "Rust"],
  );
});
