import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, posix, relative, resolve } from "node:path";
import { readProjectConfig } from "../config.ts";
import { HISTORY_DIR, isWithin, MODULES_DIR, registerBuildInto, slashed } from "./paths.ts";

/**
 * Where a codebase's parts are: its code, its conformance tests, the records and working notes of each, and the history
 * that keeps them.
 *
 * By default a module is `plain_modules/<module>/`: `code/` and `tests/`, each holding its own record and notes, and
 * `.plaingit` beside them, whose work tree is the module's folder. Everything here derives that from a folder's own
 * path, as turri always has.
 *
 * With `build-into:` (docs/regenerating.md), the project's chains are built in one folder the person names - an
 * application, maybe, with the project's folder inside it. That folder is the code and nothing else: what turri keeps of
 * it is in the project, `.turri/build-into/` - the records and notes in `code/` and `tests/` there, under a history of
 * their own (`.plaingit`, as a module's), and the code's own history in `history/`, a git directory whose work tree is
 * the folder, never its `.git`. Such a folder is known once its project's config has been read (`buildIntoOf`), which
 * every chain resolved in the project does first (requires-chain.ts).
 */

/** A project's `build-into:` folder, and where turri keeps what it knows of it. */
export interface BuildInto {
  /** The folder the code is built in. */
  code: string;
  /** The project: the folder its config is in. */
  project: string;
  /** turri's own, in the project: `.turri/build-into`. */
  state: string;
  /** The conformance tests' folder in `code`, once chosen; until then, where their record is (`state/tests`). */
  tests: string;
  /** Whether the conformance tests' folder has been chosen. */
  testsChosen: boolean;
}

/** Where turri keeps what it knows of a `build-into:` folder, from the project's folder. */
export const BUILD_INTO_STATE = join(".turri", "build-into");

/** What the state folder records of the place: the conformance tests' folder, by path from the code folder. */
const PLACE_FILE = "place.json";

/** The `build-into:` folders known in this process, by their resolved path. */
const known = new Map<string, BuildInto>();

/** The `build-into:` folder of a project, as its config names it, and remembered as such; none when it names none. */
export function buildIntoOf(projectDir: string): BuildInto | undefined {
  const project = resolve(projectDir);
  let named: string | undefined;
  try {
    named = readProjectConfig(project).buildInto;
  } catch {
    return undefined;
  }
  if (named === undefined) return undefined;
  const code = resolve(project, named);
  const state = join(project, BUILD_INTO_STATE);
  const chosen = chosenTests(state, code);
  const place: BuildInto = { code, project, state, tests: chosen ?? join(state, "tests"), testsChosen: chosen !== undefined };
  known.set(code, place);
  registerBuildInto(code, project);
  ignoreTurriOutputs(project);
  return place;
}

/**
 * What the project's `.gitignore` holds in a project that builds into a folder: turri's `.turri/` - the project's own
 * skills apart - and the launches' `dist/`. The project sits in the person's application, under its repository, and
 * neither is the person's to commit.
 */
export const TURRI_OUTPUTS_IGNORE = ["/.turri/*", "!/.turri/skills/", "/dist/"];

/** Projects whose `.gitignore` was seen to this process. */
const ignoring = new Set<string>();

/**
 * See that a project that builds into a folder has `.turri/` and `dist/` in its own `.gitignore` - the project's, never
 * the application's: what it lacks is added, what is there kept.
 */
export function ignoreTurriOutputs(projectDir: string): void {
  const project = resolve(projectDir);
  if (ignoring.has(project)) return;
  ignoring.add(project);
  const file = join(project, ".gitignore");
  try {
    const current = existsSync(file) ? readFileSync(file, "utf8") : "";
    const lines = new Set(current.split(/\r?\n/).map((line) => line.trim()));
    const missing = TURRI_OUTPUTS_IGNORE.filter((line) => !lines.has(line));
    if (missing.length === 0) return;
    const header = current === "" ? "# turri's own: its state, the projects' skills apart, and what launches export\n" : current.endsWith("\n") ? "" : "\n";
    writeFileSync(file, `${current}${header}${missing.join("\n")}\n`);
  } catch {
    /* a project turri cannot write in is told so where it writes the rest */
  }
}

