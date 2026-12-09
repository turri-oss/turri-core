import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CODE_MAP_FILE, TAKE_OUT_FILE } from "./paths.ts";
import { recordDirOf } from "./place.ts";

/**
 * Where each functional spec's code is: the code map, `.turri-codemap.json` beside the code record (`recordDirOf` - a
 * `build-into:` folder's in `.turri/build-into/code/`, committed with the application). For each functional spec, by
 * `module:func-id`, the files its pulses changed, each with a sentence or two of what the pulse added there - no code.
 *
 * The files are the harness's: those the pulse's diff changed or added. What each added is the coding agent's, from the
 * `changes` it hands over with submit_work; a changed file it says nothing of is kept with `what: ""`, and a file it
 * names that the diff did not change is left out. The newest pulse's entry for a file replaces an older one, a
 * functional spec taken out loses its entries, and a file no longer there loses its.
 *
 * It is what lets a `build-into:` folder say which of its code is the ***plain's - on another machine too, after a pull
 * - and what a take-out (from scratch there) is pointed at.
 */

/** By `module:func-id`, then by file (`/`-separated, from the code folder): what the pulse added in it. */
export type CodeMap = Record<string, Record<string, string>>;

/** One file a pulse changed, as its coding agent hands it over with submit_work. */
export interface CodeChange {
  file: string;
  /** The functional specs the change is for, by func-id (or `module:func-id`). */
  funcIds: string[];
  /** What the pulse added in the file, in a sentence or two. */
  what: string;
}

/** A functional spec as the code map knows it: `module:func-id`. */
export function specKey(module: string, funcId: string): string {
  return `${module}:${funcId}`;
}

function mapFile(codeDir: string): string {
  return join(recordDirOf(codeDir), CODE_MAP_FILE);
}

/** A codebase's code map - empty when it has none. */
export function readCodeMap(codeDir: string): CodeMap {
  try {
    const raw = JSON.parse(readFileSync(mapFile(codeDir), "utf8")) as unknown;
    if (typeof raw !== "object" || raw === null) return {};
    const map: CodeMap = {};
    for (const [spec, files] of Object.entries(raw as Record<string, unknown>)) {
      if (typeof files !== "object" || files === null) continue;
      const kept = Object.entries(files as Record<string, unknown>).filter(([, what]) => typeof what === "string") as Array<[string, string]>;
      if (kept.length > 0) map[spec] = Object.fromEntries(kept);
    }
    return map;
  } catch {
    return {};
  }
}

/** Write a code map, sorted so its diffs read: none left, the file goes. */
export function writeCodeMap(codeDir: string, map: CodeMap): void {
  const specs = Object.keys(map).filter((spec) => Object.keys(map[spec]!).length > 0).sort();
  if (specs.length === 0) {
    rmSync(mapFile(codeDir), { force: true });
    return;
  }
  const sorted = Object.fromEntries(specs.map((spec) => [spec, Object.fromEntries(Object.entries(map[spec]!).sort(([a], [b]) => a.localeCompare(b)))]));
  mkdirSync(recordDirOf(codeDir), { recursive: true });
  writeFileSync(mapFile(codeDir), `${JSON.stringify(sorted, null, 2)}\n`);
}

/** Kept out of the map: the harness's own files and lockfiles - long, generated, and no functional spec's. */
const NOT_MAPPED = /(^|\/)(\.turri[^/]*|package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|uv\.lock|poetry\.lock|Pipfile\.lock|Cargo\.lock|go\.sum|composer\.lock|Gemfile\.lock)$/;

/**
 * The code map once a pulse lands: `files` the ones its diff changed or added, `built` the functional specs it built
 * (`module:func-id`), `taken` those it took out, `claims` what its coding agent said of each file - its last word on a
 * file standing. A claimed func-id the pulse did not build is ignored; a file with none it did is the pulse's whole.
 */
