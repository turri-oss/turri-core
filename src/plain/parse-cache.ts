import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { addReads, noteReads, readsHold, withScopedReads, type Reads } from "./files.ts";
import { parseNoting } from "./linked-resources.ts";
import type { MarshalledPlainSource } from "./memento.ts";

export type ParsedModule = [string, MarshalledPlainSource, string[]];

interface CachedModuleEntry {
  fingerprint: string;
  reads: Reads;
  linked: Map<string, string>;
  result?: ParsedModule;
  error?: unknown;
}

const MAX_MODULE_CACHE = 200;
const moduleCache = new Map<string, CachedModuleEntry>();
let activeScope: Map<string, unknown> | undefined;

// :Plain: func-id: reuse-parses
export function withParseCache<T>(run: () => T): T {
  if (activeScope) return withScopedReads(run);
  activeScope = new Map();
  try {
    return withScopedReads(run);
  } finally {
    activeScope = undefined;
  }
}

// :Plain: func-id: reuse-parses
export function keptForParse<T>(key: string, compute: () => T): T {
  if (!activeScope) return compute();
  if (activeScope.has(key)) return activeScope.get(key) as T;
  const value = compute();
  activeScope.set(key, value);
  return value;
}

function collectTestPlainFiles(dir: string, out: string[]): void {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) collectTestPlainFiles(full, out);
    else if (entry.isFile() && entry.name.endsWith(".plain")) out.push(full);
  }
}

function fingerprintDirectory(dir: string): string[] {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return [`${dir}:-`];
  }
  const files = entries
    .filter((entry) => entry.isFile())
    .map((entry) => entry.name)
    .sort();
  const lines: string[] = [];
  for (const name of files) {
    const path = join(dir, name);
    try {
      const stat = statSync(path);
      const suffix = name.endsWith(".plain") ? `:${readFileSync(path, "utf8")}` : "";
      lines.push(`${path}:${stat.size}:${stat.mtimeMs}${suffix}`);
    } catch {
      lines.push(`${path}:-`);
    }
  }
  return lines;
}

function computeFingerprint(templateDirs: string[], testDir: string | undefined): string | null {
  try {
    const lines: string[] = [];
    if (testDir !== undefined) {
      const absTest = resolve(testDir);
      const testFiles: string[] = [];
      collectTestPlainFiles(absTest, testFiles);
      testFiles.sort();
      if (testFiles.length === 0) {
        lines.push(`${absTest}:-`);
      } else {
        for (const path of testFiles) {
          lines.push(`${path}:${readFileSync(path, "utf8")}`);
        }
      }
    }
    const dirs = [...new Set([process.cwd(), ...templateDirs])];
    for (const dir of dirs) {
      lines.push(...fingerprintDirectory(dir));
    }
    return createHash("sha1").update(lines.join("\n"), "utf8").digest("hex");
  } catch {
    return null;
  }
}

function stampPath(path: string): string {
  try {
    const stat = statSync(path);
    if (stat.isFile()) return `${path}:${stat.size}:${stat.mtimeMs}`;
    if (stat.isDirectory()) return `${path}:dir`;
    return `${path}:other`;
  } catch {
    return `${path}:-`;
  }
}

function stampLinks(linked: string[]): Map<string, string> {
  const stamps = new Map<string, string>();
  for (const path of linked) {
    if (!stamps.has(path)) stamps.set(path, stampPath(path));
  }
  return stamps;
}

function linkedStampsHold(stamps: Map<string, string>): boolean {
  for (const [path, expected] of stamps) {
    if (stampPath(path) !== expected) return false;
  }
  return true;
}

function storeCacheEntry(key: string, entry: CachedModuleEntry): void {
  if (moduleCache.has(key)) moduleCache.delete(key);
  if (moduleCache.size >= MAX_MODULE_CACHE) {
    const oldest = moduleCache.keys().next().value;
    if (oldest !== undefined) moduleCache.delete(oldest);
  }
  moduleCache.set(key, entry);
}

// :Plain: func-id: reuse-parses
export function cachedModule(
  key: string,
  templateDirs: string[],
  testDir: string | undefined,
  parse: (modules: Map<string, ParsedModule>) => ParsedModule,
): ParsedModule {
  const fingerprint = computeFingerprint(templateDirs, testDir);
  if (fingerprint !== null) {
    const cached = moduleCache.get(key);
    if (cached && cached.fingerprint === fingerprint && readsHold(cached.reads) && linkedStampsHold(cached.linked)) {
      addReads(undefined, cached.reads);
      if (cached.error !== undefined) throw cached.error;
      return structuredClone(cached.result!);
    }
  }

  const { value: noted, reads } = withParseCache(() => noteReads(() => parseNoting(() => parse(new Map()))));
  if (fingerprint !== null) {
    storeCacheEntry(key, {
      fingerprint,
      reads,
      linked: stampLinks(noted.linked),
      result: noted.parsed ? structuredClone(noted.parsed) : undefined,
      error: noted.error,
    });
  }
  if (noted.error !== undefined) throw noted.error;
  return structuredClone(noted.parsed!);
}
