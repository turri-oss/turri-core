// conformance tests of system:node-support
// conformance tests of system:core-identity

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { system } from "./support.ts";

function findInstalledPackageVersion(
  startDir: string,
  pkgName: string,
): string {
  let dir = startDir;
  while (true) {
    const candidate = path.join(
      dir,
      "node_modules",
      ...pkgName.split("/"),
      "package.json",
    );
    if (fs.existsSync(candidate)) {
      const parsed = JSON.parse(fs.readFileSync(candidate, "utf8")) as {
        version?: unknown;
      };
      if (typeof parsed.version === "string" && parsed.version.length > 0) {
        return parsed.version;
      }
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  throw new Error(
    `Could not find installed ${pkgName} package.json from ${startDir}`,
  );
}

// conformance scenario minimum of system:node-support
test("node-support: minimum", () => {
  assert.strictEqual(system.nodeVersionOk("22.18.99"), false);
  assert.strictEqual(system.nodeVersionOk("22.19.0"), true);
  assert.strictEqual(system.nodeVersionOk("23.0.0"), true);
});

// conformance scenario loaded-package of system:core-identity
test("core-identity: loaded-package", () => {
  const prevCwd = process.cwd();
  const outsideDir = fs.mkdtempSync(
    path.join(os.tmpdir(), "sys-conf-identity-"),
  );
  try {
    fs.writeFileSync(
      path.join(outsideDir, "package.json"),
      JSON.stringify({ name: "caller-pkg", version: "99.99.99" }),
      "utf8",
    );
    process.chdir(outsideDir);

    const loadedPkg = JSON.parse(
      fs.readFileSync(path.join(prevCwd, "package.json"), "utf8"),
    ) as { version: string };
    const expectedPiVersion = findInstalledPackageVersion(
      prevCwd,
      "@earendil-works/pi-coding-agent",
    );

    assert.strictEqual(system.PACKAGE_ROOT, prevCwd);
    assert.strictEqual(system.coreIdentity().version, loadedPkg.version);
    assert.strictEqual(system.coreVersion().version, loadedPkg.version);
    assert.strictEqual(system.coreVersion().pi, expectedPiVersion);
  } finally {
    process.chdir(prevCwd);
    fs.rmSync(outsideDir, { recursive: true, force: true });
  }
});
