// Scoped and cross-call parse caching with fingerprint, read-set and link-stamp validation.
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { addReads, noteReads, readsHold, withScopedReads, type Reads } from "./files.ts";
import { parseNoting } from "./linked-resources.ts";
import type { MarshalledPlainSource } from "./memento.ts";

export type ParsedModule = [string, MarshalledPlainSource, string[]];

const MAX_MODULE_CACHE = 200;

interface CachedModuleEntry {
  fingerprint: string;
  reads: Reads;
  linkedStamps: Map<string, string>;
  result?: ParsedModule;
  error?: unknown;
}

const moduleCache = new Map<string, CachedModuleEntry>();
let activeScopeCache: Map<string, unknown> | undefined;

export function withParseCache<T>(run: () => T): T {
  if (activeScopeCache) return run();
  activeScopeCache = new Map();
  try {
    return withScopedReads(run);
  } finally {
    activeScopeCache = undefined;
  }
}

export function keptForParse<T>(key: string, compute: () => T): T {
  if (!activeScopeCache) return compute();
  if (activeScopeCache.has(key)) {
    return activeScopeCache.get(key) as T;
  }
  const value = compute();
  activeScopeCache.set(key, value);
  return value;
}

function stampPath(path: string): string {
  try {
    const stat = statSync(path);
    if (!stat.isFile()) return `${path}:dir`;
    return `${path}:${stat.size}:${stat.mtimeMs}`;
  } catch {
    return `${path}:-`;
  }
}

function stampPaths(paths: string[]): Map<string, string> {
  const stamps = new Map<string, string>();
  for (const path of paths) {
    if (!stamps.has(path)) {
      stamps.set(path, stampPath(path));
    }
  }
  return stamps;
}

function linkedStampsHold(stamps: Map<string, string>): boolean {
  for (const [path, expected] of stamps) {
    if (stampPath(path) !== expected) return false;
  }
  return true;
}

function collectTestPlainDetails(dir: string, out: string[]): void {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    out.push(`${dir}:-`);
    return;
  }
  entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      collectTestPlainDetails(full, out);
    } else if (entry.isFile() && entry.name.endsWith(".plain")) {
      out.push(`${full}:${readFileSync(full, "utf8")}`);
    }
  }
}

function collectDirDetails(dir: string, out: string[]): void {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    out.push(`${dir}:-`);
    return;
  }
  entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const full = join(dir, entry.name);
    const stat = statSync(full);
    const contentSuffix = entry.name.endsWith(".plain") ? `:${readFileSync(full, "utf8")}` : "";
    out.push(`${full}:${stat.size}:${stat.mtimeMs}${contentSuffix}`);
  }
}

function computeFingerprint(templateDirs: string[], testDir: string | undefined): string | null {
  try {
    const parts: string[] = [];
    if (testDir !== undefined) {
      collectTestPlainDetails(resolve(testDir), parts);
    }
    const dirs = [process.cwd(), ...templateDirs];
    const seen = new Set<string>();
    for (const dir of dirs) {
      const abs = resolve(dir);
      if (seen.has(abs)) continue;
      seen.add(abs);
      collectDirDetails(abs, parts);
    }
    return createHash("sha1").update(parts.join("\n"), "utf8").digest("hex");
  } catch {
    return null;
  }
}

function setBounded<K, V>(map: Map<K, V>, key: K, value: V, limit: number): void {
  if (map.has(key)) map.delete(key);
  else if (map.size >= limit) {
    const oldest = map.keys().next().value;
    if (oldest !== undefined) map.delete(oldest);
  }
  map.set(key, value);
}

export function cachedModule(
  key: string,
  templateDirs: string[],
  testDir: string | undefined,
  parse: (modules: Map<string, ParsedModule>) => ParsedModule,
): ParsedModule {
  const fingerprint = computeFingerprint(templateDirs, testDir);
  if (fingerprint !== null) {
    const hit = moduleCache.get(key);
    if (hit && hit.fingerprint === fingerprint && readsHold(hit.reads) && linkedStampsHold(hit.linkedStamps)) {
      addReads(undefined, hit.reads);
      if (hit.error !== undefined) throw hit.error;
      return structuredClone(hit.result!);
    }
  }

  const modules = new Map<string, ParsedModule>();
  const { value: noted, reads } = noteReads(() => parseNoting(() => parse(modules)));
  const linkedStamps = stampPaths(noted.linked);

  if (noted.error !== undefined) {
    if (fingerprint !== null) {
      setBounded(moduleCache, key, { fingerprint, reads, linkedStamps, error: noted.error }, MAX_MODULE_CACHE);
    }
    throw noted.error;
  }

  const result = noted.parsed!;
  if (fingerprint !== null) {
    setBounded(moduleCache, key, { fingerprint, reads, linkedStamps, result: structuredClone(result) }, MAX_MODULE_CACHE);
  }
  return structuredClone(result);
}
