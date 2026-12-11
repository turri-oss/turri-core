import { existsSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { BASE_RECORD_FILE, CODE_MAP_FILE, NOTES_FILE, RECORD_FILE, slashed, TAKE_OUT_FILE } from "./paths.ts";
import { notCodeIn, recordDirOf } from "./place.ts";

export { NOTES_FILE };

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

/** Whether a codebase holds a file of its own - as `listFiles` counts them - stopping at the first. */
export function hasFiles(root: string): boolean {
  const apart = notCodeIn(root);
  const look = (dir: string): boolean => {
    for (const entry of readdirSync(dir)) {
      if (NOT_CODE.has(entry)) continue;
      const full = join(dir, entry);
      if (apart.includes(full)) continue;
      if (!statSync(full).isDirectory() || look(full)) return true;
    }
    return false;
  };
  return existsSync(root) && look(root);
}

export function listFiles(root: string): string[] {
  const found: string[] = [];
  // A `build-into:` folder's ***plain project and conformance tests are in it, and are not its code.
  const apart = notCodeIn(root);
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir)) {
      // The state file is the harness's own bookkeeping, not part of the codebase: it is
      // never shown to an agent as a file it wrote, copied forward to a requiring module,
      // or counted when asking whether anything has been built.
      if (NOT_CODE.has(entry)) continue;
      const full = join(dir, entry);
      if (apart.includes(full)) continue;
      if (statSync(full).isDirectory()) walk(full);
      else found.push(slashed(relative(root, full)));
    }
  };
  if (existsSync(root)) walk(root);
  return found.sort();
}