export function mapPulse(map: CodeMap, input: { files: string[]; built: string[]; taken: string[]; claims: CodeChange[] }): CodeMap {
  const next: CodeMap = Object.fromEntries(Object.entries(map).map(([spec, files]) => [spec, { ...files }]));
  for (const spec of input.taken) delete next[spec];
  const claims = new Map<string, CodeChange>();
  for (const claim of input.claims) claims.set(normalisedPath(claim.file), claim);
  const keyOf = (named: string): string | undefined => {
    const name = named.trim().replace(/^`|`$/g, "");
    if (input.built.includes(name)) return name;
    return input.built.find((spec) => spec.slice(spec.indexOf(":") + 1) === name);
  };
  for (const file of input.files) {
    if (NOT_MAPPED.test(file) || input.built.length === 0) continue;
    const claim = claims.get(file);
    const named = [...new Set((claim?.funcIds ?? []).map(keyOf).filter((spec): spec is string => spec !== undefined))];
    const what = claim?.what.trim() ?? "";
    for (const spec of named.length > 0 ? named : input.built) next[spec] = { ...next[spec], [file]: what };
  }
  return next;
}

/** A code map without the files that are no longer in the codebase. */
export function withoutGone(map: CodeMap, codeDir: string): CodeMap {
  return Object.fromEntries(
    Object.entries(map).map(([spec, files]) => [spec, Object.fromEntries(Object.entries(files).filter(([file]) => existsSync(join(codeDir, file))))]),
  );
}

/** A code map without these functional specs. */
export function withoutSpecs(map: CodeMap, specs: string[]): CodeMap {
  return Object.fromEntries(Object.entries(map).filter(([spec]) => !specs.includes(spec)));
}

/** A path as a claim may give it - `./src/x.ts`, `src\x.ts` - as the diff names it. */
function normalisedPath(file: string): string {
  return file.trim().replace(/\\/g, "/").replace(/^\.\//, "");
}

/** The code map file by file: for each file, the functional specs it holds code of and what each added. */
export function byFile(map: CodeMap, specs?: string[]): Array<{ file: string; specs: Array<{ spec: string; what: string }> }> {
  const files = new Map<string, Array<{ spec: string; what: string }>>();
  for (const [spec, entries] of Object.entries(map)) {
    if (specs !== undefined && !specs.includes(spec)) continue;
    for (const [file, what] of Object.entries(entries)) files.set(file, [...(files.get(file) ?? []), { spec, what }]);
  }
  return [...files].sort(([a], [b]) => a.localeCompare(b)).map(([file, held]) => ({ file, specs: held }));
}

/** File by file, as an agent reads it: a line a file, each functional spec and what it added there. */
export function byFileText(map: CodeMap, specs?: string[]): string {
  return byFile(map, specs)
    .map(({ file, specs: held }) => `- ${file}: ${held.map(({ spec, what }) => `${spec}${what !== "" ? ` - ${what}` : ""}`).join("; ")}`)
    .join("\n");
}

/**
 * A from-scratch rebuild under way in a `build-into:` folder (`.turri-take-out.json`, beside the code record): the
 * functional specs, by `module:func-id`, still to be built again. While it is there, the code record reads without them
 * - they are built anew, as adds (`readRecord`) - and every pulse of the codebase runs with the old code sealed. Its
 * first pulse takes their code out before it builds (`takenOut` from then on); each pulse that lands takes the ones it
 * built off it, and the last takes the file away.
 */
export interface TakeOut {
  specs: string[];
  /** The module the record's own functional specs are of: the code record names theirs by func-id alone. */
  top: string;
  /** The take-out landed - with the rebuild's first pulse: what is left of it is only to be built. */
  takenOut: boolean;
}

function takeOutFile(codeDir: string): string {
  return join(recordDirOf(codeDir), TAKE_OUT_FILE);
}

/** The rebuild under way in a codebase, when there is one. */
export function readTakeOut(codeDir: string): TakeOut | undefined {
  try {
    const raw = JSON.parse(readFileSync(takeOutFile(codeDir), "utf8")) as { specs?: unknown; top?: unknown; takenOut?: unknown };
    if (!Array.isArray(raw.specs) || typeof raw.top !== "string") return undefined;
    return { specs: raw.specs.filter((spec): spec is string => typeof spec === "string"), top: raw.top, takenOut: raw.takenOut === true };
  } catch {
    return undefined;
  }
}

/** Write the rebuild under way - with no functional spec left, the file goes. */
export function writeTakeOut(codeDir: string, takeOut: TakeOut): void {
  if (takeOut.specs.length === 0) {
    rmSync(takeOutFile(codeDir), { force: true });
    return;
  }
  mkdirSync(recordDirOf(codeDir), { recursive: true });
  writeFileSync(takeOutFile(codeDir), `${JSON.stringify(takeOut, null, 2)}\n`);
}
