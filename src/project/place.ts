// Build-into destination registration, persistence, diagnostics, histories and isolation.
// func-id: [register-build-place, remember-build-place, check-build-place, locate-histories, mark-history-work, isolate-build-place]
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, posix, relative, resolve } from "node:path";
import { readProjectConfig } from "./config.ts";
import { ensureInScratch, HISTORY_DIR, isWithin, MODULES_DIR, registerBuildInto, slashed, turriDirOf } from "./paths.ts";

/** A project's `build-into:` folder, and where turri keeps what it knows of it. */
export interface BuildInto {
  /** The folder the code is built in. */
  code: string;
  /** The project: the folder its config is in. */
  project: string;
  /** turri's own: `build-into/` in the project's own `.turri` (`turriDirOf`). */
  state: string;
  /** The conformance tests' folder in `code`, once chosen; until then, where their record is (`state/tests`). */
  tests: string;
  /** Whether the conformance tests' folder has been chosen. */
  testsChosen: boolean;
}

/**
 * git's settings for a history, before its command: it keeps the code's bytes as they are. Git for Windows sets
 * `core.autocrlf=true` for every repository, which would commit a file written CRLF as LF and write every file it checks
 * out, resets or archives CRLF - code that is not what its agent wrote, and its tests with it.
 */
export const HISTORY_GIT_CONFIG: string[] = ["-c", "core.autocrlf=false"];

/** A history: a git directory, the work tree it keeps, and the folder in it the work is in (`""`: all of it). */
export interface History {
  gitDir: string;
  workTree: string;
  /** The folder in the work tree, `/`-separated, a git pathspec; `""` for the whole work tree. */
  path: string;
  /** Kept out of it beyond what every history leaves out - a `build-into:` folder's project and `.git`, by pathspec. */
  excludes: string[];
}

const STATE_FOLDER = "build-into";
const PLACE_FILE = "place.json";
const WORK_MARKER = "turri-work-under-way";
const LEGACY_MARKER = "work-under-way";

const placesByCode = new Map<string, BuildInto>();
const scratchInitialized = new Set<string>();
const sealsByCode = new Map<string, string[]>();

interface SavedPlace {
  tests?: string;
  top?: string;
}

function readSavedPlace(state: string): SavedPlace {
  try {
    const raw = JSON.parse(readFileSync(join(state, PLACE_FILE), "utf8")) as unknown;
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
    const obj = raw as Record<string, unknown>;
    const result: SavedPlace = {};
    if (typeof obj.tests === "string" && obj.tests.trim().length > 0) result.tests = obj.tests;
    if (typeof obj.top === "string" && obj.top.length > 0) result.top = obj.top;
    return result;
  } catch {
    return {};
  }
}

function writeSavedPlace(state: string, saved: SavedPlace): void {
  mkdirSync(state, { recursive: true });
  writeFileSync(join(state, PLACE_FILE), `${JSON.stringify(saved, null, 2)}\n`, "utf8");
}

/** Where turri keeps what it knows of a `build-into:` folder: `build-into/` in the project's own `.turri`. */
export function buildIntoStateOf(projectDir: string): string {
  return join(turriDirOf(projectDir), STATE_FOLDER);
}

/**
 * Whether a project builds into the codebase its ***plain is captured from - `build-into:` and `capture-from:` naming the
 * same folder: its code is regenerated there, on the files a base folder of its capture was copied from, so its
 * `base-folder:` is ignored (base-folder.ts). A config that does not read is no such project.
 */
export function buildsIntoCapturedCodebase(projectDir: string): boolean {
  try {
    const resolved = resolve(projectDir);
    const cfg = readProjectConfig(resolved);
    if (!cfg.buildInto || !cfg.captureFrom) return false;
    return resolve(resolved, cfg.buildInto) === resolve(resolved, cfg.captureFrom);
  } catch {
    return false;
  }
}

