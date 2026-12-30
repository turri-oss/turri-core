// Project, module, state and scratch directory resolution.
// func-id: [project-paths, locate-state, prepare-scratch]
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { load as loadYaml } from "js-yaml";

/** A module's code record and its tests' - `code/.turri.json`, `tests/.turri.json` (records.ts). */
export const RECORD_FILE = ".turri.json";

/** Working notes: `code/.turri-notes.md`, `tests/.turri-notes.md` (notes.ts). */
export const NOTES_FILE = ".turri-notes.md";

/** What a codebase started from, when it started from a base folder (base-folder.ts): beside the code record, never code. */
export const BASE_RECORD_FILE = ".turri-base.json";

/** Where each functional spec's code is - the files its pulses changed, what each added (code-map.ts): beside the code record, never code. */
export const CODE_MAP_FILE = ".turri-codemap.json";

/** A `build-into:` folder's functional specs to take out before they are built again from scratch (code-map.ts): beside the code record. */
export const TAKE_OUT_FILE = ".turri-take-out.json";

/** A module's history, beside its `code/` and `tests/` (lineage.ts): a git directory not named `.git`, so the project's own repo does not take it for an embedded one. */
export const HISTORY_DIR = ".plaingit";

export const MODULES_DIR = "plain_modules";

/** turri's own folder in a project - or in the codebase a project builds into (`turriDirOf`). */
export const TURRI_DIR = ".turri";

/** Where the project keeps what a launch puts out: `dist/`, beside `plain_modules`. */
export const DIST_DIR = "dist";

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

const PROJECT_SETTINGS_PATTERN = /^config\..+\.yaml$/;
const ORIGINAL_IGNORE = "*\n";
const SKILLS_IGNORE = "*\n!skills/\n!skills/**\n";

const registeredBuildIntos = new Map<string, string>();
const buildIntoCache = new Map<string, { file: string; mtimeMs: number; target: string | undefined }>();
const migratedPairs = new Map<string, string>();

/**
 * Whether `path` is `root` or inside it, in this machine's paths: on Windows a path is not under `C:\\x` by starting
 * with `C:\\x/`, and one on another drive is outside whatever its text.
 */
export function isWithin(path: string, root: string): boolean {
  const rel = relative(resolve(root), resolve(path));
  return rel === "" || (!isAbsolute(rel) && rel !== ".." && !rel.startsWith(`..${sep}`));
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

/** A file name as shown to the person, relative to the project. */
export function projectFileName(path: string, projectDir: string): string {
  return slashed(relative(resolve(projectDir), resolve(path)));
}

/** Say a `build-into:` folder is built for `project` (place.ts, as a project's config is read). */
export function registerBuildInto(code: string, project: string): void {
  registeredBuildIntos.set(resolve(code), resolve(project));
}

function readBuildIntoTarget(resolvedProject: string): string | undefined {
  for (const name of ["config.turri.yaml", "config.yaml"]) {
    const file = join(resolvedProject, name);
    let mtimeMs: number;
    try {
      mtimeMs = statSync(file).mtimeMs;
    } catch {
      continue;
    }
    const cached = buildIntoCache.get(resolvedProject);
    if (cached && cached.file === name && cached.mtimeMs === mtimeMs) {
      return cached.target;
    }
    let target: string | undefined;
    try {
      const parsed = loadYaml(readFileSync(file, "utf8"));
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        const raw = (parsed as Record<string, unknown>)["build-into"];
        if (typeof raw === "string" && raw.trim().length > 0) {
          target = resolve(resolvedProject, raw.trim());
        }
      }
    } catch {
      target = undefined;
    }
    buildIntoCache.set(resolvedProject, { file: name, mtimeMs, target });
    return target;
  }
  buildIntoCache.delete(resolvedProject);
  return undefined;
}

function moveMissingEntries(source: string, dest: string): void {
  for (const entry of readdirSync(source)) {
    const to = join(dest, entry);
    if (!existsSync(to)) renameSync(join(source, entry), to);
  }
  const remaining = readdirSync(source);
  if (remaining.length === 0 || (remaining.length === 1 && remaining[0] === ".gitignore")) {
    rmSync(source, { recursive: true, force: true });
  }
}

function migrateStateDir(source: string, dest: string): string {
  if (existsSync(source)) {
    try {
      if (!existsSync(dest)) {
        renameSync(source, dest);
      } else {
        moveMissingEntries(source, dest);
      }
    } catch {
      // Stop silently on migration error.
    }
  }
  return existsSync(join(source, "build-into")) ? source : dest;
}

/**
 * A project's own `.turri`: what turri keeps of it - the ledger, the chats, the pulses' reports, the records of a
 * `build-into:` folder, the agents' homes and caches, the project's own skills. In the project; for a project inside the
 * folder it builds into - `plain/` in a codebase - at that folder's root instead, beside the person's `.git`. One an
 * earlier turri left in such a project is moved there as it is first asked for.
 */
export function turriDirOf(project: string): string {
  const resolved = resolve(project);
  const target = readBuildIntoTarget(resolved);
  if (target && target !== resolved && isWithin(resolved, target)) {
    const pairKey = `${resolved}\u0000${target}`;
    const existing = migratedPairs.get(pairKey);
    if (existing !== undefined) return existing;
    const chosen = migrateStateDir(join(resolved, TURRI_DIR), join(target, TURRI_DIR));
    migratedPairs.set(pairKey, chosen);
    return chosen;
  }
  return join(resolved, TURRI_DIR);
}

