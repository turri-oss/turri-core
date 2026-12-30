// conformance tests of system:find-command
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { loadSystem } from "./support/system.ts";

// conformance scenario windows-order of system:find-command
await test("windows-order: prefers PATHEXT match in earlier directory over bare name and later directory", async () => {
  const { onThisMachine } = await loadSystem();
  const root = mkdtempSync(path.join(os.tmpdir(), "turri-conformance-find-cmd-"));
  try {
    const dirA = path.join(root, "A");
    const dirB = path.join(root, "B");
    mkdirSync(dirA, { recursive: true });
    mkdirSync(dirB, { recursive: true });

    const aExe = path.join(dirA, "demo.exe");
    const aBare = path.join(dirA, "demo");
    const bCmd = path.join(dirB, "demo.cmd");
    for (const file of [aExe, aBare, bCmd]) {
      writeFileSync(file, "stub\n", "utf8");
      chmodSync(file, 0o755);
    }

    const found = onThisMachine("demo", { Path: `${dirA};${dirB}`, PathExt: ".CMD;.EXE" }, "win32");
    assert.strictEqual(found, aExe);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