/** The `build-into:` folder of a project, as its config names it, and remembered as such; none when it names none. */
export function buildIntoOf(projectDir: string): BuildInto | undefined {
  const resolved = resolve(projectDir);
  let buildInto: string | undefined;
  try {
    buildInto = readProjectConfig(resolved).buildInto;
  } catch {
    return undefined;
  }
  if (!buildInto) return undefined;
  const code = resolve(resolved, buildInto);
  const scratch = turriDirOf(resolved);
  const state = join(scratch, STATE_FOLDER);
  if (!scratchInitialized.has(resolved)) {
    scratchInitialized.add(resolved);
    try {
      ensureInScratch(scratch, scratch);
    } catch {
      // Best-effort ignore installation once per project.
    }
  }
  const saved = readSavedPlace(state);
  let tests = join(state, "tests");
  let testsChosen = false;
  if (saved.tests !== undefined) {
    const candidate = resolve(code, saved.tests);
    if (candidate !== code && isWithin(candidate, code)) {
      tests = candidate;
      testsChosen = true;
    }
  }
  const place: BuildInto = { code, project: resolved, state, tests, testsChosen };
  placesByCode.set(code, place);
  registerBuildInto(code, resolved);
  return place;
}

/** The module a place's code record was written under - the last of the chain then - when it is known. */
export function recordedTop(place: BuildInto): string | undefined {
  return readSavedPlace(place.state).top;
}

/** Say which module a place's code record is written under now. */
export function recordTop(place: BuildInto, module: string): void {
  const saved = readSavedPlace(place.state);
  saved.top = module;
  writeSavedPlace(place.state, saved);
}

/** Record where a place's conformance tests go, by path from its code folder: the place says so from now on. */
export function chooseTests(place: BuildInto, folder: string): string {
  const saved = readSavedPlace(place.state);
  saved.tests = slashed(folder);
  writeSavedPlace(place.state, saved);
  const resolved = resolve(place.code, folder);
  place.tests = resolved;
  place.testsChosen = true;
  return resolved;
}

/** The `build-into:` place whose code folder `dir` is. */
export function placeOfCode(dir: string): BuildInto | undefined {
  return placesByCode.get(resolve(dir));
}

/** The `build-into:` place `dir` is the code or the conformance tests of. */
export function placeOf(dir: string): BuildInto | undefined {
  const resolved = resolve(dir);
  const byCode = placesByCode.get(resolved);
  if (byCode) return byCode;
  for (const place of placesByCode.values()) {
    if (place.tests === resolved) return place;
  }
  return undefined;
}

/** The `build-into:` place a path is in - its code folder or anything inside it, its tests and project included. */
export function placeContaining(dir: string): BuildInto | undefined {
  const resolved = resolve(dir);
  let best: BuildInto | undefined;
  for (const place of placesByCode.values()) {
    if (!isWithin(resolved, place.code)) continue;
    if (!best || place.code.length > best.code.length) best = place;
  }
  return best;
}

/**
 * Where the record and working notes of a code or tests folder are: in the folder itself, by default; a `build-into:`
 * folder's in turri's state - `code/`, `tests/` there.
 */
export function recordDirOf(dir: string): string {
  const resolved = resolve(dir);
  const place = placeOf(resolved);
  if (!place) return dir;
  return resolved === place.code ? join(place.state, "code") : join(place.state, "tests");
}

/** The conformance tests' folder of a codebase, by its code folder: `tests/` beside `code/`, by default. */
export function testsDirOf(codeDir: string): string {
  const place = placeOfCode(codeDir);
  if (place) return place.tests;
  return join(dirname(codeDir), "tests");
}

function codeExcludesOf(place: BuildInto): string[] {
  const excludes = ["/.git/"];
  if (place.project !== place.code && isWithin(place.project, place.code)) {
    excludes.push(`/${slashed(relative(place.code, place.project))}/`);
  }
  return excludes;
}

function placeByState(stateDir: string): BuildInto | undefined {
  for (const place of placesByCode.values()) {
    if (place.state === stateDir) return place;
  }
  return undefined;
}

/**
 * The history a code or tests folder is kept in. By default its module's, `.plaingit` beside it, the module's folder its
 * work tree. A `build-into:` folder's code and tests are in turri's own git directory there, the folder its work tree,
 * with the project's folder and the folder's own `.git` kept out.
 */
export function historyOf(dir: string): History {
  const resolved = resolve(dir);
  const place = placeOf(resolved);
  if (place && (resolved === place.code || (resolved === place.tests && place.testsChosen))) {
    const scope = resolved === place.code ? "" : slashed(relative(place.code, resolved));
    return {
      gitDir: join(place.state, "history"),
      workTree: place.code,
      path: scope,
      excludes: codeExcludesOf(place),
    };
  }
  const workTree = dirname(resolved);
  const excludes = placeByState(workTree) ? ["/history/", `/${PLACE_FILE}`, `/${LEGACY_MARKER}`] : [];
  return {
    gitDir: join(workTree, HISTORY_DIR),
    workTree,
    path: basename(resolved),
    excludes,
  };
}

