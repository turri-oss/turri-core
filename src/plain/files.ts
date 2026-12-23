/**
 * File discovery, read tracking, base64 blob detection, and Liquid template loading.
 * Implements `plain:find-files`, `plain:reuse-parses`, and `plain:expand-source`.
 */

import fs from "node:fs";
import path from "node:path";
import { isFileAt, isFolder } from "../system/index.ts";
import { PlainSyntaxError } from "./errors.ts";
import { createEnvironment } from "./liquid.ts";

const FOUND: unique symbol = Symbol("FOUND");
const MISSING: unique symbol = Symbol("MISSING");
export type Reads = Map<string, string | typeof FOUND | typeof MISSING>;

let activeReads: Reads | undefined;

function recordRead(filePath: string, value: string | typeof FOUND | typeof MISSING): void {
  if (activeReads) {
    const existing = activeReads.get(filePath);
    if (existing === undefined || (existing === FOUND && typeof value === "string")) {
      activeReads.set(filePath, value);
    }
  }
}

// plain:reuse-parses: run a synchronous function while recording all file reads and presence checks
export function noteReads<T>(run: () => T): { value: T; reads: Reads } {
  const previous = activeReads;
  const reads: Reads = new Map();
  activeReads = reads;
  try {
    const value = run();
    return { value, reads };
  } finally {
    activeReads = previous;
  }
}

// plain:reuse-parses: merge recorded reads into an existing Reads map
export function addReads(into: Reads | undefined, reads: Reads): void {
  const target = into ?? activeReads;
  if (!target) return;
  for (const [k, v] of reads.entries()) {
    if (!target.has(k)) {
      target.set(k, v);
    }
  }
}

// plain:reuse-parses: run a function with an isolated read scope
export function withScopedReads<T>(run: () => T): T {
  const previous = activeReads;
  activeReads = new Map();
  try {
    return run();
  } finally {
    activeReads = previous;
  }
}

function singleReadHolds(filePath: string, recorded: string | typeof FOUND | typeof MISSING): boolean {
  if (recorded === MISSING) return !isFileAt(filePath);
  if (recorded === FOUND) return isFileAt(filePath);
  if (!isFileAt(filePath)) return false;
  try {
    return fs.readFileSync(filePath, "utf-8") === recorded;
  } catch {
    return false;
  }
}

// plain:find-files: check whether all previously recorded reads still hold on disk
export function readsHold(reads: Reads): boolean {
  for (const [filePath, recorded] of reads.entries()) {
    if (!singleReadHolds(filePath, recorded)) return false;
  }
  return true;
}

// plain:find-files: check whether a path is an existing regular file, recording the observation
export function isFile(filePath: string): boolean {
  const exists = isFileAt(filePath);
  recordRead(filePath, exists ? FOUND : MISSING);
  return exists;
}

// plain:find-files: find the first matching file in search directories
export function findIn(dirs: string[], fileName: string): string | null {
  for (const dir of dirs) {
    const candidate = path.join(dir, fileName);
    if (isFile(candidate)) {
      return candidate;
    }
  }
  return null;
}

// plain:find-files: open and read the first matching file in search directories
export function openFrom(dirs: string[], fileName: string): string | null {
  const found = findIn(dirs, fileName);
  if (!found) return null;
  const content = fs.readFileSync(found, "utf-8");
  recordRead(found, content);
  return content;
}

// plain:find-files: compute a slash-separated relative path from baseDir to target inside resourceDir
export function relativeResourcePath(baseDir: string, resourceDir: string, target: string): string {
  const absTarget = path.isAbsolute(target) ? target : path.resolve(resourceDir, target);
  const rel = path.relative(baseDir, absTarget);
  return rel.split(path.sep).join("/");
}

// plain:find-files: resolve a relative resource target across template directories and cwd
export function resourceFile(target: string, templateDirs: string[]): string | null {
  const found = findIn([...templateDirs, process.cwd()], target);
  return found ? path.resolve(found) : null;
}

const BASE64_BLOB_RE = /(?:data:[a-zA-Z0-9/+.-]+;base64,)?[A-Za-z0-9+/_-]{8192,}={0,2}/;

// plain:find-files: detect a large contiguous base64 blob (>= 8192 base64 chars)
export function findLargeBase64Blob(text: string): string | null {
  const match = BASE64_BLOB_RE.exec(text);
  return match ? match[0] : null;
}

// plain:expand-source: format a Liquid error with template name and 0-based line/column
export function liquidErrorMessage(error: Error & { token?: { begin?: number; input?: string } }, templateName?: string): string {
  const where = templateName ? ` in '${templateName}'` : "";
  const begin = error.token?.begin;
  const input = error.token?.input;
  if (typeof begin === "number" && typeof input === "string") {
    const prefix = input.slice(0, begin);
    const lines = prefix.split("\n");
    const line = lines.length - 1;
    const col = lines[lines.length - 1]!.length;
    return `Plain syntax error: Liquid syntax error${where} at line ${line}, col ${col}: ${error.message}`;
  }
  return `Plain syntax error: Liquid syntax error${where}: ${error.message}`;
}

// plain:expand-source: expand Liquid in plainSource and return [expanded, loadedTemplates]
export function getLoadedTemplates(templateDirs: string[], plainSource: string, templateName?: string): [string, Record<string, string>] {
  const loadedTemplates: Record<string, string> = {};

  const env = createEnvironment({
    loadTemplateSource(name: string): string | null {
      if (name in loadedTemplates) {
        return loadedTemplates[name]!;
      }
      const content = openFrom(templateDirs, name);
      if (content !== null) {
        loadedTemplates[name] = content;
      }
      return content;
    },
    strictVariables: true,
  });

  const stripped = plainSource
    .split("\n")
    .map((line) => (/^\s*>/.test(line) ? "" : line))
    .join("\n");

  try {
    const expanded = env.parseAndRenderSync(stripped, {});
    return [expanded, loadedTemplates];
  } catch (err) {
    if (err instanceof PlainSyntaxError) {
      throw err;
    }
    const error = err instanceof Error ? err : new Error(String(err));
    throw new PlainSyntaxError(liquidErrorMessage(error, templateName));
  }
}

// plain:find-files: resolve ordered, deduplicated template search directories
/**
 * Template search order, matching file_utils.get_template_directories: the plain file's
 * own directory first, then a sibling `template/` directory if there is one (where a
 * project keeps its import modules), then anything passed in, then PLAIN_TEMPLATE_DIRS.
 * A `stdlib/...` import is not looked for in them: it is turri's (see plain/stdlib.ts).
 */
export function resolveTemplateDirs(plainFile: string, extra: string[] = []): string[] {
  const seen = new Set<string>();
  const dirs: string[] = [];

  const addDir = (dir: string): void => {
    const resolved = path.resolve(dir);
    if (!seen.has(resolved)) {
      seen.add(resolved);
      dirs.push(resolved);
    }
  };

  const entryDir = path.dirname(path.resolve(plainFile));
  addDir(entryDir);

  const siblingTemplate = path.join(entryDir, "template");
  if (isFolder(siblingTemplate)) {
    addDir(siblingTemplate);
  }

  for (const e of extra) {
    if (e) {
      addDir(e);
    }
  }

  const envDirs = process.env["PLAIN_TEMPLATE_DIRS"];
  if (envDirs) {
    for (const part of envDirs.split(path.delimiter)) {
      const trimmed = part.trim();
      if (trimmed) {
        addDir(trimmed);
      }
    }
  }

  return dirs;
}
