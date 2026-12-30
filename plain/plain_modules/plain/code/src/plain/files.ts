// File discovery, read tracking, base64 detection and Liquid template discovery.
import { readFileSync, statSync } from "node:fs";
import { delimiter, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { InvalidLiquidVariableName, PlainSyntaxError } from "./errors.ts";
import { createEnvironment } from "./liquid.ts";

const FOUND = Symbol("FOUND");
const MISSING = Symbol("MISSING");
const DIR_MARKER = "dir";

export type Reads = Map<string, string | typeof FOUND | typeof MISSING>;

const MAX_BASE64_BLOB_LENGTH = 8192;
const BASE64_BLOB_PATTERN = new RegExp(`(?:data:[\\w.+-]+/[\\w.+-]+;base64,)?[A-Za-z0-9+/_-]{${MAX_BASE64_BLOB_LENGTH},}={0,2}`);

type PathState = typeof FOUND | typeof MISSING | typeof DIR_MARKER;

interface ScopedReadCache {
  texts: Map<string, string | null>;
  states: Map<string, PathState>;
}

let noted: Reads | undefined;
let scopedCache: ScopedReadCache | undefined;

function probePathState(absPath: string): PathState {
  if (scopedCache?.states.has(absPath)) {
    return scopedCache.states.get(absPath)!;
  }
  let state: PathState = MISSING;
  try {
    const st = statSync(absPath);
    state = st.isFile() ? FOUND : DIR_MARKER;
  } catch {
    state = MISSING;
  }
  if (scopedCache) scopedCache.states.set(absPath, state);
  return state;
}

function recordPresence(absPath: string, state: PathState): void {
  if (noted) {
    noted.set(`there\0${absPath}`, state);
  }
}

function readTrackedText(absPath: string): string | null {
  if (scopedCache?.texts.has(absPath)) {
    const cached = scopedCache.texts.get(absPath)!;
    if (cached !== null && noted) noted.set(`text\0${absPath}`, cached);
    return cached;
  }
  try {
    const text = readFileSync(absPath, "utf8");
    if (scopedCache) scopedCache.texts.set(absPath, text);
    if (noted) noted.set(`text\0${absPath}`, text);
    return text;
  } catch {
    if (scopedCache) scopedCache.texts.set(absPath, null);
    return null;
  }
}

export function isFile(path: string): boolean {
  const abs = resolve(path);
  const state = probePathState(abs);
  recordPresence(abs, state);
  return state === FOUND;
}

export function findIn(dirs: string[], fileName: string): string | null {
  for (const dir of dirs) {
    const candidate = resolve(dir, fileName);
    if (isFile(candidate)) return candidate;
  }
  return null;
}

export function openFrom(dirs: string[], fileName: string): string | null {
  if (isAbsolute(fileName)) {
    const abs = resolve(fileName);
    if (!isFile(abs)) return null;
    return readTrackedText(abs);
  }
  const found = findIn(dirs, fileName);
  if (!found) return null;
  return readTrackedText(found);
}

export function noteReads<T>(run: () => T): { value: T; reads: Reads } {
  const previous = noted;
  const current: Reads = new Map();
  noted = current;
  try {
    const value = run();
    return { value, reads: current };
  } finally {
    noted = previous;
    addReads(previous, current);
  }
}

export function addReads(into: Reads | undefined = noted, reads?: Reads): void {
  if (!into || !reads) return;
  for (const [key, value] of reads) {
    into.set(key, value);
  }
}

export function withScopedReads<T>(run: () => T): T {
  if (scopedCache) return run();
  scopedCache = { texts: new Map(), states: new Map() };
  try {
    return run();
  } finally {
    scopedCache = undefined;
  }
}

function readEntryHolds(key: string, expected: string | typeof FOUND | typeof MISSING): boolean {
  if (key.startsWith("text\0")) {
    try {
      return readFileSync(key.slice(5), "utf8") === expected;
    } catch {
      return false;
    }
  }
  if (key.startsWith("there\0")) {
    try {
      const st = statSync(key.slice(6));
      return (st.isFile() ? FOUND : DIR_MARKER) === expected;
    } catch {
      return expected === MISSING;
    }
  }
  return true;
}

export function readsHold(reads: Reads): boolean {
  for (const [key, expected] of reads) {
    if (!readEntryHolds(key, expected)) return false;
  }
  return true;
}

export function relativeResourcePath(baseDir: string, resourceDir: string, target: string): string {
  const relativeDir = relative(baseDir, resourceDir);
  if (!relativeDir) return target;
  return `${relativeDir.split(sep).join("/")}/${target}`;
}

export function resourceFile(target: string, templateDirs: string[]): string | null {
  return findIn([...templateDirs, process.cwd()], target);
}

export function findLargeBase64Blob(text: string): string | null {
  const match = BASE64_BLOB_PATTERN.exec(text);
  return match ? match[0] : null;
}

function unwrapPlainError(error: unknown): PlainSyntaxError | InvalidLiquidVariableName | null {
  let current: unknown = error;
  const seen = new Set<unknown>();
  while (current && typeof current === "object" && !seen.has(current)) {
    if (current instanceof InvalidLiquidVariableName || current instanceof PlainSyntaxError) {
      return current;
    }
    seen.add(current);
    const record = current as { originalError?: unknown; cause?: unknown };
    current = record.originalError ?? record.cause;
  }
  return null;
}

export function liquidErrorMessage(
  error: Error & {
    token?: {
      begin?: number;
      input?: string;
    };
  },
  templateName?: string,
): string {
  const message = error.message.replace(/, line:\d+, col:\d+$/, "");
  if (/undefined variable/i.test(message)) {
    return `Undefined liquid variable: ${message}`;
  }

  let where = "";
  const input = error.token?.input;
  const begin = error.token?.begin;
  if (typeof input === "string" && typeof begin === "number") {
    const prefix = input.slice(0, begin);
    const lines = prefix.split("\n");
    const line = lines.length;
    const column = lines[lines.length - 1]!.length;
    where = templateName ? ` at ${templateName}:${line}:${column}` : ` at ${line}:${column}`;
  } else if (templateName) {
    where = ` in ${templateName}`;
  }
  return `Plain syntax error: Invalid Liquid${where}: ${message}`;
}

export function getLoadedTemplates(templateDirs: string[], plainSource: string, templateName?: string): [string, Record<string, string>] {
  const loadedTemplates: Record<string, string> = {};
  const engine = createEnvironment({
    loadTemplateSource: (name) => {
      if (Object.prototype.hasOwnProperty.call(loadedTemplates, name)) {
        return loadedTemplates[name]!;
      }
      const source = openFrom(templateDirs, name);
      if (source === null) return null;
      loadedTemplates[name] = source;
      return source;
    },
    strictVariables: true,
  });

  try {
    const rendered = engine.parseAndRenderSync(plainSource, {});
    return [rendered, loadedTemplates];
  } catch (error) {
    const plainError = unwrapPlainError(error);
    if (plainError) throw plainError;
    const err = error instanceof Error ? error : new Error(String(error));
    throw new PlainSyntaxError(liquidErrorMessage(err, templateName));
  }
}

/**
 * Template search order, matching file_utils.get_template_directories: the plain file's
 * own directory first, then a sibling `template/` directory if there is one (where a
 * project keeps its import modules), then anything passed in, then PLAIN_TEMPLATE_DIRS.
 * A `stdlib/...` import is not looked for in them: it is turri's (see plain/stdlib.ts).
 */
export function resolveTemplateDirs(plainFile: string, extra: string[] = []): string[] {
  const entryDir = dirname(resolve(plainFile));
  const candidates: string[] = [entryDir];

  const siblingTemplate = join(entryDir, "template");
  const siblingState = probePathState(siblingTemplate);
  recordPresence(siblingTemplate, siblingState);
  if (siblingState === DIR_MARKER) {
    candidates.push(siblingTemplate);
  }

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

  const unique: string[] = [];
  const seen = new Set<string>();
  for (const dir of candidates) {
    if (!seen.has(dir)) {
      seen.add(dir);
      unique.push(dir);
    }
  }
  return unique;
}
