import { spawnSync } from "node:child_process";
import { closeSync, copyFileSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, statSync } from "node:fs";
import { dirname, join, posix, relative, resolve } from "node:path";
import { isWithin, slashed } from "../project/index.ts";

/**
 * A codebase as capture sees it, with no model: its files - what git sees in a repo, every file but dependencies, caches
 * and turri's own elsewhere - with their lines, and its folders with theirs. The capture agent sizes its work from it -
 * how many sub-agents, over which folders - so it is told the counts rather than asked to estimate them.
 */

/** Folders never part of a codebase as captured: dependencies, caches, histories, build output, turri's own. */
const SKIPPED_DIRS = new Set([
  ".git",
  ".hg",
  ".svn",
  "node_modules",
  ".venv",
  "venv",
  "__pycache__",
  ".mypy_cache",
  ".pytest_cache",
  ".ruff_cache",
  ".tox",
  ".nox",
  ".next",
  ".nuxt",
  ".svelte-kit",
  ".turri",
  ".plaingit",
  "plain_modules",
  ".gradle",
  ".idea",
  ".vscode",
  "target",
  "coverage",
]);

/** Lock files: copied with the code a sub-agent runs, so it installs what the original pins - never counted as its lines. */
const LOCK_FILES = new Set([
  "package-lock.json",
  "yarn.lock",
  "pnpm-lock.yaml",
  "bun.lockb",
  "poetry.lock",
  "uv.lock",
  "Pipfile.lock",
  "go.sum",
  "Cargo.lock",
  "composer.lock",
  "Gemfile.lock",
]);

export interface InventoryFile {
  /** Its path in the codebase, with `/` on every OS. */
  path: string;
  /** Its lines - none for a binary file. */
  lines: number;
  binary: boolean;
}

export interface InventoryFolder {
  path: string;
  files: number;
  lines: number;
}

export interface Inventory {
  root: string;
  files: InventoryFile[];
  /** Every folder that holds a file, with the files and lines under it. */
  folders: InventoryFolder[];
  lines: number;
}

/**
 * The files of a codebase: what git sees - tracked, and untracked but not ignored - in a repo; every file elsewhere. Never
 * those in the skipped folders, nor in `exclude`, nor in a turri project inside it - an earlier capture's, whose ***plain
 * is not the code.
 */
export function listFiles(root: string, exclude: string[] = []): string[] {
  const base = resolve(root);
  const excluded = exclude.map((path) => resolve(path));
  const kept = (path: string) => {
    const parts = path.split("/");
    if (parts.slice(0, -1).some((part) => SKIPPED_DIRS.has(part)) || parts.at(-1) === ".DS_Store") return false;
    return !excluded.some((dir) => isWithin(join(base, ...parts), dir));
  };
  const fromGit = spawnSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], {
    cwd: base,
    encoding: "utf8",
    maxBuffer: 256 * 1024 * 1024,
  });
  let paths: string[];
  if (fromGit.status === 0) {
    paths = [...new Set(fromGit.stdout.split("\0").filter((path) => path !== ""))].filter((path) => {
      try {
        return statSync(join(base, ...path.split("/"))).isFile();
      } catch {
        // Deleted, and not yet committed as deleted.
        return false;
      }
    });
  } else {
    paths = [];
    const walk = (dir: string) => {
      let entries;
      try {
        entries = readdirSync(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const entry of entries) {
        const path = join(dir, entry.name);
        if (entry.isDirectory()) {
          if (!SKIPPED_DIRS.has(entry.name) && !excluded.some((skip) => isWithin(path, skip))) walk(path);
        } else if (entry.isFile()) paths.push(slashed(relative(base, path)));
      }
    };
    walk(base);
  }
  return withoutTurriProjects(paths.filter(kept)).sort();
}

/** turri's own config files: a folder holding one is a turri project of its own. */
function isTurriConfig(path: string): boolean {
  return /^config\.turri(\.[^/]+)?\.yaml$/.test(posix.basename(path));
}

/** The paths outside the turri projects among them - a folder below the root with a config.turri*.yaml - and no turri config. */
function withoutTurriProjects(paths: string[]): string[] {
  const projects = paths.filter((path) => isTurriConfig(path) && path.includes("/")).map((path) => posix.dirname(path));
  return paths.filter((path) => !isTurriConfig(path) && !projects.some((project) => path.startsWith(`${project}/`)));
}

