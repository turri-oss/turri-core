import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { isFileAt } from "../system/index.ts";
import { BASE_RECORD_FILE, baseFiles, baseFolderOf, CONFIG_KEYS, MissingBaseFolderError, projectDirOf, recordDirOf } from "../project/index.ts";
import { recordHistory } from "./lineage.ts";
import { asCommitted } from "./records.ts";

/**
 * A base folder (`base-folder:` in config.turri.yaml, a module's own in its file): seeding an empty codebase from it,
 * recording `.turri-base.json`, carrying it up a chain, and checking base-folder drift.
 */

export interface BaseRecord {
  /** The folder as `base-folder:` named it. */
  folder: string;
  /** The content of what was copied: its files' paths and bytes. */
  hash: string;
  /** The files copied, by path in the codebase. */
  files: string[];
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
  if (!existsSync(base.path) || !statSync(base.path).isDirectory()) throw new MissingBaseFolderError(moduleName, base.named, base.path);
  const files = baseFiles(base.path);
  mkdirSync(buildDir, { recursive: true });
  for (const file of files) {
    const target = join(buildDir, file);
    mkdirSync(dirname(target), { recursive: true });
    copyFileSync(join(base.path, file), target);
  }
  const record: BaseRecord = { folder: base.named, hash: hashBase(base.path, files), files };
  writeFileSync(join(recordDirOf(buildDir), BASE_RECORD_FILE), `${JSON.stringify(record, null, 2)}\n`);
  recordHistory(buildDir, `start from the base folder ${base.named}`, `${files.length} file${files.length === 1 ? "" : "s"} copied in`);
  return record;
}

/**
 * How a codebase's base folder stands against what it started from: undefined when they agree, or it started from none
 * and the config names none; otherwise a line saying what moved - the folder named now another, its files changed, or
 * it gone - and that regenerating from scratch starts again from it.
 */
export function baseFolderDrift(buildDir: string, plainFile: string): string | undefined {
  const record = readBaseRecord(buildDir);
  const base = baseFolderOf(plainFile);
  const again = "regenerate it from scratch to start again from it";
  if (record === undefined) {
    if (base === undefined) return undefined;
    if (existsSync(buildDir) && readdirSync(buildDir).length > 0) return `its base folder is ${base.named}, but its codebase did not start from one - ${again}`;
    return existsSync(base.path) && statSync(base.path).isDirectory()
      ? undefined
      : `its base folder ${base.named} is not there - its first pulse stops until it is`;
  }
  if (base === undefined)
    return `its codebase started from the base folder ${record.folder}, which ${CONFIG_KEYS.baseFolder}: no longer names - it is built on what was copied`;
  if (base.named !== record.folder) return `its base folder is now ${base.named}, but its codebase started from ${record.folder} - ${again}`;
  if (!existsSync(base.path) || !statSync(base.path).isDirectory())
    return `its base folder ${base.named} is gone - its codebase is built on what was copied from it`;
  return hashBase(base.path) !== record.hash ? `its base folder ${base.named} changed since its codebase started from it - ${again}` : undefined;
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
