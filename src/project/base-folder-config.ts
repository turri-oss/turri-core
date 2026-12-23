import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, statSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { isFileAt, spawnAsync } from "../system/index.ts";
import { CONFIG_KEYS } from "./config-schema.ts";
import { configForPlainFile } from "./config.ts";
import { NOTES_FILE, projectDirOf } from "./paths.ts";
import { buildsIntoCapturedCodebase } from "./place.ts";

/**
 * Project configuration and discovery for `base-folder:` - kept free of `.plaingit` lineage so `checkModule` and `doctor`
 * inspect a project's base folders on disk without loading codebase build records.
 */

/** Raised before a pulse starts when the base folder its codebase is to start from is not there. */
export class MissingBaseFolderError extends Error {
  readonly moduleName: string;

  constructor(moduleName: string, named: string, path: string) {
    super(
      [
        `Stopped before building ${moduleName}: its codebase is to start from the base folder ${named} (${CONFIG_KEYS.baseFolder}: in config.turri.yaml), ` +
          `and ${existsSync(path) ? "that is not a folder" : "there is no such folder"} - ${path}.`,
        "",
        `Make the folder, or name the right one in ${CONFIG_KEYS.baseFolder}:, by path from the project's folder - or take the key out to start from nothing. Then build again.`,
      ].join("\n"),
    );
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
  const named = configForPlainFile(plainFile).baseFolder;
  if (named === undefined) return undefined;
  const project = projectDirOf(resolve(plainFile));
  if (buildsIntoCapturedCodebase(project)) return undefined;
  return { named, path: resolve(project, named) };
}

/** A base folder named for a module and not there: what `parse` and `doctor` say of it. None when it is there, or none is named. */
export function missingBaseFolder(plainFile: string): string | undefined {
  const base = baseFolderOf(plainFile);
  if (base === undefined || (existsSync(base.path) && statSync(base.path).isDirectory())) return undefined;
  return `its base folder ${base.named} (${CONFIG_KEYS.baseFolder}:) is ${existsSync(base.path) ? "not a folder" : "not there"} - its codebase's first pulse stops until it is`;
}

/** Folders never copied from a base folder that git does not keep: its history, installed dependencies, caches. */
const NOT_COPIED = new Set([".git", "node_modules", ".venv", "venv", "__pycache__", ".pytest_cache", ".mypy_cache", ".ruff_cache", ".turri", "plain_modules"]);

const IN_WORK_TREE = ["rev-parse", "--is-inside-work-tree"];
const LISTED = ["ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", "."];

/**
 * The files of a base folder, by path in it, sorted: in a git work tree what git sees - tracked, and untracked that it
 * does not ignore - so no dependencies or build output; otherwise every file but those of the folders never copied.
 */
export function baseFiles(folder: string): string[] {
  const inGit = spawnSync("git", ["-C", folder, ...IN_WORK_TREE], { encoding: "utf8" });
  if (inGit.status === 0 && inGit.stdout.trim() === "true") {
    const listed = spawnSync("git", ["-C", folder, ...LISTED], { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
    if (listed.status === 0) return gitListed(folder, listed.stdout);
  }
  return walkedFiles(folder);
}

/** `baseFiles`, its git runs not holding the thread up - for doctor, on a host's thread. */
export async function baseFilesAsync(folder: string): Promise<string[]> {
  const inGit = await spawnAsync("git", ["-C", folder, ...IN_WORK_TREE]);
  if (inGit.status === 0 && inGit.stdout.trim() === "true") {
    const listed = await spawnAsync("git", ["-C", folder, ...LISTED]);
    if (listed.status === 0) return gitListed(folder, listed.stdout);
  }
  return walkedFiles(folder);
}

/** A base folder supplies files, never another build's working notes. */
function gitListed(folder: string, listed: string): string[] {
  return [...new Set(listed.split("\0").filter((path) => path !== ""))].filter((path) => path !== NOTES_FILE && isFileAt(join(folder, path))).sort();
}

function walkedFiles(folder: string): string[] {
  const found: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir)) {
      if (NOT_COPIED.has(entry) || (dir === folder && entry === NOTES_FILE)) continue;
      const full = join(dir, entry);
      if (statSync(full).isDirectory()) walk(full);
      else found.push(relative(folder, full).split(sep).join("/"));
    }
  };
  walk(folder);
  return found.sort();
}
