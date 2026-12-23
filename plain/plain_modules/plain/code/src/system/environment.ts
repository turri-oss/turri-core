/**
 * Node runtime compatibility, package/pi identity, and synchronous command checks.
 * Implements system:node-support, system:core-identity, and runs for system:run-command.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** The oldest Node that runs .ts files by itself, which is how turri runs. */
// system:node-support - minimum Node.js version tuple
export const MIN_NODE: readonly [22, 19] = [22, 19];

// system:node-support - compare major and minor version segments against MIN_NODE
export function nodeVersionOk(version: string = process.versions.node): boolean {
  const [maj = "0", min = "0"] = version.replace(/^v/, "").split(".");
  const major = Number.parseInt(maj, 10) || 0;
  const minor = Number.parseInt(min, 10) || 0;
  return major > MIN_NODE[0] || (major === MIN_NODE[0] && minor >= MIN_NODE[1]);
}

// system:core-identity - package root two folders above src/system or dist/system
export const PACKAGE_ROOT: string = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

// system:core-identity - default pi agent directory under user home
export const AGENT_DIR: string = join(homedir(), ".pi", "agent");

// system:core-identity - resolve installed @earendil-works/pi-coding-agent version from this library
export function piVersion(): string | undefined {
  try {
    let dir = dirname(fileURLToPath(import.meta.url));
    while (true) {
      const candidate = join(dir, "node_modules", "@earendil-works", "pi-coding-agent", "package.json");
      if (existsSync(candidate)) {
        const pkg = JSON.parse(readFileSync(candidate, "utf8")) as {
          name?: unknown;
          version?: unknown;
        };
        if (pkg.name === "@earendil-works/pi-coding-agent" && typeof pkg.version === "string" && pkg.version.length > 0) {
          return pkg.version;
        }
      }
      const parent = dirname(dir);
      if (parent === dir) return undefined;
      dir = parent;
    }
  } catch {
    return undefined;
  }
}

// system:core-identity - read package version and git HEAD/dirty state from PACKAGE_ROOT
export function coreIdentity(): {
  version: string | null;
  git_commit: string | null;
  git_dirty: boolean | null;
} {
  let version: string | null = null;
  try {
    const pkg = JSON.parse(readFileSync(join(PACKAGE_ROOT, "package.json"), "utf8")) as {
      version?: unknown;
    };
    if (typeof pkg.version === "string") {
      version = pkg.version;
    }
  } catch {
    version = null;
  }

  if (!existsSync(join(PACKAGE_ROOT, ".git"))) {
    return { version, git_commit: null, git_dirty: null };
  }

  let git_commit: string | null = null;
  try {
    const head = execFileSync("git", ["rev-parse", "HEAD"], {
      cwd: PACKAGE_ROOT,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    git_commit = head.length > 0 ? head : null;
  } catch {
    git_commit = null;
  }

  let git_dirty: boolean | null = null;
  try {
    const status = execFileSync("git", ["status", "--porcelain", "--untracked-files=no"], {
      cwd: PACKAGE_ROOT,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    git_dirty = status.length > 0;
  } catch {
    git_dirty = null;
  }

  return { version, git_commit, git_dirty };
}

/** The core's own version - and its commit, when it runs from a clone - with the pi it runs on. */
// system:core-identity - combine coreIdentity and piVersion
export function coreVersion(): {
  version: string | null;
  commit: string | null;
  changed: boolean | null;
  pi: string | null;
} {
  const identity = coreIdentity();
  return {
    version: identity.version,
    commit: identity.git_commit,
    changed: identity.git_dirty,
    pi: piVersion() ?? null,
  };
}

// system:run-command - synchronous command availability check
export function runs(command: string, args: string[] = ["--version"]): boolean {
  try {
    execFileSync(command, args, {
      timeout: 15_000,
      stdio: "ignore",
    });
    return true;
  } catch {
    return false;
  }
}
