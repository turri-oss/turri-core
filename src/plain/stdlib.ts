import { basename, dirname, join, resolve } from "node:path";
import { canonicalPath, PACKAGE_ROOT } from "../system/index.ts";
import { ModuleDoesNotExistError, PlainSyntaxError } from "./errors.ts";
import { findIn, isFile, openFrom } from "./files.ts";

// :Plain: func-id: find-files
export const STDLIB_PREFIX = "stdlib/";
// :Plain: func-id: find-files
export const STDLIB_DIR = join(PACKAGE_ROOT, "stdlib");

function normalizeStdlibName(moduleName: string): string {
  return moduleName.replace(/^\.\//, "");
}

// :Plain: func-id: find-files
export function isStdlibModule(moduleName: string): boolean {
  return normalizeStdlibName(moduleName).startsWith(STDLIB_PREFIX);
}

// :Plain: func-id: find-files
export function stdlibModuleFile(moduleName: string): string | null {
  const name = normalizeStdlibName(moduleName);
  if (!name.startsWith(STDLIB_PREFIX)) return null;
  const rel = name.slice(STDLIB_PREFIX.length);
  const candidate = resolve(STDLIB_DIR, `${rel}.plain`);
  return isFile(candidate) ? candidate : null;
}

// :Plain: func-id: find-files
export function readStdlibModule(moduleName: string, templateDirs: string[]): string {
  const name = normalizeStdlibName(moduleName);
  const stdlibFile = stdlibModuleFile(name);
  const local = findIn(templateDirs, `${name}.plain`);
  if (local !== null && (stdlibFile === null || canonicalPath(local) !== canonicalPath(stdlibFile))) {
    throw new PlainSyntaxError(
      `Plain syntax error: '${name}' is a reserved name - modules under ${STDLIB_PREFIX} are turri's standard library - ` +
        `but ${local} is a module of that name. Rename it, or the folder it is in.`,
    );
  }
  if (stdlibFile === null) {
    throw new ModuleDoesNotExistError(`Module does not exist (${name}): the standard library has no ${name}.`);
  }
  const content = openFrom([dirname(stdlibFile)], basename(stdlibFile));
  if (content === null) {
    throw new ModuleDoesNotExistError(`Module does not exist (${name}): the standard library has no ${name}.`);
  }
  return content;
}
