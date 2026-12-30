import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { AGENT_DIR, MIN_NODE, PACKAGE_ROOT, coreIdentity, coreVersion, nodeVersionOk, piVersion, runs } from "../../src/system/environment.ts";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function cleanGitEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  delete env.GIT_DIR;
  delete env.GIT_WORK_TREE;
  delete env.GIT_INDEX_FILE;
  return env;
}

function git(cwd: string, args: string[]): string {
  return execFileSync("git", args, { cwd, env: cleanGitEnv(), encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

function initCommittedRepo(dir: string): string {
  git(dir, ["init"]);
  git(dir, ["config", "user.email", "test@example.com"]);
  git(dir, ["config", "user.name", "Test"]);
  writeFileSync(join(dir, "tracked.txt"), "initial\n", "utf8");
  git(dir, ["add", "tracked.txt"]);
  git(dir, ["commit", "-m", "initial"]);
  return git(dir, ["rev-parse", "HEAD"]);
}

function copySystemPackage(dest: string, version: string): void {
  mkdirSync(join(dest, "src", "system"), { recursive: true });
  writeFileSync(join(dest, "package.json"), JSON.stringify({ name: "fixture-pkg", version, type: "module" }), "utf8");
  cpSync(join(PACKAGE_ROOT, "src", "system", "environment.ts"), join(dest, "src", "system", "environment.ts"));
}

function independentPiVersion(): string {
  const resolved = fileURLToPath(import.meta.resolve("@earendil-works/pi-coding-agent"));
  let dir = dirname(resolved);
  for (;;) {
    const manifest = join(dir, "package.json");
    if (existsSync(manifest)) {
      const parsed = JSON.parse(readFileSync(manifest, "utf8")) as { name?: string; version?: string };
      if (parsed.name === "@earendil-works/pi-coding-agent" && typeof parsed.version === "string") {
        return parsed.version;
      }
    }
    const parent = dirname(dir);
    if (parent === dir) throw new Error("Could not find installed @earendil-works/pi-coding-agent manifest");
    dir = parent;
  }
}

type EnvModule = typeof import("../../src/system/environment.ts");

async function loadEnvFrom(pkgRoot: string, cacheBust: string): Promise<EnvModule> {
  const url = `${pathToFileURL(join(pkgRoot, "src", "system", "environment.ts")).href}?t=${cacheBust}`;
  return (await import(url)) as EnvModule;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("node-support", () => {
  it("accepts Node 22.19 and newer by major and minor alone", () => {
    expect(MIN_NODE).toEqual([22, 19]);
    expect(nodeVersionOk("22.18.99")).toBe(false);
    expect(nodeVersionOk("22.19.0")).toBe(true);
    expect(nodeVersionOk("22.19")).toBe(true);
    expect(nodeVersionOk("23.0.0")).toBe(true);
    expect(nodeVersionOk("22")).toBe(false);
    expect(nodeVersionOk("21.99.99")).toBe(false);
    expect(nodeVersionOk("")).toBe(false);
    expect(nodeVersionOk()).toBe(true);
  });
});

describe("core-identity", () => {
  it("reports the loaded package root, manifest version, agent dir and installed pi peer version", () => {
    const expectedRoot = realpathSync(join(dirname(fileURLToPath(import.meta.url)), "..", ".."));
    expect(realpathSync(PACKAGE_ROOT)).toBe(expectedRoot);
    expect(AGENT_DIR).toBe(join(homedir(), ".pi", "agent"));

    const manifest = JSON.parse(readFileSync(join(expectedRoot, "package.json"), "utf8")) as { version: string };
    const expectedPi = independentPiVersion();
    expect(expectedPi.length).toBeGreaterThan(0);

    expect(piVersion()).toBe(expectedPi);

    const id = coreIdentity();
    const ver = coreVersion();
    expect(id.version).toBe(manifest.version);
    expect(ver.version).toBe(manifest.version);
    expect(ver.pi).toBe(expectedPi);

    if (existsSync(join(expectedRoot, ".git"))) {
      const head = git(expectedRoot, ["rev-parse", "HEAD"]);
      const dirty = git(expectedRoot, ["status", "--porcelain", "-uno"]).length > 0;
      expect(id.git_commit).toBe(head);
      expect(id.git_dirty).toBe(dirty);
      expect(ver.commit).toBe(head);
      expect(ver.changed).toBe(dirty);
    } else {
      expect(id.git_commit).toBeNull();
      expect(id.git_dirty).toBeNull();
      expect(ver.commit).toBeNull();
      expect(ver.changed).toBeNull();
    }
  });

  it("returns null revision fields for a package without git", async () => {
    const pkg = makeTempDir("turri-nogit-");
    copySystemPackage(pkg, "3.1.4");
    const mod = await loadEnvFrom(pkg, "nogit");
    expect(realpathSync(mod.PACKAGE_ROOT)).toBe(realpathSync(pkg));
    expect(mod.coreIdentity()).toEqual({ version: "3.1.4", git_commit: null, git_dirty: null });
    expect(mod.coreVersion()).toEqual({ version: "3.1.4", commit: null, changed: null, pi: null });
    expect(mod.piVersion()).toBeUndefined();
  });

  it("reports HEAD and tracked-only dirty status for a git package", async () => {
    const pkg = makeTempDir("turri-git-");
    copySystemPackage(pkg, "2.5.0");
    const head = initCommittedRepo(pkg);
    const mod = await loadEnvFrom(pkg, "git-clean");

    expect(mod.coreIdentity()).toEqual({ version: "2.5.0", git_commit: head, git_dirty: false });
    expect(mod.coreVersion()).toEqual({ version: "2.5.0", commit: head, changed: false, pi: null });

    writeFileSync(join(pkg, "untracked.txt"), "hello\n", "utf8");
    expect(mod.coreIdentity()).toEqual({ version: "2.5.0", git_commit: head, git_dirty: false });

    writeFileSync(join(pkg, "tracked.txt"), "changed\n", "utf8");
    expect(mod.coreIdentity()).toEqual({ version: "2.5.0", git_commit: head, git_dirty: true });
    expect(mod.coreVersion().changed).toBe(true);
  });

  it("ignores an enclosing git repo for a nested package, directly and via symlink", async () => {
    const outer = makeTempDir("turri-outer-");
    initCommittedRepo(outer);
    const nested = join(outer, "nested-pkg");
    copySystemPackage(nested, "7.4.2");

    const direct = await loadEnvFrom(nested, "nested-direct");
    expect(realpathSync(direct.PACKAGE_ROOT)).toBe(realpathSync(nested));
    expect(direct.coreIdentity()).toEqual({ version: "7.4.2", git_commit: null, git_dirty: null });
    expect(direct.coreVersion()).toEqual({ version: "7.4.2", commit: null, changed: null, pi: null });

    const aliasParent = makeTempDir("turri-alias-");
    const alias = join(aliasParent, "linked-pkg");
    symlinkSync(nested, alias, process.platform === "win32" ? "junction" : "dir");
    const linked = await loadEnvFrom(alias, "nested-linked");
    expect(realpathSync(linked.PACKAGE_ROOT)).toBe(realpathSync(nested));
    expect(linked.coreIdentity()).toEqual({ version: "7.4.2", git_commit: null, git_dirty: null });
    expect(linked.coreVersion()).toEqual({ version: "7.4.2", commit: null, changed: null, pi: null });
  });

  it("resolves peer pi version even when the peer manifest is not exported", async () => {
    const pkg = makeTempDir("turri-peer-");
    copySystemPackage(pkg, "4.0.0");
    const peerDir = join(pkg, "node_modules", "@earendil-works", "pi-coding-agent");
    mkdirSync(join(peerDir, "dist"), { recursive: true });
    writeFileSync(
      join(peerDir, "package.json"),
      JSON.stringify({
        name: "@earendil-works/pi-coding-agent",
        version: "9.8.7",
        type: "module",
        exports: { ".": { import: "./dist/index.js" } },
      }),
      "utf8",
    );
    writeFileSync(join(peerDir, "dist", "index.js"), "export {};\n", "utf8");

    const mod = await loadEnvFrom(pkg, "peer-unexported");
    expect(mod.piVersion()).toBe("9.8.7");
    expect(mod.coreVersion().pi).toBe("9.8.7");
  });
});

describe("runs", () => {
  it("checks command exit status synchronously", () => {
    expect(runs(process.execPath)).toBe(true);
    expect(runs(process.execPath, ["-e", "process.exit(0)"])).toBe(true);
    expect(runs(process.execPath, ["-e", "process.exit(1)"])).toBe(false);
    expect(runs("turri-nonexistent-command-xyz")).toBe(false);
    expect(runs("")).toBe(false);
  });
});
