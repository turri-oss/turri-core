/**
 * Synchronous parse-scope caching and cross-call module result reuse.
 * Implements `plain:reuse-parses`.
 */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { noteReads, readsHold, type Reads } from "./files.ts";
import { PLAIN_SOURCE_FILE_EXTENSION } from "./frontmatter.ts";
import type { MarshalledPlainSource } from "./memento.ts";

export type ParsedModule = [string, MarshalledPlainSource, string[]];

interface CachedModuleEntry {
  fingerprint: string;
  reads: Reads;
  result?: ParsedModule;
  error?: unknown;
}

const MAX_MODULE_CACHE = 200;
const moduleCache = new Map<string, CachedModuleEntry>();

let activeScope: Map<string, unknown> | undefined;

// plain:reuse-parses: run a synchronous parse scope, sharing keptForParse results within it (and nested scopes)
export function withParseCache<T>(run: () => T): T {
  if (activeScope !== undefined) {
    return run();
  }
  activeScope = new Map();
  try {
    return run();
  } finally {
    activeScope = undefined;
  }
}

// plain:reuse-parses: share a computed value by key within an active parse scope
export function keptForParse<T>(key: string, compute: () => T): T {
  if (activeScope === undefined) {
    return compute();
  }
  if (activeScope.has(key)) {
    return activeScope.get(key) as T;
  }
  const value = compute();
  activeScope.set(key, value);
  return value;
}

function directoryDetails(dir: string): string[] {
  const absDir = path.resolve(dir);
  if (!fs.existsSync(absDir)) {
    return [`${absDir}:-`];
  }
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(absDir, { withFileTypes: true });
  } catch {
    return [`${absDir}:-`];
  }
  const lines: string[] = [];
  const files = entries.filter((e) => e.isFile()).sort((a, b) => a.name.localeCompare(b.name));
  for (const f of files) {
    const full = path.join(absDir, f.name);
    try {
      const st = fs.statSync(full);
      if (f.name.endsWith(PLAIN_SOURCE_FILE_EXTENSION)) {
        const content = fs.readFileSync(full, "utf-8");
        lines.push(`${full}:${st.size}:${st.mtimeMs}:${content}`);
      } else {
        lines.push(`${full}:${st.size}:${st.mtimeMs}`);
      }
    } catch {
      lines.push(`${full}:-`);
    }
  }
  return lines;
}

function collectTestPlainDetails(dir: string, out: string[]): void {
  if (!fs.existsSync(dir)) return;
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) {
      collectTestPlainDetails(full, out);
    } else if (e.isFile() && e.name.endsWith(PLAIN_SOURCE_FILE_EXTENSION)) {
      try {
        const content = fs.readFileSync(full, "utf-8");
        out.push(`${full}:${content}`);
      } catch {
        out.push(`${full}:-`);
      }
    }
  }
}

function computeFingerprint(templateDirs: string[], testDir?: string): string | null {
  try {
    const parts: string[] = [];
    if (testDir) {
      const testDetails: string[] = [];
      collectTestPlainDetails(path.resolve(testDir), testDetails);
      testDetails.sort();
      parts.push(...testDetails);
    }
    parts.push(...directoryDetails(process.cwd()));
    for (const dir of templateDirs) {
      parts.push(...directoryDetails(dir));
    }
    return crypto.createHash("sha1").update(parts.join("\n"), "utf-8").digest("hex");
  } catch {
    return null;
  }
}

function saveModuleCache(key: string, entry: CachedModuleEntry): void {
  if (moduleCache.size >= MAX_MODULE_CACHE) {
    const oldestKey = moduleCache.keys().next().value;
    if (oldestKey !== undefined) moduleCache.delete(oldestKey);
  }
  moduleCache.set(key, entry);
}

// plain:reuse-parses: cache parsed module results across calls when fingerprint and reads still hold
export function cachedModule(
  key: string,
  templateDirs: string[],
  testDir: string | undefined,
  parse: (modules: Map<string, ParsedModule>) => ParsedModule,
): ParsedModule {
  const fingerprint = computeFingerprint(templateDirs, testDir);
  if (fingerprint !== null) {
    const existing = moduleCache.get(key);
    if (existing && existing.fingerprint === fingerprint && readsHold(existing.reads)) {
      if (existing.error !== undefined) throw existing.error;
      if (existing.result !== undefined) return structuredClone(existing.result);
    }
  }

  const modules = new Map<string, ParsedModule>();
  const { value: outcome, reads } = noteReads(() => {
    try {
      return { ok: true as const, value: parse(modules) };
    } catch (err) {
      return { ok: false as const, error: err };
    }
  });
  if (outcome.ok) {
    if (fingerprint !== null) saveModuleCache(key, { fingerprint, reads, result: structuredClone(outcome.value) });
    return outcome.value;
  }
  if (fingerprint !== null) saveModuleCache(key, { fingerprint, reads, error: outcome.error });
  throw outcome.error;
}
