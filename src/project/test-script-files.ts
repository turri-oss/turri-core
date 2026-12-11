import { accessSync, constants, existsSync, readdirSync, statSync } from "node:fs";
import { basename, dirname, join, resolve, sep } from "node:path";
import { CONFIG_FILE, CONFIG_KEYS, configModuleFor, configModuleOf, configModulePinned, moduleConfigFile, moduleConfigFileIn, moduleConfigsOf, projectConfigFile, readProjectConfig } from "./config.ts";

/**
 * Finding a project's testing scripts (`run_unittests_*.sh`, `run_conformance_tests_*.sh`, `prepare_environment_*.sh`)
 * and checking toolchains on this machine's PATH - pure project and filesystem discovery, kept apart from running them.
 */

export type ScriptKind = "unit" | "conformance";

export interface TestScripts {
  /** `run_unittests_<lang>.sh <build>` */
  unit?: string;
  /** `run_conformance_tests_<lang>.sh <build> <conformance tests>` - the whole suite, at once. */
  conformance?: string;
  /**
   * `prepare_environment_<lang>.sh <build>` - optional: run on the build before every run of the
   * conformance testing script, which runs only once it passes. turri writes none; unattended, the script repair may fix one a pulse failed on (script-repair.ts).
   */
  prepare?: string;
  /** Why a script was not found where one was looked for: a name in config.turri.yaml, two in a folder. */
  notes?: Partial<Record<ScriptKind | "prepare", string>>;
  /** Conformance was turned off: the conformance testing script is not run, found or not. */
  conformanceOff?: boolean;
  /** What the config has them run on: the code in place (the default, unset), or a fresh copy of the code. */
  runOn?: "copy" | "in-place";
}

/**
 * The scripts, with the conformance testing script set aside because conformance was turned
 * off: no conformance tests are written or run - not even those already in the codebase - and
 * no agent is shown it.
 */
export function withoutConformance(scripts: TestScripts): TestScripts {
  const { conformance: _ignored, prepare: _alsoIgnored, ...rest } = scripts;
  return { ...rest, conformanceOff: true };
}

/** The names the skills give each script. Only a file by one of these names is ever run. */
const NAMES: Record<ScriptKind, RegExp> = {
  unit: /^run_unit_?tests[^/]*\.sh$/i,
  conformance: /^run_conformance_?tests[^/]*\.sh$/i,
};

export function scriptKind(name: string): ScriptKind | undefined {
  return (Object.keys(NAMES) as ScriptKind[]).find((kind) => NAMES[kind].test(basename(name)));
}

/** The name the prepare script has: `prepare_environment_<lang>.sh`. */
export const PREPARE_NAME = /^prepare_environment[^/]*\.sh$/i;

/** Whether a file is named as a testing script is - unit, conformance or prepare: none by another name is ever run. */
export function isTestingScriptName(path: string): boolean {
  return scriptKind(path) !== undefined || PREPARE_NAME.test(basename(path));
}

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

/** The key in the project's config.turri.yaml that names each script. */
const SCRIPT_KEYS: Record<ScriptKind, string> = {
  unit: CONFIG_KEYS.unittestsScript,
  conformance: CONFIG_KEYS.conformanceTestsScript,
};
export const SCRIPTS_DIR = "test_scripts";

/**
 * The project a build belongs to: the folder that holds its plain_modules. A build folder
 * elsewhere belongs to the folder of its spec.
 */
export function projectRootFor(plainFile: string, buildDir: string): string {
  const parts = resolve(buildDir).split(sep);
  const index = parts.lastIndexOf("plain_modules");
  return index > 0 ? parts.slice(0, index).join(sep) : dirname(resolve(plainFile));
}

/**
 * The one script of a kind in a folder, by the names the skills give them; two or more say which. What `claimed` holds -
 * the scripts other modules' own files name - is never one of them.
 */
function onlyScriptIn(dir: string, kind: ScriptKind | "prepare", claimed: Set<string> = new Set()): { path?: string; several?: string[] } {
  if (!existsSync(dir)) return {};
  const candidates = readdirSync(dir)
    .filter((name) => (kind === "prepare" ? PREPARE_NAME.test(name) : scriptKind(name) === kind) && isFile(join(dir, name)) && !claimed.has(resolve(dir, name)))
    .sort();
  if (candidates.length === 1) return { path: join(dir, candidates[0]!) };
  return candidates.length > 1 ? { several: candidates } : {};
}

/** The module whose config file builds a module, for finding its scripts - none when it cannot be told: the parse says why. */
function moduleOfSpec(plainFile: string): string | undefined {
  try {
    return configModuleFor(plainFile);
  } catch {
    return undefined;
  }
}

