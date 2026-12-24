// conformance tests of system:publish-file
// conformance tests of system:inspect-paths
// conformance tests of system:machine-roots

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";

const systemEntryUrl = pathToFileURL(
  path.resolve(process.cwd(), "src/system/index.ts"),
).href;
const {
  writeAtomically,
  canonicalPath,
  isFileAt,
  isFolder,
  LINUX_MACHINE,
  machineReadable,
} = await import(systemEntryUrl);

// conformance scenario replace of system:publish-file
test("conformance scenario replace of system:publish-file", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "turri-publish-file-"));
  try {
    const destDir = path.join(tmpDir, "nested", "target");
    const dest = path.join(destDir, "output.txt");

    writeAtomically(dest, "abcdef");
    assert.strictEqual(fs.readFileSync(dest, "utf8"), "abcdef");

    writeAtomically(dest, "é");
    assert.deepStrictEqual(fs.readdirSync(destDir), ["output.txt"]);
    assert.deepStrictEqual(fs.readFileSync(dest), Buffer.from([0xc3, 0xa9]));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// conformance scenario missing-tail of system:inspect-paths
test("conformance scenario missing-tail of system:inspect-paths", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "turri-inspect-paths-"));
  try {
    const realDir = path.join(tmpDir, "real");
    fs.mkdirSync(realDir);
    const aliasDir = path.join(tmpDir, "alias");
    fs.symlinkSync(realDir, aliasDir, "dir");

    const resolvedReal = fs.realpathSync(realDir);
    const missingDescendant = path.join(aliasDir, "new", "file");

    assert.strictEqual(
      canonicalPath(missingDescendant),
      path.join(resolvedReal, "new", "file"),
    );
    assert.strictEqual(isFolder(aliasDir), true);
    assert.strictEqual(isFileAt(aliasDir), false);
    assert.strictEqual(isFolder(missingDescendant), false);
    assert.strictEqual(isFileAt(missingDescendant), false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// conformance scenario separate-lists of system:machine-roots
test("conformance scenario separate-lists of system:machine-roots", () => {
  assert.strictEqual(LINUX_MACHINE.includes("/opt"), true);

  const linuxReadable = machineReadable("linux");
  assert.strictEqual(linuxReadable.includes("/opt"), false);
  assert.strictEqual(linuxReadable.includes("/proc/self"), true);
  assert.deepStrictEqual(linuxReadable, machineReadable("darwin"));
});
