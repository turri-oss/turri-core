// Seed folder resolution, missing-seed diagnostics and git/fallback file listing.
// func-id: [resolve-seed-folder, list-seed-files]
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { spawnAsync } from "../system/index.ts";
import { CONFIG_KEYS } from "./config-schema.ts";
import { configForPlainFile } from "./config.ts";
import { NOTES_FILE, projectDirOf } from "./paths.ts";
import { buildsIntoCapturedCodebase } from "./place.ts";

const SKIP_DIRS: ReadonlySet<string> = new Set([
  ".git",
  "node_modules",
  ".venv",
  "venv",
  "__pycache__",
  ".pytest_cache",
  ".mypy_cache",
  ".ruff_cache",
  ".turri",
  "plain_modules",
]);

const GIT_MAX_BUFFER = 256 * 1024 * 1024;

/** Raised before a pulse starts when the base folder its codebase is to start from is not there. */
export class MissingBaseFolderError extends Error {
  readonly moduleName: string;

  constructor(moduleName: string, named: string, path: string) {
    const key = CONFIG_KEYS.baseFolder;
    const reason = existsSync(path) ? "that is not a folder" : "there is no such folder";
    const message = [
      `Stopped before building ${moduleName}: its codebase is to start from the base folder ${named} (${key}: in config.turri.yaml), and ${path} - ${reason}.`,
      `Make the folder, or name the right one in ${key}:, by path from the project's folder - or take the key out to start from nothing. Then build again.`,
    ].join("\n");
    super(message);
    this.name = "MissingBaseFolderError";
    this.moduleName = moduleName;
  }
}

/**
 * The base folder a module's codebase starts from - its own file's over the project's - as named and as a path; none when
 * the config names none, or when the project builds into the codebase it is captured from (`buildsIntoCapturedCodebase`):
 * the code is regenerated there, on the files the base folder holds copies of, so it is ignored.
 */
export function baseFolderOf(plainFile: string): { named: string; path: string } | undefined {
  const project = projectDirOf(plainFile);
  if (buildsIntoCapturedCodebase(project)) return undefined;
  const named = configForPlainFile(plainFile).baseFolder;
  if (!named) return undefined;
  return { named, path: resolve(project, named) };
}

/** A base folder named for a module and not there: what `parse` and `doctor` say of it. None when it is there, or none is named. */
export function missingBaseFolder(plainFile: string): string | undefined {
  const seed = baseFolderOf(plainFile);
  if (!seed) return undefined;
  const key = CONFIG_KEYS.baseFolder;
  if (!existsSync(seed.path)) {
    return `its base folder ${seed.named} (${key}:) is not there - its codebase's first pulse stops until it is`;
  }
  try {
    if (!statSync(seed.path).isDirectory()) {
      return `its base folder ${seed.named} (${key}:) is not a folder - its codebase's first pulse stops until it is`;
    }
  } catch {
    return `its base folder ${seed.named} (${key}:) is not there - its codebase's first pulse stops until it is`;
  }
  return undefined;
}

function parseGitListing(folder: string, output: string): string[] {
  const seen = new Set<string>();
  for (const name of output.split("\u0000")) {
    if (!name || name === NOTES_FILE || seen.has(name)) continue;
    try {
      if (statSync(join(folder, name)).isFile()) seen.add(name);
    } catch {
      // Skip non-existent or unreadable entries.
    }
  }
  return [...seen].sort();
}

function walkSeedFallback(folder: string): string[] {
  const found: string[] = [];
  const visit = (dir: string, prefix: string): void => {
    let entries: string[];
    try {
      entries = readdirSync(dir);
    } catch {
      return;
    }
    for (const name of entries) {
      if (SKIP_DIRS.has(name)) continue;
      if (prefix === "" && name === NOTES_FILE) continue;
      const full = join(dir, name);
      const rel = prefix ? `${prefix}/${name}` : name;
      let stat: ReturnType<typeof statSync>;
      try {
        stat = statSync(full);
      } catch {
        continue;
      }
      if (stat.isDirectory()) {
        visit(full, rel);
      } else {
        found.push(rel);
      }
    }
  };
  visit(folder, "");
  return found.sort();
}

/**
 * The files of a base folder, by path in it, sorted: in a git work tree what git sees - tracked, and untracked that it
 * does not ignore - so no dependencies or build output; otherwise every file but those of the folders never copied.
 */
export function baseFiles(folder: string): string[] {
  try {
    const inside = execFileSync("git", ["-C", folder, "rev-parse", "--is-inside-work-tree"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    if (inside === "true") {
      const listing = execFileSync("git", ["-C", folder, "ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", "."], {
        encoding: "utf8",
        maxBuffer: GIT_MAX_BUFFER,
        stdio: ["ignore", "pipe", "ignore"],
      });
      return parseGitListing(folder, listing);
    }
  } catch {
    // Fall back to filesystem walk.
  }
  return walkSeedFallback(folder);
}

/** `baseFiles`, its git runs not holding the thread up - for doctor, on a host's thread. */
export async function baseFilesAsync(folder: string): Promise<string[]> {
  const probe = await spawnAsync("git", ["-C", folder, "rev-parse", "--is-inside-work-tree"]);
  if (probe.status === 0 && probe.stdout.trim() === "true") {
    const listing = await spawnAsync("git", ["-C", folder, "ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", "."]);
    if (listing.status === 0) return parseGitListing(folder, listing.stdout);
  }
  return walkSeedFallback(folder);
}
