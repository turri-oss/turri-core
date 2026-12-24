import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** The oldest Node that runs .ts files by itself, which is how turri runs. */
export const MIN_NODE: readonly [22, 19] = [22, 19] as const;

export function nodeVersionOk(version: string = process.versions.node): boolean {
  const parts = version.split(".");
  const major = Number(parts[0] ?? 0);
  const minor = Number(parts[1] ?? 0);
  return major > MIN_NODE[0] || (major === MIN_NODE[0] && minor >= MIN_NODE[1]);
}

export const PACKAGE_ROOT: string = resolve(import.meta.dirname, "..", "..");

export const AGENT_DIR: string = join(homedir(), ".pi", "agent");

const PI_PACKAGE = "@earendil-works/pi-coding-agent";

function readPackageField(file: string): { name?: unknown; version?: unknown } | undefined {
  try {
    const parsed: unknown = JSON.parse(readFileSync(file, "utf8"));
    if (parsed && typeof parsed === "object") {
      return parsed;
    }
    return undefined;
  } catch {
    return undefined;
  }
}

export function piVersion(): string | undefined {
  let resolvedPath: string;
  try {
    resolvedPath = fileURLToPath(import.meta.resolve(PI_PACKAGE));
  } catch {
    return undefined;
  }
  let dir = dirname(resolvedPath);
  while (true) {
    const pkg = readPackageField(join(dir, "package.json"));
    if (pkg && pkg.name === PI_PACKAGE) {
      return typeof pkg.version === "string" && pkg.version.length > 0 ? pkg.version : undefined;
    }
    const parent = dirname(dir);
    if (parent === dir) return undefined;
    dir = parent;
  }
}

function readGitCommit(root: string): string | null {
  const result = spawnSync("git", ["rev-parse", "HEAD"], {
    cwd: root,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
    windowsHide: true,
  });
  if (result.error || result.status !== 0) return null;
  const commit = result.stdout.trim();
  return commit.length > 0 ? commit : null;
}

function readGitDirty(root: string): boolean | null {
  const result = spawnSync("git", ["status", "--porcelain", "--untracked-files=no"], {
    cwd: root,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
    windowsHide: true,
  });
  if (result.error || result.status !== 0) return null;
  return result.stdout.trim().length > 0;
}

export function coreIdentity(): { version: string | null; git_commit: string | null; git_dirty: boolean | null } {
  const pkg = readPackageField(join(PACKAGE_ROOT, "package.json"));
  const version = typeof pkg?.version === "string" ? pkg.version : null;
  if (!existsSync(join(PACKAGE_ROOT, ".git"))) {
    return { version, git_commit: null, git_dirty: null };
  }
  return {
    version,
    git_commit: readGitCommit(PACKAGE_ROOT),
    git_dirty: readGitDirty(PACKAGE_ROOT),
  };
}

/** The core's own version - and its commit, when it runs from a clone - with the pi it runs on. */
export function coreVersion(): { version: string | null; commit: string | null; changed: boolean | null; pi: string | null } {
  const { version, git_commit, git_dirty } = coreIdentity();
  return {
    version,
    commit: git_commit,
    changed: git_dirty,
    pi: piVersion() ?? null,
  };
}

export function runs(command: string, args: string[] = ["--version"]): boolean {
  const result = spawnSync(command, args, {
    stdio: "ignore",
    timeout: 15_000,
    windowsHide: true,
  });
  return !result.error && result.status === 0;
}