export function findTestScripts(root: string, plainFile?: string, _buildDir?: string): TestScripts {
  const found: TestScripts = {};
  const notes: Partial<Record<ScriptKind | "prepare", string>> = {};
  // The module's own file over the project's - the one pinned, else the one of the module asked about: its scripts.
  const own = configModulePinned() ? configModuleOf(root) : plainFile !== undefined ? moduleOfSpec(plainFile) : undefined;
  const config = readProjectConfig(root, own);
  const file = own !== undefined ? `${moduleConfigFileIn(root, own)} (over ${projectConfigFile(root)})` : projectConfigFile(root);
  // Modules with files of their own, none of them this one's: its scripts are likely named in theirs.
  const others = own === undefined ? moduleConfigsOf(root) : [];
  // What their files name is theirs: never this module's, found in a folder.
  const claimed = new Set(
    others.flatMap((each) => {
      const theirs = readProjectConfig(root, each);
      return [theirs.unittestsScript, theirs.conformanceTestsScript, theirs.prepareEnvironmentScript].flatMap((named) => (named !== undefined ? [resolve(root, named.trim())] : []));
    }),
  );
  // Where a script is named: the module's own file - or, where modules have their own, the one of the module that builds it.
  const nameIn =
    own !== undefined
      ? moduleConfigFileIn(root, own)
      : others.length > 0
        ? "the module's own config.turri.<module>.yaml"
        : `${CONFIG_FILE} - or the module's own config.turri.<module>.yaml`;
  if (config.testingScriptsRunOn !== undefined) found.runOn = config.testingScriptsRunOn;
  for (const kind of Object.keys(SCRIPT_KEYS) as ScriptKind[]) {
    const named = kind === "unit" ? config.unittestsScript : config.conformanceTestsScript;
    if (named !== undefined) {
      const path = resolve(root, named.trim());
      // Agents write in plain_modules: a script there could be changed by the work it judges.
      if (path.split(sep).includes("plain_modules")) {
        notes[kind] = `${file} names ${named.trim()} as the ${SCRIPT_KEYS[kind]}, inside plain_modules - where agents write, so it is not used.`;
      } else if (isFile(path)) {
        found[kind] = path;
        continue;
      } else {
        notes[kind] = `${file} names ${named.trim()} as the ${SCRIPT_KEYS[kind]}, and there is no such file.`;
      }
    }
    for (const dir of [root, join(root, SCRIPTS_DIR)]) {
      const { path, several } = onlyScriptIn(dir, kind, claimed);
      if (path !== undefined) {
        found[kind] = path;
        break;
      }
      if (several !== undefined && notes[kind] === undefined) {
        notes[kind] = `${dir === root ? "The project root" : `${SCRIPTS_DIR}/`} holds ${several.join(", ")} - name the one to use in ${nameIn}.`;
      }
    }
  }
  // Optional: found the same way, and nothing is missing without it.
  const prepareNamed = config.prepareEnvironmentScript;
  const preparePath = prepareNamed !== undefined ? resolve(root, prepareNamed.trim()) : undefined;
  if (preparePath !== undefined && preparePath.split(sep).includes("plain_modules")) {
    notes.prepare = `${file} names ${prepareNamed!.trim()} as the ${CONFIG_KEYS.prepareEnvironmentScript}, inside plain_modules - where agents write, so it is not used.`;
  } else if (preparePath !== undefined && isFile(preparePath)) {
    found.prepare = preparePath;
  } else {
    if (preparePath !== undefined) notes.prepare = `${file} names ${prepareNamed!.trim()} as the ${CONFIG_KEYS.prepareEnvironmentScript}, and there is no such file.`;
    for (const dir of [root, join(root, SCRIPTS_DIR)]) {
      const { path, several } = onlyScriptIn(dir, "prepare", claimed);
      if (path !== undefined) {
        found.prepare = path;
        break;
      }
      if (several !== undefined && notes.prepare === undefined) {
        notes.prepare = `${dir === root ? "The project root" : `${SCRIPTS_DIR}/`} holds ${several.join(", ")} - name the one to use in ${nameIn}, as ${CONFIG_KEYS.prepareEnvironmentScript}:.`;
      }
    }
  }
  // Modules with files of their own, none of them this one's: the note says which name a script, and where its own goes.
  if (others.length > 0) {
    for (const kind of Object.keys(SCRIPT_KEYS) as ScriptKind[]) {
      if (found[kind] !== undefined) continue;
      const named = others.flatMap((each) => {
        const script = kind === "unit" ? readProjectConfig(root, each).unittestsScript : readProjectConfig(root, each).conformanceTestsScript;
        return script !== undefined ? [`${moduleConfigFile(each)} names ${script.trim()}`] : [];
      });
      notes[kind] = [
        ...(notes[kind] !== undefined ? [notes[kind]] : []),
        `No module config file applies here, so ${CONFIG_FILE} alone is read - the modules' own are ${others.map(moduleConfigFile).join(", ")}${named.length > 0 ? `, and ${named.join("; ")}` : ""}. ` +
          "A module takes its own config.turri.<module>.yaml, else the one of a module it requires: name its scripts in its own file - in the chat, the settings tool with module.",
      ].join(" ");
    }
  }
  if (Object.keys(notes).length > 0) found.notes = notes;
  return found;
}