export function moduleDir(moduleName: string, cwd: string = process.cwd()): string {
  return join(cwd, MODULES_DIR, moduleName);
}

/** Implementation and unit tests: `plain_modules/<module>/code`. */
export function defaultBuildDir(moduleName: string, cwd: string = process.cwd()): string {
  return join(cwd, MODULES_DIR, moduleName, "code");
}

/** Whether a folder says it is a project: it holds a config file or `plain_modules/`. */
export function isProjectDir(dir: string): boolean {
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return false;
  }
  return entries.some((name) => name === MODULES_DIR || name === "config.yaml" || PROJECT_SETTINGS_PATTERN.test(name));
}

/**
 * The project a memento belongs to: the nearest folder, from the memento's own up, that holds a
 * `config.turri.yaml`, a module's `config.turri.<module>.yaml`, the `config.yaml` turri read before it had a file of
 * its own, or a `plain_modules` - where its code is built, its config read, its testing scripts found. Without any, the
 * memento's own folder. So `plain/hubspot.plain`, beside `plain/config.turri.yaml` and `plain/plain_modules`, is built there,
 * wherever turri was started;
 * mementos at the root of their project are built where they always were.
 */
export function projectDirOf(plainFile: string): string {
  const start = dirname(resolve(plainFile));
  let current = start;
  for (;;) {
    if (isProjectDir(current)) return current;
    const parent = dirname(current);
    if (parent === current) return start;
    current = parent;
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

function lastModulesSegment(dir: string): string | undefined {
  const resolved = resolve(dir);
  let current = resolved;
  for (;;) {
    if (current.endsWith(`${sep}${MODULES_DIR}`) || current === MODULES_DIR) return current;
    const parent = dirname(current);
    if (parent === current) return undefined;
    current = parent;
  }
}

function registeredProjectFor(dir: string): string | undefined {
  const resolved = resolve(dir);
  let bestCode: string | undefined;
  let bestProject: string | undefined;
  for (const [code, project] of registeredBuildIntos.entries()) {
    if (!isWithin(resolved, code)) continue;
    if (bestCode === undefined || code.length > bestCode.length) {
      bestCode = code;
      bestProject = project;
    }
  }
  return bestProject;
}

/**
 * The `plain_modules` a directory sits in: what holds every module's code and tests. A
 * directory outside one - a sandbox, an explicit `--build-dir` - is its own root, so this
 * never silently widens to a whole disk.
 */
export function modulesRootOf(dir: string): string {
  return lastModulesSegment(dir) ?? resolve(dir);
}

/**
 * `.turri` inside the modules root: what turri keeps beside the code - the package
 * caches, the modules' homes and temporary folders, the copies test runs happen in, the
 * outputs kept for read_output. Ignored by the project's history.
 */
export function modulesScratchDir(dir: string): string {
  const modulesPath = lastModulesSegment(dir);
  if (modulesPath) return join(modulesPath, TURRI_DIR);
  const registered = registeredProjectFor(dir);
  if (registered) return turriDirOf(registered);
  return join(resolve(dir), TURRI_DIR);
}

/** Make `path` inside the modules' scratch, which ignores itself. Returns `path`. */
export function ensureInModulesScratch(dir: string, path: string): string {
  return ensureInScratch(modulesScratchDir(dir), path);
}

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
  const modulesPath = lastModulesSegment(dir);
  if (modulesPath) return dirname(modulesPath);
  const registered = registeredProjectFor(dir);
  if (registered) return registered;
  return resolve(dir);
}

/**
 * The project's `.turri` (`turriDirOf`): the harness's own scratch space - copies to try things in,
 * saved agent sessions. Never part of the project's history, so it ignores itself - but for `skills/`, the
 * project's own skills.
 */
export function scratchDir(dir: string): string {
  const modulesPath = lastModulesSegment(dir);
  if (modulesPath) return turriDirOf(dirname(modulesPath));
  const registered = registeredProjectFor(dir);
  if (registered) return turriDirOf(registered);
  return turriDirOf(dirname(resolve(dir)));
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

/** Make `path`, inside a scratch dir, and see that the scratch dir ignores what is this machine's alone. Returns `path`. */
export function ensureInScratch(scratch: string, path: string): string {
  mkdirSync(scratch, { recursive: true });
  const ignorePath = join(scratch, ".gitignore");
  let writeIgnore = !existsSync(ignorePath);
  if (!writeIgnore) {
    try {
      const existing = readFileSync(ignorePath, "utf8");
      if (existing === ORIGINAL_IGNORE || existing === SKILLS_IGNORE) writeIgnore = true;
    } catch {
      writeIgnore = false;
    }
  }
  if (writeIgnore) writeFileSync(ignorePath, SCRATCH_IGNORE, "utf8");
  mkdirSync(path, { recursive: true });
  return path;
}

/** Where agent sessions are saved, so what an agent did can be read - and resumed - later. */
export function sessionsDir(project: string): string {
  const scratch = scratchDir(join(project, MODULES_DIR));
  return ensureInScratch(scratch, join(scratch, "sessions"));
}
