import { readFileSync, statSync } from "node:fs";
import { delimiter, dirname, join, relative, resolve, sep } from "node:path";
import { isFolder } from "../system/index.ts";
import { InvalidLiquidVariableName, PlainSyntaxError } from "./errors.ts";
import { createEnvironment } from "./liquid.ts";

const FOUND: unique symbol = Symbol("FOUND");
const MISSING: unique symbol = Symbol("MISSING");
export type Reads = Map<string, string | typeof FOUND | typeof MISSING>;

const MAX_BASE64_BLOB_LENGTH = 8192;
const BASE64_BLOB_PATTERN = new RegExp(`(?:data:[\\w.+-]+/[\\w.+-]+;base64,)?[A-Za-z0-9+/_-]{${MAX_BASE64_BLOB_LENGTH},}={0,2}`);

let noted: Reads | undefined;
let scoped: Map<string, string | typeof FOUND | typeof MISSING> | undefined;

function pathKindUncached(path: string): "file" | "dir" | "other" | "missing" {
  try {
    const st = statSync(path);
    if (st.isFile()) return "file";
    if (st.isDirectory()) return "dir";
    return "other";
  } catch {
    return "missing";
  }
}

function isFileUncached(path: string): boolean {
  return pathKindUncached(path) === "file";
}

function recordRead(key: string, value: string | typeof FOUND | typeof MISSING): void {
  if (noted && !noted.has(key)) noted.set(key, value);
}

// :Plain: func-id: find-files
export function isFile(path: string): boolean {
  const key = `there\0${path}`;
  if (scoped?.has(key)) {
    const cached = scoped.get(key)!;
    recordRead(key, cached);
    return cached === FOUND;
  }
  const exists = isFileUncached(path);
  const val = exists ? FOUND : MISSING;
  scoped?.set(key, val);
  recordRead(key, val);
  return exists;
}

function readUtf8(path: string): string | null {
  const key = `text\0${path}`;
  if (scoped?.has(key)) {
    const cached = scoped.get(key)!;
    recordRead(key, cached);
    return typeof cached === "string" ? cached : null;
  }
  try {
    const text = readFileSync(path, "utf8");
    scoped?.set(key, text);
    recordRead(key, text);
    return text;
  } catch {
    scoped?.set(key, MISSING);
    recordRead(key, MISSING);
    return null;
  }
}

// :Plain: func-id: find-files
export function openFrom(dirs: string[], fileName: string): string | null {
  for (const dir of dirs) {
    const candidate = resolve(dir, fileName);
    if (isFile(candidate)) {
      const text = readUtf8(candidate);
      if (text !== null) return text;
    }
  }
  return null;
}

// :Plain: func-id: find-files
export function findIn(dirs: string[], fileName: string): string | null {
  for (const dir of dirs) {
    const candidate = resolve(dir, fileName);
    if (isFile(candidate)) return candidate;
  }
  return null;
}

// :Plain: func-id: reuse-parses
export function noteReads<T>(run: () => T): { value: T; reads: Reads } {
  const prev = noted;
  const current: Reads = new Map();
  noted = current;
  try {
    const value = run();
    return { value, reads: current };
  } finally {
    noted = prev;
    if (prev) addReads(prev, current);
  }
}

// :Plain: defaults: into=noted; func-id: reuse-parses
export function addReads(into: Reads | undefined = noted, reads: Reads): void {
  if (!into) return;
  for (const [key, value] of reads) {
    if (!into.has(key)) into.set(key, value);
  }
}

// :Plain: func-id: reuse-parses
export function withScopedReads<T>(run: () => T): T {
  if (scoped) return run();
  scoped = new Map();
  try {
    return run();
  } finally {
    scoped = undefined;
  }
}

function textReadHolds(path: string, expected: string | typeof FOUND | typeof MISSING): boolean {
  if (expected === MISSING) return !isFileUncached(path);
  if (typeof expected !== "string") return false;
  try {
    return readFileSync(path, "utf8") === expected;
  } catch {
    return false;
  }
}

function singleReadHolds(key: string, expected: string | typeof FOUND | typeof MISSING): boolean {
  if (key.startsWith("text\0")) return textReadHolds(key.slice(5), expected);
  if (key.startsWith("there\0")) return (isFileUncached(key.slice(6)) ? FOUND : MISSING) === expected;
  if (key.startsWith("kind\0")) return pathKindUncached(key.slice(5)) === expected;
  return true;
}

