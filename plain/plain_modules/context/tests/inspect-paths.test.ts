// conformance tests of system:inspect-paths
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { loadSystem } from "./support/system.ts";

// conformance scenario missing-tail of system:inspect-paths
await test("missing-tail: resolves directory link prefix before missing tail and checks folder/file identity", async () => {
  const { canonicalPath, isFileAt, isFolder } = await loadSystem();
  const dir = mkdtempSync(path.join(os.tmpdir(), "turri-conformance-paths-"));
  try {
    const realDir = path.join(dir, "real");
    const aliasDir = path.join(dir, "alias");
    mkdirSync(realDir, { recursive: true });
    symlinkSync(realDir, aliasDir, process.platform === "win32" ? "junction" : "dir");

    const missingTarget = path.join(aliasDir, "new", "file");
    const expected = path.join(realpathSync(realDir), "new", "file");

    assert.strictEqual(canonicalPath(missingTarget), expected);
    assert.strictEqual(isFolder(aliasDir), true);
    assert.strictEqual(isFileAt(aliasDir), false);
    assert.strictEqual(isFolder(missingTarget), false);
    assert.strictEqual(isFileAt(missingTarget), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