/** What the state folder records of a place: its conformance tests' folder, and the module its record was last built under. */
interface PlaceFile {
  /** The conformance tests' folder, by path from the code folder, `/`-separated. */
  tests?: string;
  /** The last module of the chain the code record was written for: its own functional specs are its. */
  top?: string;
}

function readPlaceFile(state: string): PlaceFile {
  try {
    const raw = JSON.parse(readFileSync(join(state, PLACE_FILE), "utf8")) as Record<string, unknown>;
    return { ...(typeof raw.tests === "string" && raw.tests.trim() !== "" ? { tests: raw.tests } : {}), ...(typeof raw.top === "string" && raw.top !== "" ? { top: raw.top } : {}) };
  } catch {
    return {};
  }
}

function writePlaceFile(state: string, file: PlaceFile): void {
  mkdirSync(state, { recursive: true });
  writeFileSync(join(state, PLACE_FILE), `${JSON.stringify(file, null, 2)}\n`);
}

/** The conformance tests' folder recorded for a place, when one is, inside its code folder. */
function chosenTests(state: string, code: string): string | undefined {
  const named = readPlaceFile(state).tests;
  if (named === undefined) return undefined;
  const tests = resolve(code, named);
  return isWithin(tests, code) && tests !== code ? tests : undefined;
}

/** The module a place's code record was written under - the last of the chain then - when it is known. */
export function recordedTop(place: BuildInto): string | undefined {
  return readPlaceFile(place.state).top;
}

/** Say which module a place's code record is written under now. */
export function recordTop(place: BuildInto, module: string): void {
  writePlaceFile(place.state, { ...readPlaceFile(place.state), top: module });
}

/** The `build-into:` place whose code folder `dir` is. */
export function placeOfCode(dir: string): BuildInto | undefined {
  return known.get(resolve(dir));
}

/** The `build-into:` place whose conformance tests' folder `dir` is - chosen or not yet. */
function placeOfTests(dir: string): BuildInto | undefined {
  const at = resolve(dir);
  for (const place of known.values()) if (place.tests === at) return place;
  return undefined;
}

/** The `build-into:` place `dir` is the code or the conformance tests of. */
export function placeOf(dir: string): BuildInto | undefined {
  return placeOfCode(dir) ?? placeOfTests(dir);
}

/**
 * Where the record and working notes of a code or tests folder are: in the folder itself, by default; a `build-into:`
 * folder's in turri's state - `code/`, `tests/` there.
 */
export function recordDirOf(dir: string): string {
  const code = placeOfCode(dir);
  if (code !== undefined) return join(code.state, "code");
  const tests = placeOfTests(dir);
  if (tests !== undefined) return join(tests.state, "tests");
  return dir;
}

/** The conformance tests' folder of a codebase, by its code folder: `tests/` beside `code/`, by default. */
export function testsDirOf(codeDir: string): string {
  return placeOfCode(codeDir)?.tests ?? join(dirname(codeDir), "tests");
}

/** A history: a git directory, the work tree it keeps, and the folder in it the work is in (`""`: all of it). */
export interface History {
  gitDir: string;
  workTree: string;
  /** The folder in the work tree, `/`-separated, a git pathspec; `""` for the whole work tree. */
  path: string;
  /** Kept out of it beyond what every history leaves out - a `build-into:` folder's project and `.git`, by pathspec. */
  excludes: string[];
}

/**
 * The history a code or tests folder is kept in. By default its module's, `.plaingit` beside it, the module's folder its
 * work tree. A `build-into:` folder's code and tests are in turri's own git directory there, the folder its work tree,
 * with the project's folder and the folder's own `.git` kept out.
 */