// :Plain: func-id: find-files
export function readsHold(reads: Reads): boolean {
  for (const [key, expected] of reads) {
    if (!singleReadHolds(key, expected)) return false;
  }
  return true;
}

// :Plain: func-id: find-files
export function relativeResourcePath(baseDir: string, resourceDir: string, target: string): string {
  const relativeDir = relative(baseDir, resourceDir);
  if (!relativeDir || relativeDir === ".") return target;
  return `${relativeDir.split(sep).join("/")}/${target}`;
}

// :Plain: func-id: find-files
export function resourceFile(target: string, templateDirs: string[]): string | null {
  return findIn([...templateDirs, process.cwd()], target);
}

// :Plain: func-id: find-files
export function findLargeBase64Blob(text: string): string | null {
  const match = BASE64_BLOB_PATTERN.exec(text);
  return match ? match[0] : null;
}

function unwrapLiquidError(error: unknown): unknown {
  let current = error;
  while (current && typeof current === "object" && "originalError" in current && current.originalError) {
    current = current.originalError;
  }
  return current;
}

// :Plain: func-id: expand-source
export function liquidErrorMessage(error: Error & { token?: { begin?: number; input?: string } }, templateName?: string): string {
  const rawMessage = error.message ?? String(error);
  if (/undefined variable/i.test(rawMessage)) {
    return `Undefined liquid variable: ${rawMessage}`;
  }
  const cleanMessage = rawMessage.replace(/, line:\d+, col:\d+$/, "");
  let where = "";
  if (error.token && typeof error.token.begin === "number" && typeof error.token.input === "string") {
    const before = error.token.input.slice(0, error.token.begin);
    const lines = before.split("\n");
    const line = lines.length;
    const column = lines[lines.length - 1]!.length;
    where = templateName ? ` at ${templateName}:${line}:${column}` : ` at ${line}:${column}`;
  } else if (templateName) {
    where = ` in ${templateName}`;
  }
  return `Plain syntax error: Invalid Liquid${where}: ${cleanMessage}`;
}

// :Plain: func-id: expand-source
export function getLoadedTemplates(templateDirs: string[], plainSource: string, templateName?: string): [string, Record<string, string>] {
  const loadedTemplates: Record<string, string> = {};
  const engine = createEnvironment({
    loadTemplateSource: (name) => {
      const content = openFrom(templateDirs, name);
      if (content !== null) loadedTemplates[name] = content;
      return content;
    },
    strictVariables: true,
  });

  try {
    const rendered = engine.parseAndRenderSync(plainSource) as string;
    return [rendered, loadedTemplates];
  } catch (error) {
    const root = unwrapLiquidError(error);
    if (root instanceof InvalidLiquidVariableName) throw root;
    if (root instanceof PlainSyntaxError) throw root;
    const errObj = (error instanceof Error ? error : new Error(String(error))) as Error & { token?: { begin?: number; input?: string } };
    throw new PlainSyntaxError(liquidErrorMessage(errObj, templateName));
  }
}

// :Plain: defaults: extra=[]; func-id: find-files
/**
 * Template search order, matching file_utils.get_template_directories: the plain file's
 * own directory first, then a sibling `template/` directory if there is one (where a
 * project keeps its import modules), then anything passed in, then PLAIN_TEMPLATE_DIRS.
 * A `stdlib/...` import is not looked for in them: it is turri's (see plain/stdlib.ts).
 */
export function resolveTemplateDirs(plainFile: string, extra: string[] = []): string[] {
  const entryDir = dirname(resolve(plainFile));
  const candidates: string[] = [entryDir];
  const templateSubdir = join(entryDir, "template");
  if (isFolder(templateSubdir)) candidates.push(templateSubdir);
  for (const dir of extra) {
    if (dir) candidates.push(resolve(dir));
  }
  const envDirs = process.env.PLAIN_TEMPLATE_DIRS;
  if (envDirs) {
    for (const part of envDirs.split(delimiter)) {
      const trimmed = part.trim();
      if (trimmed) candidates.push(resolve(trimmed));
    }
  }
  return [...new Set(candidates)];
}
