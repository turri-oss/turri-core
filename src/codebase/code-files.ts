import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { BASE_RECORD_FILE, CODE_MAP_FILE, HISTORY_DIR, notCodeIn, NOTES_FILE, RECORD_FILE, recordDirOf, slashed, TAKE_OUT_FILE } from "../project/index.ts";

/** A code or tests folder's working notes: in the folder, or where its place keeps them (place.ts). */
export function notesPath(buildDir: string): string {
  return join(recordDirOf(buildDir), NOTES_FILE);
}

/**
 * Never part of the codebase: version control, installed dependencies, tool caches, and the
 * harness's own bookkeeping. Installed dependencies alone can be tens of thousands of files.
 */
export const NOT_CODE = new Set([
  ".git",
  HISTORY_DIR,
  "node_modules",
  ".venv",
  "venv",
  "__pycache__",
  ".pytest_cache",
  ".mypy_cache",
  ".ruff_cache",
  ".turri",
  "target",
  ".cargo",
  // Working notes for the agents: not part of the codebase either (see notes.ts).
  NOTES_FILE,
  RECORD_FILE,
  BASE_RECORD_FILE,
  CODE_MAP_FILE,
  TAKE_OUT_FILE,
]);

/** A live build may remove an entry at any point in discovery. An unreadable entry is not an absent one. */
function ifPresent<T>(read: () => T): T | undefined {
  try {
    return read();
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return undefined;
    throw error;
  }
}

/** A file from listFiles may be gone by the time an inventory reads it. */
export function readCodeFile(root: string, file: string): Buffer | undefined {
  return ifPresent(() => readFileSync(join(root, file)));
}

function* codeFiles(root: string): Generator<string> {
  // A `build-into:` folder's ***plain project and conformance tests are in it, and are not its code.
  const apart = notCodeIn(root);
  function* walk(dir: string): Generator<string> {
    for (const entry of ifPresent(() => readdirSync(dir)) ?? []) {
      if (NOT_CODE.has(entry)) continue;
      const full = join(dir, entry);
      if (apart.includes(full)) continue;
      const stat = ifPresent(() => statSync(full));
      if (stat === undefined) continue;
      if (stat.isDirectory()) yield* walk(full);
      else yield slashed(relative(root, full));
    }
  }
  yield* walk(root);
}

/** Whether a codebase holds a file of its own - as `listFiles` counts them - stopping at the first. */
export function hasFiles(root: string): boolean {
  return !codeFiles(root).next().done;
}

export function listFiles(root: string): string[] {
  return [...codeFiles(root)].sort();
}