export function historyOf(dir: string): History {
  // Tests not given a folder yet are only their record, kept with the code's record: in that history.
  const tests = placeOfTests(dir);
  const place = placeOfCode(dir) ?? (tests?.testsChosen === true ? tests : undefined);
  if (place !== undefined) {
    const at = resolve(dir);
    return {
      gitDir: join(place.state, "history"),
      workTree: place.code,
      path: at === place.code ? "" : slashed(relative(place.code, at)),
      excludes: placeExcludes(place),
    };
  }
  const moduleDir = dirname(resolve(dir));
  // A place's records are kept in the state folder, beside what is not theirs: the code's own history, what the place
  // records of itself and whether a unit of work is under way - put back with the records, those would undo the code's.
  const records = [...known.values()].some((known) => known.state === moduleDir);
  return { gitDir: join(moduleDir, HISTORY_DIR), workTree: moduleDir, path: basename(dir), excludes: records ? ["/history/", `/${PLACE_FILE}`, `/${UNDER_WAY_FILE}`] : [] };
}

/** What a `build-into:` folder's history keeps out: the project's folder, when it is inside, and the folder's own `.git`. */
function placeExcludes(place: BuildInto): string[] {
  const out = ["/.git/"];
  if (isWithin(place.project, place.code) && place.project !== place.code) out.push(`/${slashed(relative(place.code, place.project))}/`);
  return out;
}

/** The histories a unit of work on `dir` writes: the folder's own, and its record's when that is kept apart. */
export function historiesOf(dir: string): History[] {
  const own = historyOf(dir);
  const record = historyOf(recordDirOf(dir));
  return record.gitDir === own.gitDir ? [own] : [own, record];
}

/** A file of the folder a history keeps, as a path in its work tree. */
export function inHistory(history: History, file: string): string {
  return history.path === "" ? file : posix.join(history.path, file);
}

/** The folder a history keeps, as a pathspec: `.` for the whole work tree. */
export function pathspecOf(history: History): string {
  return history.path === "" ? "." : history.path;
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
  return place !== undefined ? basename(place.code) : basename(dirname(resolve(dir)));
}

/**
 * A `build-into:` folder is the person's too: what turri's history does not hold of it may be theirs, not a run's left
 * behind. So a unit of work there says it is under way, in the state folder, until it lands or is undone - and only a
 * folder a unit was under way in when turri stopped is put back to its last commit; any other change is the person's,
 * committed as found.
 */
const UNDER_WAY_FILE = "work-under-way";

/** The place whose code history this is, when it is one. */
export function placeOfHistory(history: History): BuildInto | undefined {
  const place = placeOfCode(history.workTree);
  return place !== undefined && history.gitDir === join(place.state, "history") ? place : undefined;
}

/** Whether a unit of work was under way in a place - started, and neither landed nor undone. */
export function workUnderWay(place: BuildInto): boolean {
  return existsSync(join(place.state, UNDER_WAY_FILE));
}

/** Say a unit of work is under way in a place, or that none is. */
export function markUnderWay(place: BuildInto, underWay: boolean): void {
  const file = join(place.state, UNDER_WAY_FILE);
  if (underWay) {
    mkdirSync(place.state, { recursive: true });
    writeFileSync(file, `${new Date().toISOString()}\n`);
  } else rmSync(file, { force: true });
}

/**
 * The folder a codebase's history keeps, from its code folder: the module's folder by default (`code/` and `tests/` in
 * it); a `build-into:` folder itself. What a launch names a codebase by.
 */
export function codebaseDirOf(codeDir: string): string {
  return placeOfCode(codeDir) !== undefined ? resolve(codeDir) : dirname(resolve(codeDir));
}

