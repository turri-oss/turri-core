// Standard library module resolution and shadow detection.
import { realpathSync } from "node:fs";
import { join, resolve } from "node:path";
import { PACKAGE_ROOT } from "../system/index.ts";
import { ModuleDoesNotExistError, PlainSyntaxError } from "./errors.ts";
import { findIn, isFile, openFrom } from "./files.ts";

export const STDLIB_PREFIX = "stdlib/";
export const STDLIB_DIR = join(PACKAGE_ROOT, "stdlib");

function normalizeStdlibName(moduleName: string): string {
  return moduleName.replace(/^\.\//, "");
}

export function isStdlibModule(moduleName: string): boolean {
  return normalizeStdlibName(moduleName).startsWith(STDLIB_PREFIX);
}

export function stdlibModuleFile(moduleName: string): string | null {
  const normalized = normalizeStdlibName(moduleName);
  if (!normalized.startsWith(STDLIB_PREFIX)) return null;
  const rel = `${normalized.slice(STDLIB_PREFIX.length)}.plain`;
  const candidate = resolve(STDLIB_DIR, rel);
  return isFile(candidate) ? candidate : null;
}

function sameRealPath(a: string, b: string): boolean {
  try {
    return realpathSync(a) === realpathSync(b);
  } catch {
    return resolve(a) === resolve(b);
  }
}

export function readStdlibModule(moduleName: string, templateDirs: string[]): string {
  const name = normalizeStdlibName(moduleName);
  const filename = `${name}.plain`;
  const stdlibFile = stdlibModuleFile(name);

  for (const dir of templateDirs) {
    const local = findIn([dir], filename);
    if (local && (!stdlibFile || !sameRealPath(local, stdlibFile))) {
      throw new PlainSyntaxError(
        `Plain syntax error: '${name}' is a reserved name - modules under ${STDLIB_PREFIX} are turri's standard library - but ${local} is a module of that name. Rename it, or the folder it is in.`,
      );
    }
  }

  if (!stdlibFile) {
    throw new ModuleDoesNotExistError(`Module does not exist (${name}): the standard library has no ${name}.`);
  }

  const content = openFrom([], stdlibFile);
  if (content === null) {
    throw new ModuleDoesNotExistError(`Module does not exist (${name}): the standard library has no ${name}.`);
  }
  return content;
}
