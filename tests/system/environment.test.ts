import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { AGENT_DIR, coreIdentity, coreVersion, MIN_NODE, nodeVersionOk, PACKAGE_ROOT, piVersion, runs } from "../../src/system/environment.ts";
import { checkNode } from "../../src/system/checks.ts";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function readJson(file: string): Record<string, unknown> {
  return JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
}

function resolveInstalledPiVersion(): string | undefined {
  let entry: string;
  try {
    entry = fileURLToPath(import.meta.resolve("@earendil-works/pi-coding-agent"));
  } catch {
    return undefined;
  }
  let dir = dirname(entry);
  while (true) {
    const manifest = join(dir, "package.json");
    if (existsSync(manifest)) {
      const pkg = readJson(manifest);
      if (pkg.name === "@earendil-works/pi-coding-agent" && typeof pkg.version === "string") {
        return pkg.version;
      }
    }
    const parent = dirname(dir);
    if (parent === dir) return undefined;
    dir = parent;
  }
}

function git(cwd: string, args: string[]): string {
  const res = spawnSync("git", args, { cwd, encoding: "utf8" });
  if (res.status !== 0) {
    throw new Error(`git ${args.join(" ")} failed: ${res.stderr}`);
  }
  return res.stdout.trim();
}

function evalFixture(
  envFile: string,
  cwd: string,
): { root: string; identity: ReturnType<typeof coreIdentity>; version: ReturnType<typeof coreVersion>; pi: string | undefined } {
  const script = `
    import { PACKAGE_ROOT, coreIdentity, coreVersion, piVersion } from ${JSON.stringify(envFile)};
    console.log(JSON.stringify({ root: PACKAGE_ROOT, identity: coreIdentity(), version: coreVersion(), pi: piVersion() }));
  `;
  const res = spawnSync(process.execPath, ["--input-type=module", "-e", script], { cwd, encoding: "utf8" });
  if (res.status !== 0) {
    throw new Error(`fixture eval failed: ${res.stderr}`);
  }
  return JSON.parse(res.stdout) as { root: string; identity: ReturnType<typeof coreIdentity>; version: ReturnType<typeof coreVersion>; pi: string | undefined };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("node-support", () => {
  it("accepts Node 22.19 and newer by major and minor alone", () => {
    expect(MIN_NODE).toEqual([22, 19]);
    expect(nodeVersionOk("22.18.99")).toBe(false);
    expect(nodeVersionOk("22.19.0")).toBe(true);
    expect(nodeVersionOk("22.19")).toBe(true);
    expect(nodeVersionOk("23.0.0")).toBe(true);
    expect(nodeVersionOk("23")).toBe(true);
    expect(nodeVersionOk("22")).toBe(false);
    expect(nodeVersionOk("21.99.99")).toBe(false);
    expect(nodeVersionOk("")).toBe(false);
    expect(nodeVersionOk()).toBe(true);
  });

  it("reports ok for the running Node and missing with guidance when older", () => {
    expect(checkNode()).toEqual({ level: "ok", name: "Node", detail: process.versions.node });

    const original = Object.getOwnPropertyDescriptor(process.versions, "node");
    Object.defineProperty(process.versions, "node", { value: "22.18.9", configurable: true });
    try {
      expect(checkNode()).toEqual({
        level: "missing",
        name: "Node",
        detail: "22.18.9 - turri needs 22.19 or newer",
        fix: "install a newer Node (https://nodejs.org, or `brew install node`)",
      });
    } finally {
      if (original) Object.defineProperty(process.versions, "node", original);
    }
  });
});

describe("core-identity", () => {
  it("reports the loaded package root, version, agent dir and installed pi version", () => {
    const expectedRoot = resolve(import.meta.dirname, "..", "..");
    expect(PACKAGE_ROOT).toBe(expectedRoot);
    expect(AGENT_DIR).toBe(join(homedir(), ".pi", "agent"));

    const expectedPkgVersion = readJson(join(expectedRoot, "package.json")).version as string;
    const expectedPiVersion = resolveInstalledPiVersion();
    expect(typeof expectedPiVersion).toBe("string");

    const id = coreIdentity();
    const ver = coreVersion();
    expect(id.version).toBe(expectedPkgVersion);
    expect(ver.version).toBe(expectedPkgVersion);
    expect(piVersion()).toBe(expectedPiVersion);
    expect(ver.pi).toBe(expectedPiVersion ?? null);

    if (!existsSync(join(expectedRoot, ".git"))) {
      expect(id.git_commit).toBeNull();
      expect(id.git_dirty).toBeNull();
      expect(ver.commit).toBeNull();
      expect(ver.changed).toBeNull();
    } else {
      const head = git(expectedRoot, ["rev-parse", "HEAD"]);
      const dirty = git(expectedRoot, ["status", "--porcelain", "--untracked-files=no"]).length > 0;
      expect(id.git_commit).toBe(head);
      expect(id.git_dirty).toBe(dirty);
      expect(ver.commit).toBe(head);
      expect(ver.changed).toBe(dirty);
    }
  });

  it("reports null git fields for a package without .git even inside an enclosing git repo", () => {
    const outer = makeTempDir("turri-outer-git-");
    git(outer, ["init"]);
    git(outer, ["config", "user.email", "test@example.com"]);
    git(outer, ["config", "user.name", "Test"]);
    writeFileSync(join(outer, "README.md"), "outer\n");
    git(outer, ["add", "README.md"]);
    git(outer, ["commit", "-m", "init"]);

    const pkgRoot = join(outer, "nested-pkg");
    const sysDir = join(pkgRoot, "src", "system");
    mkdirSync(sysDir, { recursive: true });
    writeFileSync(join(pkgRoot, "package.json"), JSON.stringify({ name: "nested", version: "9.8.7" }));
    cpSync(join(PACKAGE_ROOT, "src", "system", "environment.ts"), join(sysDir, "environment.ts"));

    const outsideCwd = makeTempDir("turri-cwd-");
    const result = evalFixture(join(sysDir, "environment.ts"), outsideCwd);
    expect(result.root).toBe(realpathSync(pkgRoot));
    expect(result.identity).toEqual({ version: "9.8.7", git_commit: null, git_dirty: null });
    expect(result.version).toEqual({ version: "9.8.7", commit: null, changed: null, pi: null });
    expect(result.pi).toBeUndefined();
  });

  it("reports HEAD and tracked-only dirty state in an isolated git fixture and ignores caller manifests", () => {
    const pkgRoot = makeTempDir("turri-git-pkg-");
    const sysDir = join(pkgRoot, "src", "system");
    mkdirSync(sysDir, { recursive: true });
    writeFileSync(join(pkgRoot, "package.json"), JSON.stringify({ name: "fixture-pkg", version: "4.5.6" }));
    cpSync(join(PACKAGE_ROOT, "src", "system", "environment.ts"), join(sysDir, "environment.ts"));
    mkdirSync(join(pkgRoot, "node_modules", "@earendil-works"), { recursive: true });
    symlinkSync(join(PACKAGE_ROOT, "node_modules", "@earendil-works", "pi-coding-agent"), join(pkgRoot, "node_modules", "@earendil-works", "pi-coding-agent"));

    git(pkgRoot, ["init"]);
    git(pkgRoot, ["config", "user.email", "test@example.com"]);
    git(pkgRoot, ["config", "user.name", "Test"]);
    writeFileSync(join(pkgRoot, "tracked.txt"), "one\n");
    git(pkgRoot, ["add", "tracked.txt", "package.json"]);
    git(pkgRoot, ["commit", "-m", "initial"]);
    const head = git(pkgRoot, ["rev-parse", "HEAD"]);
    const expectedPi = resolveInstalledPiVersion();

    const callerCwd = makeTempDir("turri-caller-");
    writeFileSync(join(callerCwd, "package.json"), JSON.stringify({ name: "caller-pkg", version: "0.0.1" }));
    const callerPi = join(callerCwd, "node_modules", "@earendil-works", "pi-coding-agent");
    mkdirSync(callerPi, { recursive: true });
    writeFileSync(join(callerPi, "package.json"), JSON.stringify({ name: "@earendil-works/pi-coding-agent", version: "99.99.99", main: "index.js" }));
    writeFileSync(join(callerPi, "index.js"), "export {};\n");

    const clean = evalFixture(join(sysDir, "environment.ts"), callerCwd);
    expect(clean.identity).toEqual({ version: "4.5.6", git_commit: head, git_dirty: false });
    expect(clean.version).toEqual({ version: "4.5.6", commit: head, changed: false, pi: expectedPi ?? null });
    expect(clean.pi).toBe(expectedPi);

    writeFileSync(join(pkgRoot, "untracked.txt"), "ignored for dirty\n");
    const untrackedOnly = evalFixture(join(sysDir, "environment.ts"), callerCwd);
    expect(untrackedOnly.identity).toEqual({ version: "4.5.6", git_commit: head, git_dirty: false });

    writeFileSync(join(pkgRoot, "tracked.txt"), "two\n");
    const dirty = evalFixture(join(sysDir, "environment.ts"), callerCwd);
    expect(dirty.identity).toEqual({ version: "4.5.6", git_commit: head, git_dirty: true });
    expect(dirty.version.changed).toBe(true);
  });

  it("reports unknown version, commit and dirty fields independently as null", () => {
    const outsideCwd = makeTempDir("turri-indep-cwd-");

    // 1) Missing/invalid package.json inside a valid git repo: version is null, git fields populated
    const noManifestRoot = makeTempDir("turri-no-manifest-");
    const noManifestSys = join(noManifestRoot, "src", "system");
    mkdirSync(noManifestSys, { recursive: true });
    cpSync(join(PACKAGE_ROOT, "src", "system", "environment.ts"), join(noManifestSys, "environment.ts"));
    git(noManifestRoot, ["init"]);
    git(noManifestRoot, ["config", "user.email", "test@example.com"]);
    git(noManifestRoot, ["config", "user.name", "Test"]);
    writeFileSync(join(noManifestRoot, "file.txt"), "a\n");
    git(noManifestRoot, ["add", "file.txt"]);
    git(noManifestRoot, ["commit", "-m", "init"]);
    const head = git(noManifestRoot, ["rev-parse", "HEAD"]);

    const noManifestRes = evalFixture(join(noManifestSys, "environment.ts"), outsideCwd);
    expect(noManifestRes.identity).toEqual({ version: null, git_commit: head, git_dirty: false });
    expect(noManifestRes.version).toEqual({ version: null, commit: head, changed: false, pi: null });

    // 2) Initialized git repo with no commits yet: commit is null, version and dirty populated
    const unbornRoot = makeTempDir("turri-unborn-git-");
    const unbornSys = join(unbornRoot, "src", "system");
    mkdirSync(unbornSys, { recursive: true });
    writeFileSync(join(unbornRoot, "package.json"), JSON.stringify({ name: "unborn", version: "1.2.3" }));
    cpSync(join(PACKAGE_ROOT, "src", "system", "environment.ts"), join(unbornSys, "environment.ts"));
    git(unbornRoot, ["init"]);

    const unbornRes = evalFixture(join(unbornSys, "environment.ts"), outsideCwd);
    expect(unbornRes.identity).toEqual({ version: "1.2.3", git_commit: null, git_dirty: false });
    expect(unbornRes.version).toEqual({ version: "1.2.3", commit: null, changed: false, pi: null });
  });
});

describe("runs", () => {
  it("returns true only when command exits zero", () => {
    expect(runs(process.execPath)).toBe(true);
    expect(runs(process.execPath, ["-e", "process.exit(0)"])).toBe(true);
    expect(runs(process.execPath, ["-e", "process.exit(2)"])).toBe(false);
    expect(runs("nonexistent-command-turri-test-xyz")).toBe(false);
  });
});