/** Whether a file's start holds a NUL byte - binary, however it is named. */
function looksBinary(path: string): boolean {
  let fd: number | undefined;
  try {
    fd = openSync(path, "r");
    const buffer = Buffer.alloc(8000);
    const read = readSync(fd, buffer, 0, buffer.length, 0);
    return buffer.subarray(0, read).includes(0);
  } catch {
    return true;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

function countLines(text: string): number {
  if (text === "") return 0;
  let lines = 1;
  for (let at = text.indexOf("\n"); at !== -1; at = text.indexOf("\n", at + 1)) lines += 1;
  return text.endsWith("\n") ? lines - 1 : lines;
}

/** The inventory of the codebase at `root`, leaving out what `exclude` names - the capture's own folder above all. */
export function inventory(root: string, exclude: string[] = []): Inventory {
  const base = resolve(root);
  const files = listFiles(base, exclude).map((path): InventoryFile => {
    const disk = join(base, ...path.split("/"));
    if (LOCK_FILES.has(posix.basename(path))) return { path, lines: 0, binary: false };
    if (looksBinary(disk)) return { path, lines: 0, binary: true };
    try {
      return { path, lines: countLines(readFileSync(disk, "utf8")), binary: false };
    } catch {
      return { path, lines: 0, binary: true };
    }
  });
  const folders = new Map<string, InventoryFolder>();
  for (const file of files) {
    for (let dir = posix.dirname(file.path); dir !== "."; dir = posix.dirname(dir)) {
      const folder = folders.get(dir) ?? { path: dir, files: 0, lines: 0 };
      folder.files += 1;
      folder.lines += file.lines;
      folders.set(dir, folder);
    }
  }
  return {
    root: base,
    files,
    folders: [...folders.values()].sort((a, b) => a.path.localeCompare(b.path)),
    lines: files.reduce((sum, file) => sum + file.lines, 0),
  };
}

/** How many folder rows the brief shows: past it, the deepest are folded into their parents. */
const SHOWN_FOLDERS = 120;

/**
 * The inventory as the capture agent reads it: the totals, then the folders as deep as fits in the rows the brief has -
 * each with its files and lines - and the files at the root. `full` lists every file with its lines instead of folding:
 * the inventory kept on disk.
 */
export function inventoryText(inv: Inventory, full = false): string {
  const binary = inv.files.filter((file) => file.binary).length;
  const lines = [`${inv.root}: ${inv.files.length} files, ${inv.lines} lines of text${binary > 0 ? ` (and ${binary} binary files)` : ""}.`, ""];
  let depth = 1;
  if (!full) {
    const maxDepth = Math.max(0, ...inv.folders.map((folder) => folder.path.split("/").length));
    while (depth < maxDepth && inv.folders.filter((folder) => folder.path.split("/").length <= depth + 1).length <= SHOWN_FOLDERS) depth += 1;
  }
  const shown = full ? inv.folders : inv.folders.filter((folder) => folder.path.split("/").length <= depth);
  lines.push("| folder | files | lines |", "| --- | --- | --- |");
  for (const folder of shown) lines.push(`| ${folder.path}/ | ${folder.files} | ${folder.lines} |`);
  const atRoot = inv.files.filter((file) => !file.path.includes("/"));
  if (atRoot.length > 0) {
    lines.push("", `At the root: ${atRoot.map((file) => `${file.path} (${file.binary ? "binary" : `${file.lines} lines`})`).join(", ")}.`);
  }
  if (full) {
    lines.push("", "| file | lines |", "| --- | --- |");
    for (const file of inv.files) lines.push(`| ${file.path} | ${file.binary ? "binary" : file.lines} |`);
  } else if (shown.length < inv.folders.length) {
    lines.push("", `Folders deeper than ${depth} level${depth === 1 ? "" : "s"} are counted in their parents.`);
  }
  return lines.join("\n");
}

/**
 * A copy of the codebase for a sub-agent that runs it: the files the inventory lists, the lock files among them, so it
 * installs what the original pins - and none of its installed dependencies, nor turri's own config files, which would make
 * the copy a turri project of its own.
 */
export function copyCodebase(root: string, target: string, exclude: string[] = []): number {
  const base = resolve(root);
  const paths = listFiles(base, exclude);
  for (const path of paths) {
    const to = join(target, ...path.split("/"));
    mkdirSync(dirname(to), { recursive: true });
    try {
      copyFileSync(join(base, ...path.split("/")), to);
    } catch {
      /* gone since it was listed: nothing to copy */
    }
  }
  return paths.length;
}
