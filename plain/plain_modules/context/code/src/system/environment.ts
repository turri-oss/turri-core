// Runtime compatibility, package identity and synchronous command availability checks.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const PI_PACKAGE = "@earendil-works/pi-coding-agent";
const GIT_TIMEOUT_MS = 5_000;
const RUNS_TIMEOUT_MS = 15_000;

function safeRealpath(target: string): string {
  try {
    return realpathSync(target);
  } catch {
    return target;
  }
}

function readPackageVersion(manifestPath: string, expectedName?: string): string | undefined {
  try {
    const parsed = JSON.parse(readFileSync(manifestPath, "utf8")) as { name?: unknown; version?: unknown };
    if (expectedName !== undefined && parsed.name !== expectedName) return undefined;
    return typeof parsed.version === "string" && parsed.version.length > 0 ? parsed.version : undefined;
  } catch {
    return undefined;
  }
}

function cleanGitEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  delete env.GIT_DIR;
  delete env.GIT_WORK_TREE;
  delete env.GIT_INDEX_FILE;
  return env;
}

function runGit(args: string[]): string | undefined {
  try {
    return execFileSync("git", args, {
      cwd: PACKAGE_ROOT,
      env: cleanGitEnv(),
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: GIT_TIMEOUT_MS,
      windowsHide: true,
    });
  } catch {
    return undefined;
  }
}

/** The oldest Node that runs .ts files by itself, which is how turri runs. */
export const MIN_NODE: readonly [22, 19] = [22, 19];

export function nodeVersionOk(version = process.versions.node): boolean {
  const [major = 0, minor = 0] = version.split(".").map(Number);
  return major > MIN_NODE[0] || (major === MIN_NODE[0] && minor >= MIN_NODE[1]);
}

export const PACKAGE_ROOT: string = safeRealpath(resolve(dirname(fileURLToPath(import.meta.url)), "..", ".."));

export const AGENT_DIR: string = join(homedir(), ".pi", "agent");

export function piVersion(): string | undefined {
  try {
    let dir = dirname(fileURLToPath(import.meta.resolve(PI_PACKAGE)));
    for (;;) {
      const version = readPackageVersion(join(dir, "package.json"), PI_PACKAGE);
      if (version !== undefined) return version;
      const parent = dirname(dir);
      if (parent === dir) return undefined;
      dir = parent;
    }
  } catch {
    return undefined;
  }
}

export function coreIdentity(): { version: string | null; git_commit: string | null; git_dirty: boolean | null } {
  const version = readPackageVersion(join(PACKAGE_ROOT, "package.json")) ?? null;
  if (!existsSync(join(PACKAGE_ROOT, ".git"))) {
    return { version, git_commit: null, git_dirty: null };
  }
  const head = runGit(["rev-parse", "HEAD"])?.trim();
  const status = runGit(["status", "--porcelain", "-uno"]);
  return {
    version,
    git_commit: head && head.length > 0 ? head : null,
    git_dirty: status === undefined ? null : status.trim().length > 0,
  };
}

/** The core's own version - and its commit, when it runs from a clone - with the pi it runs on. */
export function coreVersion(): { version: string | null; commit: string | null; changed: boolean | null; pi: string | null } {
  const id = coreIdentity();
  return {
    version: id.version,
    commit: id.git_commit,
    changed: id.git_dirty,
    pi: piVersion() ?? null,
  };
}

export function runs(command: string, args: string[] = ["--version"]): boolean {
  try {
    const result = spawnSync(command, args, {
      stdio: "ignore",
      timeout: RUNS_TIMEOUT_MS,
      windowsHide: true,
    });
    return result.status === 0;
  } catch {
    return false;
  }
}