export const STATIC_CHECKS_FAILED = 80;

/** Whether a failed run of a testing script failed on its static checks alone: the tests passed. */
export function staticChecksOnly(run: { exitCode: number; timedOut?: boolean }): boolean {
  return run.exitCode === STATIC_CHECKS_FAILED && run.timedOut !== true;
}

const SKILL: Record<ScriptKind, { skill: string; file: string; what: string }> = {
  unit: { skill: "implement-unit-testing-script", file: "run_unittests", what: "unit testing script" },
  conformance: { skill: "implement-conformance-testing-script", file: "run_conformance_tests", what: "conformance testing script" },
};

/** The skill that writes a testing script of a kind, and what the script is called in words. */
export function testingScriptSkill(kind: ScriptKind): { skill: string; what: string } {
  return { skill: SKILL[kind].skill, what: SKILL[kind].what };
}

/** The kind of testing script a skill writes, by its name - one that writes none, undefined. */
export function scriptKindOfSkill(skill: string): ScriptKind | undefined {
  return (Object.keys(SKILL) as ScriptKind[]).find((kind) => SKILL[kind].skill === skill);
}

/** Raised before a build starts when the script that would decide it is done is missing. */
export class MissingTestScriptError extends Error {
  // Declared fields, not parameter properties: node's own type stripping cannot run those.
  readonly moduleName: string;
  readonly kind: ScriptKind;

  constructor(moduleName: string, kind: ScriptKind, note?: string) {
    const { skill, file, what } = SKILL[kind];
    super(
      [
        `Stopped before building ${moduleName}: it has no ${what}, so nothing can decide when its ${kind === "unit" ? "unit" : "conformance"} tests pass.`,
        ...(note !== undefined ? ["", note] : []),
        "",
        "What to change in the project:",
        `- Add one with the \`${skill}\` skill: it writes \`${SCRIPTS_DIR}/${file}_<language>.sh\`.`,
        `- It is looked for in \`${CONFIG_FILE}\` at the project root (\`${SCRIPT_KEYS[kind]}: <path>\`) - or the module's own`,
        `  \`config.turri.<module>.yaml\` beside it, or the one of a module it requires - then in the root,`,
        `  then in \`${SCRIPTS_DIR}/\` - one ${file}*.sh in either folder is used.`,
        "",
        "Then build again.",
      ].join("\n"),
    );
    this.name = "MissingTestScriptError";
    this.moduleName = moduleName;
    this.kind = kind;
  }
}

/** The scripts a build needs, or the error that stops it before it starts. */
export function requireTestScripts(
  moduleName: string,
  scripts: TestScripts,
  needs: { conformance: boolean },
): asserts scripts is TestScripts & { unit: string } {
  if (scripts.unit === undefined) throw new MissingTestScriptError(moduleName, "unit", scripts.notes?.unit);
  if (needs.conformance && scripts.conformance === undefined) {
    throw new MissingTestScriptError(moduleName, "conformance", scripts.notes?.conformance);
  }
}

/** A command `timeout` could not start, or a shell could not find - on a line of its own. */
const COULD_NOT_RUN = /^(?:[^:]*: )?failed to run command [‘'`"]?([\w.+-]+)[’'`"]?: No such file or directory$/;
const NOT_FOUND = /^(?:[^:]*: )?(?:line \d+: )?([\w.+-]+): command not found$/;

export function missingToolchain(run: { exitCode: number; output: string }): { command?: string } | undefined {
  if (run.exitCode === 0) return undefined;
  const lines = run.output.split("\n").map((line) => line.trim()).filter((line) => line !== "");
  const named = (line: string): string | undefined => COULD_NOT_RUN.exec(line)?.[1] ?? NOT_FOUND.exec(line)?.[1];
  if (run.exitCode === 69 || run.exitCode === 127) {
    for (let at = lines.length - 1; at >= 0; at -= 1) {
      const command = named(lines[at]!);
      if (command !== undefined) return { command };
    }
    return {};
  }
  const last = lines.at(-1);
  const command = last !== undefined ? named(last) : undefined;
  return command !== undefined ? { command } : undefined;
}

export function onThisMachine(command: string, env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): string | undefined {
  const windows = platform === "win32";
  const read = (name: string) => (windows ? env[Object.keys(env).find((key) => key.toUpperCase() === name) ?? name] : env[name]);
  const extensions = windows ? (read("PATHEXT") || ".COM;.EXE;.BAT;.CMD").split(";").filter(Boolean).map((ext) => ext.toLowerCase()) : [];
  const names = [...extensions.map((ext) => `${command}${ext}`), command];
  for (const dir of (read("PATH") ?? "").split(windows ? ";" : ":")) {
    if (dir === "") continue;
    for (const name of names) {
      const path = join(dir, name);
      try {
        accessSync(path, constants.X_OK);
      } catch {
        continue;
      }
      if (!isFolder(path)) return path;
    }
  }
  return undefined;
}

function isFolder(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}
