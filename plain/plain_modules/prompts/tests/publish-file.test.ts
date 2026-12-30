// conformance tests of system:publish-file
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { loadSystem } from "./support/system.ts";

// conformance scenario replace of system:publish-file
await test("replace: creates nested parents, replaces content atomically and leaves only the UTF-8 target file", async () => {
  const { writeAtomically } = await loadSystem();
  const dir = mkdtempSync(path.join(os.tmpdir(), "turri-conformance-publish-"));
  try {
    const nestedDir = path.join(dir, "nested", "child");
    const target = path.join(nestedDir, "output.txt");

    writeAtomically(target, "abcdef");
    assert.strictEqual(readFileSync(target, "utf8"), "abcdef");

    writeAtomically(target, "é");

    assert.deepStrictEqual(readdirSync(nestedDir), ["output.txt"]);
    const raw = readFileSync(target);
    assert.strictEqual(raw.length, 2);
    assert.deepStrictEqual(raw, Buffer.from([0xc3, 0xa9]));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
