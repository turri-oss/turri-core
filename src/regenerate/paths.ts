import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { delimiter, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { load as loadYaml } from "js-yaml";

/** A module's code record and its tests' - `code/.turri.json`, `tests/.turri.json` (records.ts). */
export const RECORD_FILE = ".turri.json";
/** What a codebase started from, when it started from a base folder (base-folder.ts): beside the code record, never code. */
export const BASE_RECORD_FILE = ".turri-base.json";
/** Where each functional spec's code is - the files its pulses changed, what each added (code-map.ts): beside the code record, never code. */
export const CODE_MAP_FILE = ".turri-codemap.json";
/** A `build-into:` folder's functional specs to take out before they are built again from scratch (code-map.ts): beside the code record. */
export const TAKE_OUT_FILE = ".turri-take-out.json";
/** A module's history, beside its `code/` and `tests/` (lineage.ts): a git directory not named `.git`, so the project's own repo does not take it for an embedded one. */
export const HISTORY_DIR = ".plaingit";

/**
 * The ***plain standard library: import modules for generic pieces of software that ship with turri,
 * imported as `stdlib/backend/python-fastapi` - a reserved name (see plain/stdlib.ts).
 */
export const STDLIB_DIR = join(dirname(dirname(dirname(fileURLToPath(import.meta.url)))), "stdlib");

/**
 * Where a module's generated code and tests live.
 *
 * Everything a module produces sits under `plain_modules/<module>/`, next to the specs it
 * came from and inside the project's own repository: `code/` holds the implementation and
 * its unit tests, `tests/` the black-box conformance tests - of every functionality built so
 * far, the required modules' included, organised however suits them.
 * The build state is written into `code/`, so what a codebase contains travels with that
 * codebase instead of living in a scratch directory that can be cleared without anyone
 * noticing the specs and the code have drifted apart.
 */

/**
 * Whether `path` is `root` or inside it, in this machine's paths: on Windows a path is not under `C:\x` by starting
 * with `C:\x/`, and one on another drive is outside whatever its text.
 */
export function isWithin(path: string, root: string): boolean {
  const from = relative(root, path);
  return from === "" || (from !== ".." && !from.startsWith(`..${sep}`) && !isAbsolute(from));
}

/**
 * A path written with `/` on every machine. A relative one is a name, as git and ***plain write one: shown, compared or
 * put in a diff - a file of a codebase, a .plain file from the project. An absolute one is a path handed to bash, which
 * on Windows is Git Bash, whose tools may read a backslash as an escape: Windows and Git Bash both take `C:/Users`.
 * Opening a file in turri still goes through `join`.
 */
export function slashed(path: string): string {
  return sep === "/" ? path : path.split(sep).join("/");
}

export const MODULES_DIR = "plain_modules";

/**
 * The `build-into:` folders known in this process (place.ts), each with its project: a folder built into is no module of
 * `plain_modules`, yet its project and turri's scratch for it are the project's.
 */
const buildIntos = new Map<string, string>();

/** Say a `build-into:` folder is built for `project` (place.ts, as a project's config is read). */
export function registerBuildInto(code: string, project: string): void {
  buildIntos.set(resolve(code), resolve(project));
}

/** The project a `build-into:` folder - or a path in it - is built for; none outside every such folder. */
function buildIntoProjectOf(dir: string): string | undefined {
  const at = resolve(dir);
  let found: { code: string; project: string } | undefined;
  for (const [code, project] of buildIntos) if (isWithin(at, code) && (found === undefined || code.length > found.code.length)) found = { code, project };
  return found?.project;
}

/** turri's own folder in a project - or in the codebase a project builds into (`turriDirOf`). */
export const TURRI_DIR = ".turri";

/** What each config file said of `build-into:` as last read, by its path, with the time it was written then. */
const namedBuildIntos = new Map<string, { written: number; code: string | undefined }>();

/**
 * The folder a project builds into, resolved, as its config file names it (`build-into:`) - read here, beneath config.ts,
 * for where the project's `.turri` is; none when it names none.
 */
function namedBuildInto(project: string): string | undefined {
  const file = [join(project, "config.turri.yaml"), join(project, "config.yaml")].find((path) => existsSync(path));
  if (file === undefined) return undefined;
  let written: number;
  try {
    written = statSync(file).mtimeMs;
  } catch {
    return undefined;
  }
  const known = namedBuildIntos.get(file);
  if (known?.written === written) return known.code;
  let code: string | undefined;
  try {
    const value = (loadYaml(readFileSync(file, "utf8")) as Record<string, unknown> | null)?.["build-into"];
    code = typeof value === "string" && value.trim() !== "" ? resolve(project, value.trim()) : undefined;
  } catch {
    code = undefined;
  }
  namedBuildIntos.set(file, { written, code });
  return code;
}

/**
 * A project's own `.turri`: what turri keeps of it - the ledger, the chats, the pulses' reports, the records of a
 * `build-into:` folder, the agents' homes and caches, the project's own skills. In the project; for a project inside the
 * folder it builds into - `plain/` in a codebase - at that folder's root instead, beside the person's `.git`. One an
 * earlier turri left in such a project is moved there as it is first asked for.
 */
export function turriDirOf(project: string): string {
  const at = resolve(project);
  const code = namedBuildInto(at);
  if (code === undefined || code === at || !isWithin(at, code)) return join(at, TURRI_DIR);
  return movedToCodebase(at, code);
}

/** The `.turri` of each project inside its codebase, once looked for in the project: by project and codebase. */
const movedTurriDirs = new Map<string, string>();

/**
 * The codebase's `.turri` for a project inside it - with what the project's own `.turri` held moved into it first: whole
 * when the codebase has none, else what it lacks. What could not be moved keeps turri in the project: the records of what
 * was built are never left behind.
 */
function movedToCodebase(project: string, code: string): string {
  const key = `${project}\0${code}`;
  const known = movedTurriDirs.get(key);
  if (known !== undefined) return known;
  const from = join(project, TURRI_DIR);
  const to = join(code, TURRI_DIR);
  let dir = to;
  if (existsSync(from)) {
    try {
      if (!existsSync(to)) renameSync(from, to);
      else {
        for (const name of readdirSync(from)) if (!existsSync(join(to, name))) renameSync(join(from, name), join(to, name));
        if (readdirSync(from).every((name) => name === ".gitignore")) rmSync(from, { recursive: true, force: true });
      }
    } catch {
      /* what is left is looked at below */
    }
    if (existsSync(join(from, "build-into"))) dir = from;
  }
  movedTurriDirs.set(key, dir);
  return dir;
}

export function moduleDir(moduleName: string, cwd: string = process.cwd()): string {
  return join(cwd, MODULES_DIR, moduleName);
}

/** Implementation and unit tests: `plain_modules/<module>/code`. */
export function defaultBuildDir(moduleName: string, cwd: string = process.cwd()): string {
  return join(moduleDir(moduleName, cwd), "code");
}

/**
 * The directory every module's output hangs off, `plain_modules` by default.
 *
 * Callers override this to build somewhere else - a sandbox, a test fixture - and the
 * layout underneath it stays the same.
 */
/**
 * The project a spec belongs to: the nearest folder, from the spec's own up, that holds a
 * `config.turri.yaml`, a module's `config.turri.<module>.yaml`, the `config.yaml` turri read before it had a file of
 * its own, or a `plain_modules` - where its code is built, its config read, its testing scripts found. Without any, the
 * spec's own folder. So `plain/hubspot.plain`, beside `plain/config.turri.yaml` and `plain/plain_modules`, is built there,
 * wherever turri was started;
 * specs at the root of their project are built where they always were.
 */
export function projectDirOf(plainFile: string): string {
  const start = dirname(resolve(plainFile));
  for (let dir = start; ; dir = dirname(dir)) {
    if (isProjectDir(dir)) return dir;
    if (dirname(dir) === dir) return start;
  }
}

/** Whether a folder says it is a project: it holds a config file or `plain_modules/`. */
export function isProjectDir(dir: string): boolean {
  return existsSync(join(dir, "config.yaml")) || existsSync(join(dir, MODULES_DIR)) || hasModuleConfig(dir);
}

/** Whether a folder holds a config file - config.turri.yaml, a module's config.turri.<module>.yaml, or one in the old naming - which makes it a project too. */
function hasModuleConfig(dir: string): boolean {
  try {
    return readdirSync(dir).some((name) => /^config\..+\.yaml$/.test(name));
  } catch {
    return false;
  }
}

export function modulesRoot(cwd: string = process.cwd()): string {
  return join(cwd, MODULES_DIR);
}

export function buildDirUnder(root: string, moduleName: string): string {
  return join(root, moduleName, "code");
}

export function testsDirUnder(root: string, moduleName: string): string {
  return join(root, moduleName, "tests");
}

/**
 * The `plain_modules` a directory sits in: what holds every module's code and tests. A
 * directory outside one - a sandbox, an explicit `--build-dir` - is its own root, so this
 * never silently widens to a whole disk.
 */
export function modulesRootOf(dir: string): string {
  const parts = resolve(dir).split(sep);
  const index = parts.lastIndexOf(MODULES_DIR);
  return index === -1 ? resolve(dir) : parts.slice(0, index + 1).join(sep);
}

/**
 * `.turri` inside the modules root: what turri keeps beside the code - the package
 * caches, the modules' homes and temporary folders, the copies test runs happen in, the
 * outputs kept for read_output. Ignored by the project's history.
 */
export function modulesScratchDir(dir: string): string {
  // A `build-into:` folder is the person's: turri's scratch for it is its project's own.
  if (!resolve(dir).split(sep).includes(MODULES_DIR)) {
    const project = buildIntoProjectOf(dir);
    if (project !== undefined) return turriDirOf(project);
  }
  return join(modulesRootOf(dir), TURRI_DIR);
}

/** Make `path` inside the modules' scratch, which ignores itself. Returns `path`. */
export function ensureInModulesScratch(dir: string, path: string): string {
  return ensureInScratch(modulesScratchDir(dir), path);
}

/** Where the project keeps what a launch puts out: `dist/`, beside `plain_modules`. */
export const DIST_DIR = "dist";

/**
 * Where a person tries a module: `<project>/dist/<module>`, the module's code as its last commit has
 * it. Outside `plain_modules`, so no agent can reach it, and replaced whole by every launch.
 */
export function distDirFor(projectDir: string, moduleName: string): string {
  return join(projectDir, DIST_DIR, moduleName);
}

/**
 * The project a directory belongs to: the one `plain_modules` sits in, when the directory is
 * inside it; otherwise the directory's parent for a build folder, or the directory itself.
 */
export function projectRootOf(dir: string): string {
  const parts = resolve(dir).split(sep);
  const index = parts.lastIndexOf(MODULES_DIR);
  return index === -1 ? (buildIntoProjectOf(dir) ?? resolve(dir)) : parts.slice(0, index).join(sep);
}

/**
 * The project's `.turri` (`turriDirOf`): the harness's own scratch space - copies to try things in,
 * saved agent sessions. Never part of the project's history, so it ignores itself - but for `skills/`, the
 * project's own skills.
 */
export function scratchDir(dir: string): string {
  const parts = resolve(dir).split(sep);
  const index = parts.lastIndexOf(MODULES_DIR);
  const project = index === -1 ? (buildIntoProjectOf(dir) ?? dirname(resolve(dir))) : parts.slice(0, index).join(sep);
  return turriDirOf(project);
}

/**
 * Where a skill run keeps its state - the manifest an interrupted run resumes from, the evidence
 * each phase's gate is judged on: `.turri/runs/<skill>` in the project, beside the rest of
 * turri's scratch, ignored by the project's history like it.
 */
export function skillRunDir(cwd: string, skillName: string): string {
  const scratch = turriDirOf(cwd);
  return ensureInScratch(scratch, join(scratch, "runs", skillName));
}

/**
 * What the scratch dir's .gitignore says. What turri keeps for this machine alone - the ledger, sessions, caches, logs,
 * its own histories, a unit of work under way - is ignored. What is the project's work is not, so a clone of the
 * repository goes on where the work left off, on any machine: the project's own skills (skills.ts), written by hand,
 * and what turri knows of the code a `build-into:` folder holds - its records and working notes, `build-into/code` and
 * `build-into/tests`, and `build-into/place.json` (place.ts). The file itself is committed too, so every clone ignores
 * the same.
 */
export const SCRATCH_IGNORE = [
  "# turri's own folder. What it keeps for this machine alone - the ledger, sessions, caches, logs, its histories - is",
  "# ignored; what is the project's work is committed, so a clone goes on where the work left off: the project's own",
  "# skills, and the records and notes of the code a build-into: folder holds.",
  "*",
  "!.gitignore",
  "!skills/",
  "!skills/**",
  "!build-into/",
  "!build-into/place.json",
  "!build-into/code/",
  "!build-into/code/**",
  "!build-into/tests/",
  "!build-into/tests/**",
  "",
].join("\n");

/** What turri wrote in a scratch dir's .gitignore before: one found as it was is brought up to date. */
const EARLIER_SCRATCH_IGNORES = ["*\n", "*\n!skills/\n!skills/**\n"];

/** Make `path`, inside a scratch dir, and see that the scratch dir ignores what is this machine's alone. Returns `path`. */
export function ensureInScratch(scratch: string, path: string): string {
  mkdirSync(path, { recursive: true });
  const ignore = join(scratch, ".gitignore");
  // One turri wrote earlier is brought up to date; one the person changed is theirs.
  if (!existsSync(ignore) || EARLIER_SCRATCH_IGNORES.includes(readFileSync(ignore, "utf8"))) writeFileSync(ignore, SCRATCH_IGNORE);
  return path;
}

/** Where agent sessions are saved, so what an agent did can be read - and resumed - later. */
export function sessionsDir(project: string): string {
  const scratch = scratchDir(join(project, MODULES_DIR));
  return ensureInScratch(scratch, join(scratch, "sessions"));
}

/**
 * Template search order, matching file_utils.get_template_directories: the plain file's
 * own directory first, then a sibling `template/` directory if there is one (where a
 * project keeps its import modules), then anything passed in, then PLAIN_TEMPLATE_DIRS.
 * A `stdlib/...` import is not looked for in them: it is turri's (see plain/stdlib.ts).
 */
export function resolveTemplateDirs(plainFile: string, extra: string[] = []): string[] {
  const own = dirname(resolve(plainFile));
  const dirs = [own];

  const sibling = join(own, "template");
  if (existsSync(sibling)) dirs.push(sibling);

  dirs.push(...extra.map((dir) => resolve(dir)));

  const fromEnv = process.env.PLAIN_TEMPLATE_DIRS;
  if (fromEnv) dirs.push(...fromEnv.split(delimiter).filter(Boolean).map((dir) => resolve(dir)));

  return [...new Set(dirs)];
}
