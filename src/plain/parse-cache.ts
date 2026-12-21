import { parseNoting } from "./linked-resources.ts";
import { createHash } from "node:crypto";
import { statSync, readFileSync, type Dirent, readdirSync } from "node:fs";
import { resolve, join } from "node:path";
import { withScopedReads } from "./files.ts";
import type { MarshalledPlainSource } from "./memento.ts";
import { PLAIN_SOURCE_FILE_EXTENSION } from "./frontmatter.ts";

/** What the linked files a parse looked for are now: there or not, their size and time. */
function linkedStamp(paths: string[]): string {
  return paths
    .map((path) => {
      try {
        const stat = statSync(path);
        return `${path}:${stat.size}:${stat.mtimeMs}`;
      } catch {
        return `${path}:-`;
      }
    })
    .join("\n");
}

/** A kept parse that still holds: nothing it could read has changed, the linked files it looked for included. */
function stillHolds(kept: KeptParse | undefined, fingerprint: string | undefined): kept is KeptParse {
  return kept !== undefined && fingerprint !== undefined && kept.fingerprint === fingerprint && linkedStamp(kept.linked) === kept.linkedStamp;
}

/**
 * One parse per file for the length of `run`, however many times it is asked for.
 *
 * Walking a base chain parses each module in it, and each parse gathers what it inherits
 * by parsing the modules below - so looking across a project of long chains asks for the
 * same files thousands of times. Inside `run` they are parsed once. Between calls only
 * parses that still hold are kept - a top-level parse by its fingerprint, a file parsed on
 * its own by every file it read - so an edit made between two calls is always seen.
 */
export function withParseCache<T>(run: () => T): T {
  if (activeCache !== undefined) return run();
  activeCache = {
    requests: new Map(),
    modules: new Map<string, ParsedModule>(),
    fingerprints: new Map<string, string | undefined>(),
    kept: new Map<string, unknown>(),
  };
  try {
    return withScopedReads(run);
  } finally {
    activeCache = undefined;
  }
}

interface ParseScope {
  requests: Map<string, ParsedModule>;
  modules: Map<string, ParsedModule>;
  fingerprints: Map<string, string | undefined>;
  kept: Map<string, unknown>;
}
let activeCache: ParseScope | undefined;

/** Within one scope the caller may share a tree. Between scopes, only keep a private copy, or the error. */
export function cachedModule(
  key: string,
  templateDirs: string[],
  testDir: string | undefined,
  parse: (modules: Map<string, ParsedModule>) => ParsedModule,
): ParsedModule {
  const scope = activeCache;
  const hit = scope?.requests.get(key);
  if (hit !== undefined) return hit;
  const dirsKey = `${templateDirs.join("\0")}\0${testDir ?? ""}`;
  if (scope && !scope.fingerprints.has(dirsKey)) scope.fingerprints.set(dirsKey, filesFingerprint(templateDirs, testDir));
  const fingerprint = scope ? scope.fingerprints.get(dirsKey) : filesFingerprint(templateDirs, testDir);
  const kept = lastParses.get(key);
  let parsed: ParsedModule;
  if (stillHolds(kept, fingerprint)) {
    if (kept.error !== undefined) throw kept.error;
    parsed = structuredClone(kept.parsed!);
  } else {
    const result = parseNoting(() => parse(scope?.modules ?? new Map()));
    if (fingerprint !== undefined)
      remember(key, {
        fingerprint,
        linked: result.linked,
        linkedStamp: linkedStamp(result.linked),
        ...(result.error !== undefined ? { error: result.error } : { parsed: structuredClone(result.parsed!) }),
      });
    if (result.error !== undefined) throw result.error;
    parsed = result.parsed!;
  }
  scope?.requests.set(key, parsed);
  return parsed;
}

/**
 * What `compute` gives, once for the length of `withParseCache`'s run, by `key` - shared, not copied: for what only
 * reads it. Outside one, computed each time. For what is worked out from the .plain files and the files they link,
 * which do not change while the run runs: a module's tree with its resources hashed, the tips a module is tested in.
 */
export function keptForParse<T>(key: string, compute: () => T): T {
  if (activeCache === undefined) return compute();
  if (activeCache.kept.has(key)) return activeCache.kept.get(key) as T;
  const value = compute();
  activeCache.kept.set(key, value);
  return value;
}

/**
 * Parses kept between calls, each with what the files it could have read were when it was made: every file directly
 * in the template folders and the current one - its name, size and modification time, and a .plain file's text - and
 * every linked file it looked for, there or not.
 * The same fingerprint, the same parse: a memento is parsed again only once something it could read has changed. A
 * copy is handed out, so no caller can change what is kept. Bounded, oldest out first.
 */
interface KeptParse {
  fingerprint: string;
  /** The linked files it looked for, and what they were then. */
  linked: string[];
  linkedStamp: string;
  parsed?: ParsedModule;
  error?: unknown;
}

const lastParses = new Map<string, KeptParse>();

const KEPT_PARSES = 200;

function remember(key: string, entry: KeptParse): void {
  lastParses.delete(key);
  lastParses.set(key, entry);
  while (lastParses.size > KEPT_PARSES) lastParses.delete(lastParses.keys().next().value!);
}

function filesFingerprint(templateDirs: string[], testDir?: string): string | undefined {
  try {
    const parts: string[] = [];
    // Every .plain file under the test folder, by name and text: a scenario written, changed or removed is seen.
    if (testDir !== undefined) for (const path of plainFilesUnder(resolve(testDir))) parts.push(`${path}:${readFileSync(path, "utf8")}`);
    for (const dir of [process.cwd(), ...templateDirs]) {
      let entries: Dirent[];
      try {
        entries = readdirSync(dir, { withFileTypes: true });
      } catch {
        parts.push(`${dir}:-`);
        continue;
      }
      for (const entry of entries.sort((a, b) => (a.name < b.name ? -1 : 1))) {
        if (!entry.isFile()) continue;
        const path = resolve(dir, entry.name);
        const stat = statSync(path);
        parts.push(`${path}:${stat.size}:${stat.mtimeMs}${entry.name.endsWith(".plain") ? `:${readFileSync(path, "utf8")}` : ""}`);
      }
    }
    return createHash("sha1").update(parts.join("\n")).digest("hex");
  } catch {
    return undefined;
  }
}

export type ParsedModule = [string, MarshalledPlainSource, string[]];

/** Every .plain file under a folder, at any depth, sorted; none when it is not there. */
function plainFilesUnder(dir: string): string[] {
  let entries: Dirent[];
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  const found: string[] = [];
  for (const entry of entries.sort((a, b) => (a.name < b.name ? -1 : 1))) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) found.push(...plainFilesUnder(path));
    else if (entry.name.endsWith(PLAIN_SOURCE_FILE_EXTENSION)) found.push(path);
  }
  return found;
}
