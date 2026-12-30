import { createHash } from "node:crypto";
import { constants, copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { isFileAt, isFolder, writeAtomically } from "../system/index.ts";
import { BASE_RECORD_FILE, baseFiles, baseFolderOf, CONFIG_KEYS, MissingBaseFolderError, projectDirOf, recordDirOf } from "../project/index.ts";
import { recordHistory } from "./lineage.ts";
import { asCommitted, digestOf } from "./records.ts";
import { NOT_CODE } from "./code-files.ts";

/**
 * A base folder (`base-folder:` in config.turri.yaml, a module's own in its file): seeding an empty codebase from it,
 * recording `.turri-base.json`, carrying it up a chain, and checking base-folder drift.
 */

export interface BaseRecord {
  /** The folder as `base-folder:` named it. */
  folder: string;
  /** The paths and bytes copied at the start. */
  hash: string;
  /** The files copied, by path in the codebase. */
  files: string[];
  /** Later additions, hashed separately so bringing one in cannot hide edits to the original files. */
  additions?: Record<string, string>;
}

/** What a base folder holds now, as one hash: each file's path and bytes, as git keeps them (`asCommitted`). */
export function hashBase(folder: string, files: string[] = baseFiles(folder)): string {
  const hash = createHash("sha256");
  for (const file of files) {
    hash.update(file).update("\0");
    hash.update(asCommitted(readFileSync(join(folder, file)))).update("\0");
  }
  return hash.digest("hex");
}

/** What a codebase started from, when it started from a base folder. */
export function readBaseRecord(buildDir: string): BaseRecord | undefined {
  try {
    const parsed = JSON.parse(readFileSync(join(recordDirOf(buildDir), BASE_RECORD_FILE), "utf8")) as BaseRecord;
    return typeof parsed.folder === "string" && typeof parsed.hash === "string" && Array.isArray(parsed.files) ? parsed : undefined;
  } catch {
    return undefined;
  }
}

/** Carry what a codebase started from up to one built on it, with its code (requires.ts copyBaseCode). */
export function carryBaseRecord(from: string, to: string): void {
  if (existsSync(join(recordDirOf(from), BASE_RECORD_FILE)) && !existsSync(join(recordDirOf(to), BASE_RECORD_FILE))) {
    copyFileSync(join(recordDirOf(from), BASE_RECORD_FILE), join(recordDirOf(to), BASE_RECORD_FILE));
  }
}

/**
 * Start an empty codebase that requires no other module from its base folder, when the config names one: the folder's
 * files copied in, what was copied recorded, and committed. Nothing when the config names none. A base folder that is not
 * there stops the pulse before it starts.
 */
export function seedFromBaseFolder(buildDir: string, plainFile: string, moduleName: string): BaseRecord | undefined {
  const base = baseFolderOf(plainFile);
  if (base === undefined) return undefined;
  if (!isFolder(base.path)) throw new MissingBaseFolderError(moduleName, base.named, base.path);
  const files = baseFiles(base.path);
  mkdirSync(buildDir, { recursive: true });
  for (const file of files) {
    const target = join(buildDir, file);
    mkdirSync(dirname(target), { recursive: true });
    copyFileSync(join(base.path, file), target);
  }
  const record: BaseRecord = { folder: base.named, hash: hashBase(base.path, files), files };
  writeBaseRecord(buildDir, record);
  recordHistory(buildDir, `start from the base folder ${base.named}`, `${files.length} file${files.length === 1 ? "" : "s"} copied in`);
  return record;
}

function writeBaseRecord(buildDir: string, record: BaseRecord): void {
  writeAtomically(join(recordDirOf(buildDir), BASE_RECORD_FILE), `${JSON.stringify(record, null, 2)}\n`);
}

/** A path the codebase has not taken. Never follow a link left by an earlier pulse into another folder. */
function freeTarget(buildDir: string, file: string): boolean {
  const parts = relative(buildDir, join(buildDir, file)).split(sep);
  if (parts.some((part) => NOT_CODE.has(part))) return false;
  let path = buildDir;
  for (const part of parts) {
    path = join(path, part);
    const entry = lstatSync(path, { throwIfNoEntry: false });
    if (entry === undefined) return true;
    if (!entry.isDirectory()) return false;
  }
  return false;
}

function newFiles(buildDir: string, files: string[], record: BaseRecord): string[] {
  const known = new Set(record.files);
  return files.filter((file) => !known.has(file) && freeTarget(buildDir, file));
}

/**
 * Bring only new paths into this pulse's work, before the agent sees it. A previously copied file may have
 * been changed or removed deliberately, even when this codebase inherited it from a module below.
 */
export function refreshBaseFolder(buildDir: string, plainFile: string): void {
  const record = readBaseRecord(buildDir);
  if (!record) return;
  const base = baseFolderOf(plainFile);
  if (base?.named !== record.folder || !isFolder(base.path)) return;
  const added = newFiles(buildDir, baseFiles(base.path), record);
  if (added.length === 0) return;
  const additions = new Map(Object.entries(record.additions ?? {}));
  for (const file of added) {
    const target = join(buildDir, file);
    mkdirSync(dirname(target), { recursive: true });
    copyFileSync(join(base.path, file), target, constants.COPYFILE_EXCL);
    additions.set(file, digestOf(readFileSync(target)));
  }
  writeBaseRecord(buildDir, { ...record, files: [...record.files, ...added].sort(), additions: Object.fromEntries(additions) });
}

function matchesBase(folder: string, files: string[], record: BaseRecord): boolean {
  if (files.length !== record.files.length || files.some((file, i) => file !== record.files[i])) return false;
  const additions = new Map(Object.entries(record.additions ?? {}));
  const original = files.filter((file) => !additions.has(file));
  if (hashBase(folder, original) !== record.hash) return false;
  return files.every((file) => !additions.has(file) || additions.get(file) === digestOf(readFileSync(join(folder, file))));
}

/** What will come in with the next code pulse, and what would require starting over. */
function fileDrift(buildDir: string, folder: string, record: BaseRecord): string | undefined {
  const files = baseFiles(folder);
  const pending = new Set(newFiles(buildDir, files, record));
  const changed = !matchesBase(
    folder,
    files.filter((file) => !pending.has(file)),
    record,
  );
  const changes: string[] = [];
  if (pending.size) changes.push(`${pending.size} new file${pending.size === 1 ? "" : "s"} will be copied in at the next code pulse`);
  if (changed) changes.push("regenerate from scratch to take changed, removed or clashing files into account");
  return changes.length ? `its base folder ${record.folder} changed since its codebase started from it - ${changes.join("; ")}` : undefined;
}

/** A module built on another uses only the base folder it inherited with the code. */
export function baseFolderDrift(buildDir: string, plainFile: string, inherited = false): string | undefined {
  const record = readBaseRecord(buildDir);
  if (inherited && !record) return undefined;
  const base = baseFolderOf(plainFile);
  const again = "regenerate it from scratch to start again from it";
  if (record === undefined) {
    if (base === undefined) return undefined;
    if (existsSync(buildDir) && readdirSync(buildDir).length > 0) return `its base folder is ${base.named}, but its codebase did not start from one - ${again}`;
    return isFolder(base.path) ? undefined : `its base folder ${base.named} is not there - its first pulse stops until it is`;
  }
  if (base === undefined)
    return `its codebase started from the base folder ${record.folder}, which ${CONFIG_KEYS.baseFolder}: no longer names - it is built on what was copied`;
  if (base.named !== record.folder) return `its base folder is now ${base.named}, but its codebase started from ${record.folder} - ${again}`;
  if (!isFolder(base.path)) return `its base folder ${base.named} is gone - its codebase is built on what was copied from it`;
  return fileDrift(buildDir, base.path, record);
}

/**
 * What a codebase started from, as its coding agents are told: the base folder as named, and the files that came from
 * it that are in the codebase still - a module built on another is told those of its own. None when it started from
 * no base folder.
 */
export function baseOfCodebase(buildDir: string): { folder: string; files: string[] } | undefined {
  const record = readBaseRecord(buildDir);
  if (record === undefined) return undefined;
  return { folder: record.folder, files: record.files.filter((file) => isFileAt(join(buildDir, file))) };
}

/**
 * Where a file the ***plain links is in the codebase, when it is one the base folder held and the codebase has still:
 * its path there - the agent uses it from there, and never copies it. The base folder is the one the codebase started
 * from, by its record, from the project's folder.
 */
export function inCodebaseOf(file: string, buildDir: string, plainFile: string): string | undefined {
  const base = baseOfCodebase(buildDir);
  if (base === undefined) return undefined;
  const at = relative(resolve(projectDirOf(resolve(plainFile)), base.folder), resolve(file))
    .split(sep)
    .join("/");
  return !at.startsWith("../") && at !== ".." && base.files.includes(at) ? at : undefined;
}