/** The histories a unit of work on `dir` writes: the folder's own, and its record's when that is kept apart. */
export function historiesOf(dir: string): History[] {
  const main = historyOf(dir);
  const record = historyOf(recordDirOf(dir));
  return record.gitDir === main.gitDir ? [main] : [main, record];
}

/** A file of the folder a history keeps, as a path in its work tree. */
export function inHistory(history: History, file: string): string {
  return history.path ? posix.join(history.path, file) : file;
}

/** The folder a history keeps, as a pathspec: `.` for the whole work tree. */
export function pathspecOf(history: History): string {
  return history.path || ".";
}

/** Whether a history has been made. */
export function hasHistory(history: History): boolean {
  return existsSync(history.gitDir);
}

/**
 * What a codebase is called where its folders are shown - the module's folder, by default; a `build-into:` folder's
 * own name.
 */
export function codebaseLabelOf(dir: string): string {
  const place = placeOf(dir);
  if (place) return basename(place.code);
  return basename(dirname(resolve(dir)));
}

/** The place whose code history this is, when it is one. */
export function placeOfHistory(history: History): BuildInto | undefined {
  const place = placesByCode.get(history.workTree);
  if (!place) return undefined;
  return history.gitDir === join(place.state, "history") ? place : undefined;
}

/** Whether a unit of work was under way in a history - started, and neither landed nor undone. */
export function workUnderWay(history: History): boolean {
  if (existsSync(join(history.gitDir, WORK_MARKER))) return true;
  const place = placeOfHistory(history);
  return place !== undefined && existsSync(join(place.state, LEGACY_MARKER));
}

/** Say a unit of work is under way in a history, or that none is. */
export function markUnderWay(history: History, underWay: boolean): void {
  const marker = join(history.gitDir, WORK_MARKER);
  if (underWay) {
    if (existsSync(history.gitDir)) {
      writeFileSync(marker, `${new Date().toISOString()}\n`, "utf8");
    }
    return;
  }
  rmSync(marker, { force: true });
  const place = placeOfHistory(history);
  if (place) rmSync(join(place.state, LEGACY_MARKER), { force: true });
}

/**
 * The folder a codebase's history keeps, from its code folder: the module's folder by default (`code/` and `tests/` in
 * it); a `build-into:` folder itself. What a launch names a codebase by.
 */
export function codebaseDirOf(codeDir: string): string {
  const place = placeOfCode(codeDir);
  if (place) return place.code;
  return dirname(resolve(codeDir));
}

/** The history of a codebase, by `codebaseDirOf`, and its code's folder in it as a pathspec (`""`: the whole work tree). */
export function codebaseHistoryOf(codebaseDir: string): History {
  const place = placeOfCode(codebaseDir);
  if (place) return historyOf(place.code);
  return {
    gitDir: join(codebaseDir, HISTORY_DIR),
    workTree: codebaseDir,
    path: "code",
    excludes: [],
  };
}

/** A commit's tree of a history's folder, as git names it: `<commit>:code`, or the commit's whole tree. */
export function treeAt(history: History, commit: string): string {
  return history.path ? `${commit}:${history.path}` : `${commit}^{tree}`;
}

/**
 * Seal a `build-into:` folder's old code for a from-scratch pulse: its `.git` and `ignored` (absolute paths) closed to
 * every agent working in it until the returned function is called.
 */
export function sealOldCode(codeDir: string, ignored: string[]): () => void {
  const resolved = resolve(codeDir);
  if (!placesByCode.has(resolved) || sealsByCode.has(resolved)) {
    return () => {};
  }
  sealsByCode.set(resolved, [join(resolved, ".git"), ...ignored]);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    sealsByCode.delete(resolved);
  };
}

/** Whether a `build-into:` folder's old code is sealed now: a from-scratch pulse runs there. */
export function isSealed(codeDir: string): boolean {
  return sealsByCode.has(resolve(codeDir));
}

function pushUnique(list: string[], seen: Set<string>, item: string): void {
  if (seen.has(item)) return;
  seen.add(item);
  list.push(item);
}

interface WallBuckets {
  closed: string[];
  readOnly: string[];
  sealed: string[];
  closedSeen: Set<string>;
  readOnlySeen: Set<string>;
  sealedSeen: Set<string>;
}

