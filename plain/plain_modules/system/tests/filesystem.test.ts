// conformance tests of system:publish-file
// conformance tests of system:inspect-paths
// conformance tests of system:machine-roots

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { system } from "./support.ts";

// conformance scenario replace of system:publish-file
test("publish-file: replace", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sys-conf-pub-"));
  try {
    const dest = path.join(dir, "nested", "dir", "target.txt");
    system.writeAtomically(dest, "abcdef");
    system.writeAtomically(dest, "é");

    const entries = fs.readdirSync(path.dirname(dest));
    assert.deepStrictEqual(entries, ["target.txt"]);
    assert.deepStrictEqual(fs.readFileSync(dest), Buffer.from([0xc3, 0xa9]));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// conformance scenario missing-tail of system:inspect-paths
test("inspect-paths: missing-tail", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sys-conf-paths-"));
  try {
    const real = path.join(dir, "real");
    fs.mkdirSync(real);
    const alias = path.join(dir, "alias");
    fs.symlinkSync(real, alias, "dir");

    const resolved = system.canonicalPath(path.join(alias, "new", "file"));
    assert.strictEqual(
      resolved,
      path.join(fs.realpathSync(real), "new", "file"),
    );
    assert.strictEqual(system.isFolder(alias), true);
    assert.strictEqual(system.isFileAt(alias), false);

    const missing = path.join(alias, "new", "file");
    assert.strictEqual(system.isFolder(missing), false);
    assert.strictEqual(system.isFileAt(missing), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// conformance scenario separate-lists of system:machine-roots
test("machine-roots: separate-lists", () => {
  assert.ok(system.LINUX_MACHINE.includes("/opt"));
  const linuxReadable = system.machineReadable("linux");
  assert.ok(!linuxReadable.includes("/opt"));
  assert.ok(linuxReadable.includes("/proc/self"));
  assert.deepStrictEqual(linuxReadable, system.machineReadable("darwin"));
});