/** The history of a codebase, by `codebaseDirOf`, and its code's folder in it as a pathspec (`""`: the whole work tree). */
export function codebaseHistoryOf(codebaseDir: string): History {
  if (placeOfCode(codebaseDir) !== undefined) return historyOf(codebaseDir);
  return { gitDir: join(codebaseDir, HISTORY_DIR), workTree: codebaseDir, path: "code", excludes: [] };
}

/** A commit's tree of a history's folder, as git names it: `<commit>:code`, or the commit's whole tree. */
export function treeAt(history: History, commit: string): string {
  return history.path === "" ? `${commit}^{tree}` : `${commit}:${history.path}`;
}

/** The `build-into:` place a path is in - its code folder or anything inside it, its tests and project included. */
export function placeContaining(dir: string): BuildInto | undefined {
  const at = resolve(dir);
  let found: BuildInto | undefined;
  for (const place of known.values()) if (isWithin(at, place.code) && (found === undefined || place.code.length > found.code.length)) found = place;
  return found;
}

/**
 * What an agent working in these roots may not reach inside them: a `build-into:` folder's project - the specs, the
 * config, turri's state - when it is inside the folder (`closed`), and the folder's own `.git`, which it reads but never
 * writes (`readOnly`): the person's repository is theirs.
 */
export function walledOff(roots: string[]): { closed: string[]; readOnly: string[] } {
  const closed = new Set<string>();
  const readOnly = new Set<string>();
  for (const place of known.values()) {
    if (!roots.some((root) => isWithin(resolve(root), place.code) || isWithin(place.code, resolve(root)))) continue;
    // An agent of the project's own - the sentinel, reading it whole - is not walled off from it.
    const ofProject = roots.some((root) => isWithin(resolve(root), place.project));
    if (!ofProject && isWithin(place.project, place.code) && place.project !== place.code) closed.add(place.project);
    readOnly.add(join(place.code, ".git"));
  }
  return { closed: [...closed], readOnly: [...readOnly] };
}

/** What in a `build-into:` folder is not its code: the ***plain project in it, and the conformance tests' folder once chosen. */
export function notCodeIn(root: string): string[] {
  const place = placeOfCode(root);
  if (place === undefined) return [];
  return [...walledOff([root]).closed, ...(place.testsChosen ? [place.tests] : [])];
}

/** Record where a place's conformance tests go, by path from its code folder: the place says so from now on. */
export function chooseTests(place: BuildInto, folder: string): string {
  writePlaceFile(place.state, { ...readPlaceFile(place.state), tests: slashed(folder) });
  const at = resolve(place.code, folder);
  place.tests = at;
  place.testsChosen = true;
  return at;
}

/**
 * Why a project's `build-into:` cannot be built - what `parse` and `doctor` say, and what refuses its pulses: a folder
 * named and not there, a base folder too (the folder built into is what the code starts from), or modules already built
 * in `plain_modules` (they start over first, never moved unasked). None when it can, or none is named.
 */
export function buildIntoProblem(projectDir: string): string | undefined {
  const place = buildIntoOf(projectDir);
  if (place === undefined) return undefined;
  let config;
  try {
    config = readProjectConfig(place.project);
  } catch {
    return undefined;
  }
  const named = config.buildInto ?? "";
  if (!existsSync(place.code) || !statSync(place.code).isDirectory()) return `the folder it builds into, ${named} (build-into:), is ${existsSync(place.code) ? "not a folder" : "not there"} - nothing is built until it is`;
  if (config.baseFolder !== undefined) return `build-into: and base-folder: are both set - the folder built into is what the code starts from, so take base-folder: out`;
  const modules = join(place.project, MODULES_DIR);
  const built = existsSync(modules) ? readdirSync(modules).filter((name) => !name.startsWith(".") && existsSync(join(modules, name, "code"))) : [];
  if (built.length > 0) return `${built.join(", ")} ${built.length === 1 ? "is" : "are"} built in ${MODULES_DIR}/, before build-into: was set - remove ${MODULES_DIR}/ to build into ${named} from the start`;
  return undefined;
}