function addClosedIfStrictlyInside(target: string, container: string, buckets: WallBuckets): void {
  if (target !== container && isWithin(target, container)) {
    pushUnique(buckets.closed, buckets.closedSeen, target);
  }
}

function collectPlaceWalls(place: BuildInto, resolvedRoots: string[], buckets: WallBuckets): void {
  const overlaps = resolvedRoots.some((root) => isWithin(root, place.code) || isWithin(place.code, root));
  if (!overlaps) return;
  const gitPath = join(place.code, ".git");
  if (resolvedRoots.some((root) => isWithin(root, place.project))) {
    pushUnique(buckets.readOnly, buckets.readOnlySeen, gitPath);
    return;
  }
  addClosedIfStrictlyInside(place.project, place.code, buckets);
  addClosedIfStrictlyInside(turriDirOf(place.project), place.code, buckets);
  const activeSeal = sealsByCode.get(place.code);
  if (activeSeal) {
    for (const path of activeSeal) pushUnique(buckets.sealed, buckets.sealedSeen, path);
  } else {
    pushUnique(buckets.readOnly, buckets.readOnlySeen, gitPath);
  }
}

/**
 * What an agent working in these roots may not reach inside them: a `build-into:` folder's project - the mementos, the
 * config - and turri's own `.turri`, the records among it, each when it is inside the folder (`closed`), and the
 * folder's own `.git`, which it reads but never writes (`readOnly`): the person's repository is theirs. While the folder
 * is built again from scratch, its `.git` and its ignored build outputs are closed too (`sealed`): they hold the code
 * the pulse replaces.
 */
export function walledOff(roots: string[]): { closed: string[]; readOnly: string[]; sealed: string[] } {
  const resolvedRoots = roots.map((r) => resolve(r));
  const buckets: WallBuckets = {
    closed: [],
    readOnly: [],
    sealed: [],
    closedSeen: new Set<string>(),
    readOnlySeen: new Set<string>(),
    sealedSeen: new Set<string>(),
  };
  for (const place of placesByCode.values()) {
    collectPlaceWalls(place, resolvedRoots, buckets);
  }
  return { closed: buckets.closed, readOnly: buckets.readOnly, sealed: buckets.sealed };
}

/** What in a `build-into:` folder is not its code: the ***plain project in it, and the conformance tests' folder once chosen. */
export function notCodeIn(root: string): string[] {
  const place = placeOfCode(root);
  if (!place) return [];
  const result = [...walledOff([place.code]).closed];
  if (place.testsChosen) result.push(place.tests);
  return result;
}

function builtModulesIn(projectDir: string): string[] {
  const dir = join(projectDir, MODULES_DIR);
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return [];
  }
  const built: string[] = [];
  for (const entry of entries) {
    if (entry.startsWith(".")) continue;
    if (existsSync(join(dir, entry, "code"))) built.push(entry);
  }
  return built;
}

/**
 * Why a project's `build-into:` cannot be built - what `parse` and `doctor` say, and what refuses its pulses: a folder
 * named and not there, a base folder too (the folder built into is what the code starts from), or modules already built
 * in `plain_modules` (they start over first, never moved unasked). None when it can, or none is named.
 */
export function buildIntoProblem(projectDir: string): string | undefined {
  const place = buildIntoOf(projectDir);
  if (!place) return undefined;
  let cfg: ReturnType<typeof readProjectConfig>;
  try {
    cfg = readProjectConfig(place.project);
  } catch {
    return undefined;
  }
  const named = cfg.buildInto ?? place.code;
  if (!existsSync(place.code)) {
    return `the folder it builds into, ${named} (build-into:), is not there - nothing is built until it is`;
  }
  try {
    if (!statSync(place.code).isDirectory()) {
      return `the folder it builds into, ${named} (build-into:), is not a folder - nothing is built until it is`;
    }
  } catch {
    return `the folder it builds into, ${named} (build-into:), is not there - nothing is built until it is`;
  }
  if (cfg.baseFolder && !buildsIntoCapturedCodebase(place.project)) {
    return "build-into: and base-folder: are both set - the folder built into is what the code starts from, so take base-folder: out (it is ignored only when build-into: names the codebase capture-from: does)";
  }
  const built = builtModulesIn(place.project);
  if (built.length > 0) {
    const verb = built.length === 1 ? "is" : "are";
    return `${built.join(", ")} ${verb} built in ${MODULES_DIR}/, before build-into: was set - remove ${MODULES_DIR}/ to build into ${named} from the start`;
  }
  return undefined;
}
