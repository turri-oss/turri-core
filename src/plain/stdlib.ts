/**
 * Standard library module resolution and reading.
 * Implements `plain:find-files`.
 */

import fs from "node:fs";
import path from "node:path";
import { PACKAGE_ROOT } from "../system/index.ts";
import { ModuleDoesNotExistError, PlainSyntaxError } from "./errors.ts";
import { PLAIN_SOURCE_FILE_EXTENSION } from "./frontmatter.ts";

// plain:find-files: prefix and directory for standard library modules
export const STDLIB_PREFIX = "stdlib/";
export const STDLIB_DIR = path.join(PACKAGE_ROOT, "stdlib");

function stripLeadingDotSlash(moduleName: string): string {
  return moduleName.startsWith("./") ? moduleName.slice(2) : moduleName;
}

// plain:find-files: test whether a module name refers to the standard library
export function isStdlibModule(moduleName: string): boolean {
  const normalized = stripLeadingDotSlash(moduleName.replace(/\\/g, "/"));
  return normalized.startsWith(STDLIB_PREFIX);
}

// plain:find-files: resolve a standard library module name to its file path in STDLIB_DIR
export function stdlibModuleFile(moduleName: string): string | null {
  const normalized = stripLeadingDotSlash(moduleName.replace(/\\/g, "/"));
  if (!normalized.startsWith(STDLIB_PREFIX)) {
    return null;
  }
  const rel = normalized.slice(STDLIB_PREFIX.length);
  if (!rel) {
    return null;
  }
  const withExt = rel.endsWith(PLAIN_SOURCE_FILE_EXTENSION) ? rel : `${rel}${PLAIN_SOURCE_FILE_EXTENSION}`;
  return path.join(STDLIB_DIR, withExt);
}

function isDifferentShadowFile(candidate: string, realStdlib: string): boolean {
  if (!fs.existsSync(candidate)) return false;
  try {
    if (!fs.statSync(candidate).isFile()) return false;
    return fs.realpathSync(candidate) !== realStdlib;
  } catch {
    return false;
  }
}

// plain:find-files: read a standard library module, failing if shadowed by a different local file
export function readStdlibModule(moduleName: string, templateDirs: string[]): string {
  const stdlibPath = stdlibModuleFile(moduleName);
  const normalized = stripLeadingDotSlash(moduleName.replace(/\\/g, "/"));
  const relWithExt = normalized.endsWith(PLAIN_SOURCE_FILE_EXTENSION) ? normalized : `${normalized}${PLAIN_SOURCE_FILE_EXTENSION}`;

  let realStdlib = "";
  if (stdlibPath) {
    try {
      realStdlib = fs.realpathSync(stdlibPath);
    } catch {
      realStdlib = path.resolve(stdlibPath);
    }
  }

  for (const dir of templateDirs) {
    const candidate = path.resolve(dir, relWithExt);
    if (isDifferentShadowFile(candidate, realStdlib)) {
      throw new PlainSyntaxError(
        `Plain syntax error: '${normalized}' is a reserved name - modules under ${STDLIB_PREFIX} are turri's standard library - but ${candidate} is a module of that name. Rename it, or the folder it is in.`,
      );
    }
  }

  if (!stdlibPath || !fs.existsSync(stdlibPath) || !fs.statSync(stdlibPath).isFile()) {
    throw new ModuleDoesNotExistError(`Standard library module '${moduleName}' does not exist.`);
  }

  return fs.readFileSync(stdlibPath, "utf-8");
}
