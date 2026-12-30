// conformance tests of system:core-identity
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { resolveBuildRoot, systemEntryPath } from "./support/system.ts";

interface ProbePayload {
  packageRoot: string;
  identity: {
    version: string | null;
    git_commit: string | null;
    git_dirty: boolean | null;
  };
  combined: {
    version: string | null;
    commit: string | null;
    changed: boolean | null;
    pi: string | null;
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function readNullableString(record: Record<string, unknown>, key: string): string | null {
  const value = record[key];
  assert.ok(value === null || typeof value === "string", `expected string | null for ${key}`);
  return value;
}

function readNullableBoolean(record: Record<string, unknown>, key: string): boolean | null {
  const value = record[key];
  assert.ok(value === null || typeof value === "boolean", `expected boolean | null for ${key}`);
  return value;
}

function readJsonVersion(manifestPath: string): string {
  const parsed: unknown = JSON.parse(readFileSync(manifestPath, "utf8"));
  assert.ok(isRecord(parsed), `expected object in ${manifestPath}`);
  const version = parsed["version"];
  assert.ok(typeof version === "string" && version.length > 0, `expected nonempty version in ${manifestPath}`);
  return version;
}

function findInstalledPiVersion(startDir: string): string {
  let current = realpathSync(startDir);
  while (true) {
    const candidate = path.join(current, "node_modules", "@earendil-works", "pi-coding-agent", "package.json");
    if (existsSync(candidate)) {
      return readJsonVersion(candidate);
    }
    const parent = path.dirname(current);
    if (parent === current) {
      assert.fail(`could not locate @earendil-works/pi-coding-agent manifest from ${startDir}`);
    }
    current = parent;
  }
}

function probeSystemIdentity(entryFile: string, cwd: string): ProbePayload {
  const entryUrl = pathToFileURL(entryFile).href;
  const script = [
    `const mod = await import(${JSON.stringify(entryUrl)});`,
    `const out = { packageRoot: mod.PACKAGE_ROOT, identity: mod.coreIdentity(), combined: mod.coreVersion() };`,
    `process.stdout.write(JSON.stringify(out));`,
  ].join(" ");
  const stdout = execFileSync(process.execPath, ["--input-type=module", "-e", script], {
    cwd,
    encoding: "utf8",
  });
  const parsed: unknown = JSON.parse(stdout);
  assert.ok(isRecord(parsed), "expected JSON payload object from probe");
  const packageRoot = parsed["packageRoot"];
  const identity = parsed["identity"];
  const combined = parsed["combined"];
  assert.ok(typeof packageRoot === "string" && packageRoot.length > 0, "expected packageRoot string");
  assert.ok(isRecord(identity), "expected identity object");
  assert.ok(isRecord(combined), "expected combined object");

  return {
    packageRoot,
    identity: {
      version: readNullableString(identity, "version"),
      git_commit: readNullableString(identity, "git_commit"),
      git_dirty: readNullableBoolean(identity, "git_dirty"),
    },
    combined: {
      version: readNullableString(combined, "version"),
      commit: readNullableString(combined, "commit"),
      changed: readNullableBoolean(combined, "changed"),
      pi: readNullableString(combined, "pi"),
    },
  };
}

// conformance scenario loaded-package of system:core-identity
await test("loaded-package: reports loaded package root, version, pi version and git metadata from outside cwd", () => {
  const buildRoot = resolveBuildRoot();
  const outsideDir = mkdtempSync(path.join(os.tmpdir(), "turri-conformance-outside-"));
  try {
    writeFileSync(path.join(outsideDir, "package.json"), JSON.stringify({ name: "caller-pkg", version: "9.9.9-caller" }), "utf8");

    const actual = probeSystemIdentity(systemEntryPath(buildRoot), outsideDir);
    const expectedVersion = readJsonVersion(path.join(buildRoot, "package.json"));
    const expectedPiVersion = findInstalledPiVersion(buildRoot);

    assert.strictEqual(realpathSync(actual.packageRoot), realpathSync(buildRoot));
    assert.strictEqual(actual.identity.version, expectedVersion);
    assert.strictEqual(actual.combined.version, expectedVersion);
    assert.strictEqual(actual.combined.pi, expectedPiVersion);

    const hasGit = existsSync(path.join(buildRoot, ".git"));
    if (!hasGit) {
      assert.strictEqual(actual.identity.git_commit, null);
      assert.strictEqual(actual.identity.git_dirty, null);
      assert.strictEqual(actual.combined.commit, null);
      assert.strictEqual(actual.combined.changed, null);
    } else {
      let head: string | null = null;
      try {
        head = execFileSync("git", ["rev-parse", "HEAD"], { cwd: buildRoot, encoding: "utf8" }).trim();
      } catch {
        head = null;
      }
      if (head !== null && head.length > 0) {
        const status = execFileSync("git", ["status", "--porcelain", "--untracked-files=no"], { cwd: buildRoot, encoding: "utf8" });
        const dirty = status.trim().length > 0;
        assert.strictEqual(actual.identity.git_commit, head);
        assert.strictEqual(actual.combined.commit, head);
        assert.strictEqual(actual.identity.git_dirty, dirty);
        assert.strictEqual(actual.combined.changed, dirty);
      }
    }
  } finally {
    rmSync(outsideDir, { recursive: true, force: true });
  }
});

// conformance scenario nested-package of system:core-identity
await test("nested-package: ignores enclosing git repo for nested package and symlinked alias", () => {
  const buildRoot = resolveBuildRoot();
  const workspace = mkdtempSync(path.join(os.tmpdir(), "turri-conformance-nested-"));
  try {
    const outerRepo = path.join(workspace, "outer-repo");
    const outsideDir = path.join(workspace, "outside");
    mkdirSync(outerRepo, { recursive: true });
    mkdirSync(outsideDir, { recursive: true });

    execFileSync("git", ["init"], { cwd: outerRepo, stdio: "ignore" });
    execFileSync("git", ["config", "user.name", "Conformance Test"], { cwd: outerRepo, stdio: "ignore" });
    execFileSync("git", ["config", "user.email", "conformance@example.com"], { cwd: outerRepo, stdio: "ignore" });
    writeFileSync(path.join(outerRepo, "README.md"), "outer repo\n", "utf8");
    execFileSync("git", ["add", "README.md"], { cwd: outerRepo, stdio: "ignore" });
    execFileSync("git", ["commit", "-m", "initial commit"], { cwd: outerRepo, stdio: "ignore" });

    const nestedPkg = path.join(outerRepo, "nested-pkg");
    const nestedSystemDir = path.join(nestedPkg, "src", "system");
    mkdirSync(nestedSystemDir, { recursive: true });
    writeFileSync(path.join(nestedPkg, "package.json"), JSON.stringify({ name: "nested-pkg", version: "7.4.2", type: "module" }), "utf8");
    cpSync(path.join(buildRoot, "src", "system"), nestedSystemDir, { recursive: true });

    const assertNestedIdentity = (pkgPath: string): void => {
      const actual = probeSystemIdentity(path.join(pkgPath, "src", "system", "index.ts"), outsideDir);
      assert.strictEqual(realpathSync(actual.packageRoot), realpathSync(nestedPkg));
      assert.deepStrictEqual(actual.identity, {
        version: "7.4.2",
        git_commit: null,
        git_dirty: null,
      });
      assert.strictEqual(actual.combined.version, "7.4.2");
      assert.strictEqual(actual.combined.commit, null);
      assert.strictEqual(actual.combined.changed, null);
    };

    assertNestedIdentity(nestedPkg);

    const aliasPkg = path.join(workspace, "alias-pkg");
    let symlinkCreated = false;
    try {
      symlinkSync(nestedPkg, aliasPkg, process.platform === "win32" ? "junction" : "dir");
      symlinkCreated = true;
    } catch {
      symlinkCreated = false;
    }
    if (symlinkCreated) {
      assertNestedIdentity(aliasPkg);
    }
  } finally {
    rmSync(workspace, { recursive: true, force: true });
  }
});
