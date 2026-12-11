import { randomUUID } from "node:crypto";
import { accessSync, constants, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, posix, relative, resolve, sep } from "node:path";
import { commandTimeoutMs, CONFIG_FILE, CONFIG_KEYS, configModuleFor, configModuleOf, configModulePinned, moduleConfigFile, moduleConfigFileIn, moduleConfigsOf, projectConfigFile, readProjectConfig } from "../config.ts";
import { reportActivity, reportLogNote, reportNote } from "./activity.ts";
import { record, signatureHash } from "./ledger.ts";
import { ensureInModulesScratch, isWithin, modulesScratchDir, slashed } from "./paths.ts";
import { defineTool } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { renderPrompt } from "../prompts.ts";
import { keepTestOutput, listFiles, shownTestOutput, type TestRun } from "./testing.ts";
import { digestFiles } from "./codebase.ts";
import { NOTES_FILE } from "./notes.ts";
import { buildIntoOf, placeOfCode } from "./place.ts";
import { runCommand } from "./shell.ts";

/**
 * The project's testing scripts, and the harness's runs of them.
 *
 * An agent runs whatever it likes while it works. Whether the work is done is decided by the
 * project's own scripts - the ones the `implement-unit-testing-script` and
 * `implement-conformance-testing-script` skills write into `test_scripts/` and link from the spec -
 * run by the harness, never by the agent. The same script, the same way, every time: done is a
 * decision the project made, not one an agent makes about its own work.
 *
 * The scripts live beside the specs, outside `plain_modules`, so no agent can reach them. The harness's runs and the
 * agents' run_unit_tests and run_conformance_tests are the only ways they are ever run. They are the person's: they run
 * on this machine as the person would run them - unfenced, in the person's own environment (turri's model provider
 * keys left out) - through the host runner (shell.ts), which gives them a time limit and a stop. What they run on is the
 * project's choice (`testing-scripts-run-on:` in its config):
 *
 * - `in-place`, the default: the project's own script at its own path, from the project, on the real build and tests
 *   folders - so a script that finds things from its own path (a host codebase it merges the code into) finds them.
 * - `copy`: a fresh copy of the code, staged in the project's scratch with the script copied beside it - build output
 *   stays out of the code, two modules testing at once never share a folder, and nothing a test writes reaches the
 *   code.
 *
 * A copy is named for its module and the run: the scripts work in `/tmp/<lang>_<basename of the build>`, and every
 * module's build is called `code`.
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

/**
 * The project's testing scripts, looked for in this order:
 *
 * 1. `config.turri.yaml` at the project root, with the module's own `config.turri.<module>.yaml` over it - or the one of a
 *    module it requires (`configModuleFor`) -
 *    `unittests-script:` and `conformance-tests-script:`, paths from the root;
 * 2. the project root itself - the one `run_unittests*.sh` / `run_conformance_tests*.sh` there;
 * 3. `test_scripts/` - the one of each there.
 *
 * The prepare script - `prepare-environment-script:`, else the one `prepare_environment*.sh` - is looked for the same
 * way, and is optional: without one, the conformance testing script runs alone.
 *
 * A folder holding two of a kind does not say which is meant: it is skipped, and noted, so the
 * error that stops the build can say to name one in config.turri.yaml.
 *
 * Where modules have config files of their own and none applies to this one, a script one of those files names is that
 * module's - of its stack - and never found in a folder for this one: a frontend is not tested with the backend's script.
 */
export function findTestScripts(root: string, plainFile?: string, buildDir?: string): TestScripts {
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

/**
 * The exit code a testing script ends with when the tests passed and only its static checks - the formatter in check
 * mode, the linter, the type checker - did not. Every other failure is the script's own exit code. The harness tells the
 * two apart: a unit run says it was the static checks, and a conformance run says its tests' findings are what is left,
 * so the conformance agent fixes the tests rather than look for a failure in the code.
 */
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

/**
 * The scripts that decide an agent's work, in its prompt - only those that will be run on it: a
 * conformance testing script an agent's work is never judged by is left out. The whole script,
 * read from the project as it is now.
 */
export function withTestingScripts(prompt: string, scripts: TestScripts, kinds: ScriptKind[], root: string): string {
  const used = kinds.filter((kind) => scripts[kind] !== undefined);
  if (used.length === 0) return prompt;
  // A name for the agent, whose shell is bash - Git Bash on Windows - written with `/` on every OS.
  const named = (path: string) => (path !== root && isWithin(path, root) ? slashed(relative(root, path)) : basename(path));
  const script = (kind: string, path: string) => `<script kind="${kind}" path="${named(path)}">\n${readFileSync(path, "utf8").trimEnd()}\n</script>`;
  // The prepare script runs before the conformance testing script: shown with it, before it.
  const prepare = used.includes("conformance") ? scripts.prepare : undefined;
  const rendered = used.flatMap((kind) => [
    ...(kind === "conformance" && prepare !== undefined ? [script("prepare environment", prepare)] : []),
    script(kind === "unit" ? "unit tests" : "conformance tests", scripts[kind]!),
  ]);

  const tools = used.map((kind) => (kind === "unit" ? "run_unit_tests" : "run_conformance_tests")).join(" and ");
  const inPlace = (scripts.runOn ?? readProjectConfig(root).testingScriptsRunOn) !== "copy";
  const buildInto = buildIntoOf(root) !== undefined;
  return renderPrompt("regenerate/test-scripts", {
    scripts: rendered.join("\n\n"),
    one: used.length === 1,
    inPlace,
    buildInto,
    runs: used
      .map((kind) => (kind === "unit" ? renderPrompt("regenerate/test-scripts-run-unit") : renderPrompt("regenerate/test-scripts-run-conformance", { prepare: prepare !== undefined })))
      .join(", "),
    tools,
    staticChecksFailed: String(STATIC_CHECKS_FAILED),
    prompt,
  });
}

export interface ScriptRun {
  /** How the run is shown: the script's name, as the project calls it. */
  command: string;
  exitCode: number;
  output: string;
  /** Stopped by the time limit: counted as failed. */
  timedOut?: boolean;
  /** The time limit it ran under. */
  timeoutMs: number;
  /** How long it ran, from start to end - or to the limit that stopped it. */
  elapsedMs?: number;
  /** Where the whole output is, when it was too long to be shown whole. */
  log?: string;
  /** What an agent that read the whole of it said failed and why - for whoever fixes it. */
}

/**
 * Where one script run is staged - in the project's scratch, and new for every run: the scripts
 * work in /tmp/<lang>_<basename of the build>, so the build is named for the module and this run
 * too, and no two runs - two modules testing at once - share that folder.
 */
function stagingFor(buildDir: string): { root: string; build: string; tests: string } {
  const key = randomUUID().slice(0, 12);
  const root = join(modulesScratchDir(buildDir), "scripts", key);
  return { root, build: join(root, `${basename(dirname(resolve(buildDir)))}-${key}`), tests: join(root, "tests") };
}

/** The code, copied for a run; how many files. */
function stageBuild(buildDir: string, target: string): number {
  // There even when the build is empty: the scripts cd into it.
  mkdirSync(target, { recursive: true });
  const files = listFiles(buildDir);
  for (const file of files) {
    mkdirSync(dirname(join(target, file)), { recursive: true });
    copyFileSync(join(buildDir, file), join(target, file));
  }
  return files.length;
}

/** Every functionality's tests in one folder. A name already taken is renamed, never overwritten. */
function stageTests(testsDirs: string[], target: string): number {
  mkdirSync(target, { recursive: true });
  const taken = new Set<string>();
  testsDirs.forEach((dir, index) => {
    if (!existsSync(dir)) return;
    for (const file of listFiles(dir)) {
      let name = file;
      if (taken.has(name)) {
        const renamed = `${index + 1}_${basename(file)}`;
        name = posix.dirname(file) === "." ? renamed : posix.join(posix.dirname(file), renamed);
      }
      taken.add(name);
      mkdirSync(dirname(join(target, name)), { recursive: true });
      copyFileSync(join(dir, file), join(target, name));
    }
  });
  return taken.size;
}

/** What the project calls a script: its path from the spec's folder when it is under it - a name, with `/` on every OS. */
function shown(script: string): string {
  const parent = dirname(dirname(script));
  return isWithin(script, parent) ? slashed(relative(parent, script)) : basename(script);
}

/** For tests: a shorter limit than the project's. Unset, a test run has the project's command time limit (`command-timeout`). */
let scriptTimeoutMs: number | undefined;

/** For tests: a shorter limit than two minutes. */
export function setScriptTimeoutForTests(ms: number | undefined): void {
  scriptTimeoutMs = ms;
}

/**
 * The project a build belongs to - the folder above its `plain_modules`, or the project that builds into it, where the
 * testing scripts' own paths start - and whether they run on the code in place (the default), rather than on a fresh
 * copy (`testing-scripts-run-on: copy`). In place, a `build-into:` folder's scripts run directly on the application
 * folder, reusing its installed dependencies and build caches; on a copy (`testing-scripts-run-on: copy`), the copy
 * leaves out what is not its code - the ***plain project and the conformance tests folder (`listFiles`).
 */
/** Whether the testing scripts run on the code in `buildDir` itself, not on a copy of it. */
export function scriptsRunInPlace(buildDir: string): boolean {
  return projectOfBuild(buildDir).inPlace;
}

function projectOfBuild(buildDir: string): { root: string; inPlace: boolean } {
  const place = placeOfCode(buildDir);
  if (place !== undefined) {
    return { root: place.project, inPlace: readProjectConfig(place.project, configModuleOf(place.project)).testingScriptsRunOn !== "copy" };
  }
  const parts = resolve(buildDir).split(sep);
  const index = parts.lastIndexOf("plain_modules");
  const root = index > 0 ? parts.slice(0, index).join(sep) : dirname(resolve(buildDir));
  // The module's own file decides, when it says.
  return { root, inPlace: readProjectConfig(root, configModuleOf(root)).testingScriptsRunOn !== "copy" };
}

/** The model providers' keys, kept out of what runs on this machine: the tests are agents' code. */
const PROVIDER_KEY = /^(ANTHROPIC|OPENAI|AZURE_OPENAI|GEMINI|GOOGLE|GOOGLE_GENERATIVE_AI|MISTRAL|GROQ|XAI|OPENROUTER|DEEPSEEK|CEREBRAS|TOGETHER|FIREWORKS)_API_KEY$|^AWS_BEARER_TOKEN_BEDROCK$/;

/** The environment a testing script runs in: the person's own, but for turri's model providers' keys. */
function scriptEnv(): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(process.env).filter(([key]) => !PROVIDER_KEY.test(key)));
}

/**
 * A testing script run on this machine - `bash <script> <args>` from `cwd`, through the host runner: a process group of
 * its own, so the time limit and a stopped job end it and all it started. `named`: the path the script names itself by
 * in its output, shown as the project's script.
 */
async function runScript(cwd: string, script: string, args: string[], logDir: string, options: { limitMs?: number; named?: string; mutated?: boolean } = {}): Promise<ScriptRun> {
  // How long a test run may take: the project's command time limit (`command-timeout`). Over it, the run counts as failed.
  const timeoutMs = options.limitMs ?? scriptTimeoutMs ?? commandTimeoutMs(projectOfBuild(logDir).root);
  const started = Date.now();
  // Where and how it runs, for the log: how it ended is what the activity says.
  reportLogNote(`  ▶ ${shown(script)} on this machine, ${options.named !== undefined ? "on a fresh copy of the code" : `in place, from ${cwd}`} (limit ${Math.round(timeoutMs / 1000)}s)`);
  const { exitCode, output, timedOut } = await runCommand(scriptCommand(options.named ?? script, args), {
    cwd,
    env: scriptEnv(),
    timeoutMs,
    timeoutNote: (ms) => `\n[stopped after ${Math.round(ms / 1000)}s, the time limit for a test run: counted as failed]`,
  });
  const took = ((Date.now() - started) / 1000).toFixed(1);
  reportActivity(
    timedOut === true
      ? `  ✗ ${shown(script)} did not finish in ${Math.round(timeoutMs / 1000)}s - stopped, counted as failed`
      : `  ${exitCode === 0 ? "✓" : "✗"} ${shown(script)} exited ${exitCode} after ${took}s`,
  );
  // The copy's path, where the script names itself, reads as the project's script - as bash was handed it, with /, too.
  const text = options.named !== undefined ? output.split(options.named).join(shown(script)).split(slashed(options.named)).join(shown(script)) : output;
  const noted = withScriptLineNote(text, script);
  // Its failures, counts and end are what the agent is shown; the whole is kept, a read_output away.
  const log = keepTestOutput(logDir, basename(script), noted);
  const run: ScriptRun = {
    command: shown(script),
    exitCode: timedOut === true ? 124 : exitCode,
    output: shownTestOutput(noted, log),
    timedOut: timedOut === true,
    timeoutMs,
    elapsedMs: Date.now() - started,
    ...(log !== undefined ? { log } : {}),
  };
  record({
    kind: "script.run",
    script: basename(script),
    exit: run.exitCode,
    ms: run.elapsedMs!,
    timedOut: run.timedOut === true,
    inPlace: options.named === undefined,
    // On code changed for the run - can_it_fail's bug: failing is what it is for.
    ...(options.mutated === true ? { mutated: true } : {}),
    ...(run.exitCode !== 0 ? { signature: signatureHash(failureSignature(run)) } : {}),
  });
  return run;
}

/** What bash says when a line of the script itself cannot run: a command or file that is not there, or not runnable. */
const OWN_LINE_FAILURE = /: (No such file or directory|command not found|Permission denied)$/;

/** The script lines already told to the person, by script, line and error - once each, in this process. */
const toldScriptLines = new Set<string>();

/**
 * A run's output, with a note at its top when a line of the script itself fails where it runs - a macOS-only
 * `/usr/libexec/java_home` in a Linux sandbox. The agent is told it is the person's script, not its code, so it does not
 * go looking for what the line names; the person is told once, in the job's log.
 */
function withScriptLineNote(output: string, script: string): string {
  const name = basename(script);
  const prefix = new RegExp(`^(?:.*[/\\\\])?${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}: line (\\d+): (.+)$`);
  const failures = output
    .split("\n")
    .map((line) => prefix.exec(line))
    .filter((found): found is RegExpExecArray => found !== null && OWN_LINE_FAILURE.test(found[2]!));
  if (failures.length === 0) return output;
  const notes = failures.map(([, line, error]) => {
    const key = `${script}\n${line}\n${error}`;
    if (!toldScriptLines.has(key)) {
      toldScriptLines.add(key);
      reportNote(`  ⚠ line ${line} of ${name} fails where it runs - \`${error}\`: the script is yours to fix; the agents are told it is not theirs`);
    }
    return renderPrompt("regenerate/test-scripts-own-line", { line: line!, name, error: error! });
  });
  return `${[...new Set(notes)].join("\n")}\n\n${output}`;
}

/**
 * The command a testing script runs by: `bash <script> <args>`, every path quoted and written with `/`. On Windows bash is
 * Git Bash, whose tools may read a backslash as an escape - GNU tar reads the `\a` of `C:\Users\anton` as a bell - while
 * Windows and Git Bash both take `C:/Users/anton`.
 */
export function scriptCommand(script: string, args: string[]): string {
  return `bash ${[script, ...args].map((path) => quote(slashed(path))).join(" ")}`;
}

/** A path, quoted for bash. */
function quote(path: string): string {
  return `'${path.replace(/'/g, "'\\''")}'`;
}

/** A testing script run on a fresh copy of the code: the project's script copied fresh into the staging folder, beside it. */
async function runOnCopy(stagingRoot: string, script: string, args: string[], logDir: string, limitMs?: number, mutated?: boolean): Promise<ScriptRun> {
  const copy = join(stagingRoot, basename(script));
  writeFileSync(copy, readFileSync(script));
  return runScript(stagingRoot, script, args, logDir, { named: copy, ...(limitMs !== undefined ? { limitMs } : {}), ...(mutated === true ? { mutated } : {}) });
}

/**
 * The harness's run of the unit testing script on the code as it is now - and run_unit_tests'.
 *
 * On this machine, on the code in place, or - `testing-scripts-run-on: copy` - on a fresh copy of the code
 * (see the top of this file). This and runConformanceScript are the only ways the testing
 * scripts are ever run.
 */
export async function runUnitScript(buildDir: string, script: string): Promise<ScriptRun> {
  return runOnCode(buildDir, script, "unit testing script");
}

/** How long the last passing run of a script on a codebase took, by codebase and script. */
const lastPassing = new Map<string, number>();

/** How long the last passing run of `script` on the code in `buildDir` took, in this process - undefined before one has. */
export function lastPassingMs(buildDir: string, script: string): number | undefined {
  return lastPassing.get(`${resolve(buildDir)}\n${script}`);
}

/** A change to one code file for a run: the file, relative to the code folder, and the text it holds for the run. */
export interface CodeChange {
  file: string;
  text: string;
}

/** Files changed in place for a run under way, and what each held: put back however the run ends - the process exiting too. */
const changedInPlace = new Map<string, Buffer>();
let restoreOnExit = false;

function putBack(path: string): void {
  const original = changedInPlace.get(path);
  if (original === undefined) return;
  writeFileSync(path, original);
  changedInPlace.delete(path);
}

/**
 * `run` with `change` made to the code itself, and undone once it ends - passed, failed, timed out, thrown, or the process
 * exiting. Killed outright, the change is left: the next unit of work starts from the last commit (lineage.ts startWork).
 */
async function withChangeInPlace<T>(buildDir: string, change: CodeChange, run: () => Promise<T>): Promise<T> {
  const path = resolve(buildDir, change.file);
  if (changedInPlace.has(path)) throw new Error(`${change.file} is being changed for another run already.`);
  if (!restoreOnExit) {
    restoreOnExit = true;
    process.once("exit", () => {
      for (const changed of [...changedInPlace.keys()]) putBack(changed);
    });
  }
  changedInPlace.set(path, readFileSync(path));
  try {
    writeFileSync(path, change.text);
    return await run();
  } finally {
    putBack(path);
  }
}

/**
 * A script that takes the code folder - the unit testing script - run where the testing scripts run. `change`: one file
 * as it is for this run - made to the fresh copy, or, in place, to the code itself and undone once the run ends.
 */
export async function runOnCode(
  buildDir: string,
  script: string,
  what: string,
  change?: CodeChange,
  /** A time limit of its own, in place of a test run's. */
  limitMs?: number,
): Promise<ScriptRun> {
  const project = projectOfBuild(buildDir);
  const passed = (run: ScriptRun, started: number) => {
    if (change === undefined && run.exitCode === 0) lastPassing.set(`${resolve(buildDir)}\n${script}`, Date.now() - started);
    return run;
  };
  if (project.inPlace) {
    const inPlace = () => runScript(project.root, script, [resolve(buildDir)], buildDir, { ...(limitMs !== undefined ? { limitMs } : {}), ...(change !== undefined ? { mutated: true } : {}) });
    const started = Date.now();
    if (change === undefined) return passed(await inPlace(), started);
    reportActivity(`  changing ${change.file} in place for the ${what} - put back once it has run`);
    return withChangeInPlace(buildDir, change, inPlace);
  }
  const staging = stagingFor(buildDir);
  rmSync(staging.root, { recursive: true, force: true });
  ensureInModulesScratch(buildDir, staging.root);
  try {
    reportActivity(`  copying ${stageBuild(buildDir, staging.build)} files of the code for the ${what}`);
    if (change !== undefined) writeFileSync(join(staging.build, change.file), change.text);
    const started = Date.now();
    return passed(await runOnCopy(staging.root, script, [staging.build], buildDir, limitMs, change !== undefined), started);
  } finally {
    rmSync(staging.root, { recursive: true, force: true });
  }
}

/**
 * The harness's run of the conformance testing script - and run_conformance_tests': the code, and
 * the codebase's whole conformance suite - every functionality's tests, and those carried up from
 * the modules below - in one folder, run at once. As runUnitScript runs: on a copy of the code staged beside the tests,
 * or in place.
 */
export async function runConformanceScript(buildDir: string, testsDirs: string[], scripts: TestScripts): Promise<ScriptRun> {
  if (scripts.conformance === undefined) throw new Error("No conformance testing script to run.");
  const project = projectOfBuild(buildDir);
  if (project.inPlace && testsDirs.length === 1) {
    const build = resolve(buildDir);
    const tests = resolve(testsDirs[0]!);
    // The environment first, on the same build the conformance tests get: the conformance testing script runs only once it passes.
    const prepared = scripts.prepare !== undefined ? await runScript(project.root, scripts.prepare, [build], buildDir) : undefined;
    if (prepared !== undefined && prepared.exitCode !== 0) return preparationFailed(prepared, scripts.conformance);
    return withPrepared(await runScript(project.root, scripts.conformance, [build, tests], buildDir), prepared);
  }
  const staging = stagingFor(buildDir);
  rmSync(staging.root, { recursive: true, force: true });
  ensureInModulesScratch(buildDir, staging.root);
  try {
    if (project.inPlace) {
      const build = resolve(buildDir);
      stageTests(testsDirs, staging.tests);
      const prepared = scripts.prepare !== undefined ? await runScript(project.root, scripts.prepare, [build], buildDir) : undefined;
      if (prepared !== undefined && prepared.exitCode !== 0) return preparationFailed(prepared, scripts.conformance);
      return withPrepared(await runScript(project.root, scripts.conformance, [build, staging.tests], buildDir), prepared);
    }
    const code = stageBuild(buildDir, staging.build);
    const count = stageTests(testsDirs, staging.tests);
    reportActivity(`  copying ${code} files of the code and the whole conformance suite (${count} files) for the conformance testing script`);
    const prepared = scripts.prepare !== undefined ? await runOnCopy(staging.root, scripts.prepare, [staging.build], buildDir) : undefined;
    if (prepared !== undefined && prepared.exitCode !== 0) return preparationFailed(prepared, scripts.conformance);
    return withPrepared(await runOnCopy(staging.root, scripts.conformance, [staging.build, staging.tests], buildDir), prepared);
  } finally {
    rmSync(staging.root, { recursive: true, force: true });
  }
}

/** A prepare script that failed: the run, said to be the preparation's - the conformance tests were not run. */
function preparationFailed(prepared: ScriptRun, conformance: string): ScriptRun {
  return {
    ...prepared,
    output: `${prepared.command} - the project's prepare script, run on the build before ${shown(conformance)} - exited ${prepared.exitCode}, so the conformance tests were not run.\n\n${prepared.output}`,
  };
}

/** A conformance run, with a line at its top saying the prepare script ran first and passed. */
function withPrepared(run: ScriptRun, prepared: ScriptRun | undefined): ScriptRun {
  return prepared === undefined ? run : { ...run, output: `${prepared.command} prepared the build first, and passed.\n\n${run.output}` };
}

/**
 * `run_unit_tests` / `run_conformance_tests`: the agent's final check before it finishes - the
 * project's testing script, run exactly as the harness will run it to decide whether the work is
 * done. It takes no command. Everything else - one test, one file, another configuration, while
 * the agent works - is what bash is for.
 */
export function createScriptTool(options: {
  kind: ScriptKind;
  script: string | undefined;
  run: () => Promise<ScriptRun>;
  runs: TestRun[];
  onRun?: (command: string, exitCode: number) => void;
  /** Watches the agent's runs for a loop: told once, then its turn is ended. */
  watch?: LoopWatch;
}) {
  const unit = options.kind === "unit";
  const name = unit ? "run_unit_tests" : "run_conformance_tests";
  const script = options.script !== undefined ? basename(options.script) : "the project's script";
  return defineTool({
    name,
    label: unit ? "Run unit tests" : "Run conformance tests",
    description: unit
      ? `Final check before you finish: run the project's unit testing script, ${script}, ` +
        "on the code as it is now - exactly as the harness runs it to decide whether this is done. It takes no command. To " +
        "run one test, one file, or the tests any other way while you work, use bash."
      : `Run the project's conformance testing script, ${script}, on the code with the whole conformance suite - ` +
        "exactly as the harness runs it to decide whether this is done. It takes no command. Run one test or file any " +
        "other way with bash while you work; this is the run that counts, and the final check before you finish.",
    promptSnippet: `${name}: the final check - the project's ${unit ? "unit" : "conformance"} testing script, as the harness runs it`,
    parameters: Type.Object({}),
    async execute() {
      const run = await options.run();
      options.runs.push({ command: run.command, exitCode: run.exitCode });
      options.onRun?.(run.command, run.exitCode);
      const text =
        run.timedOut === true
          ? timedOutFailure(run, unit ? "unit testing" : "conformance testing").replace("The harness ran", "You ran")
          : `${run.command} exited ${run.exitCode}\n\n${run.output}`;
      const loop = options.watch?.see(run);
      return {
        content: [{ type: "text" as const, text: loop === undefined ? text : `${text}\n\n${loopNotice(loop)}` }],
        details: { command: run.command, exitCode: run.exitCode, ...(loop !== undefined ? { loop } : {}) },
        // Going round in circles a second time: its turn ends here, and the harness takes it from there.
        ...(loop === "stop" ? { terminate: true } : {}),
      };
    },
  });
}

/** How many of the agent's own runs failing the same way, one after another, are a loop. */
export const LOOP_RUNS = 6;

/**
 * The agent's own test runs, watched for a loop: an agent stuck on a failure tends to try the same few changes in turn -
 * three signatures of a stand-in function, say - running the tests after each, dozens of times in one turn, and never
 * reads what would tell it the cause. Two things say it is circling: the folders it works in back exactly as they were at an
 * earlier failing run (its notes aside), or LOOP_RUNS failing runs in a row the same way. The first time, it is told
 * so with the run; the second, its turn is ended, and `stuck` says so until the harness has dealt with it. A passing
 * run clears it all.
 */
export interface LoopWatch {
  /** A run of the agent's: undefined, or "warn" the first time it is circling, "stop" the second. */
  see(run: ScriptRun): "warn" | "stop" | undefined;
  /** It was stopped for going round in circles, and the harness has not dealt with it yet. */
  readonly stuck: boolean;
  /** How many failing runs since its last passing one. */
  readonly failing: number;
  /** Dealt with: it starts counting again - the states it has failed in still remembered. */
  reset(): void;
}

export function createLoopWatch(...dirs: string[]): LoopWatch {
  /** The folders the agent works in - the code, and the conformance agent's tests - at each failing run, as a digest of their files. */
  const failedStates = new Set<string>();
  let strikes = 0;
  let stuck = false;
  let failing = 0;
  let last: string | undefined;
  let streak = 0;
  const stateOf = () =>
    dirs
      .map((dir, index) =>
        [...digestFiles(dir)]
          .filter(([file]) => file !== NOTES_FILE && !file.endsWith(`/${NOTES_FILE}`))
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([file, digest]) => `${index} ${file} ${digest}`)
          .join("\n"),
      )
      .join("\n");
  return {
    see(run) {
      if (run.exitCode === 0 && run.timedOut !== true) {
        failedStates.clear();
        strikes = 0;
        stuck = false;
        failing = 0;
        last = undefined;
        streak = 0;
        return undefined;
      }
      failing += 1;
      const state = stateOf();
      const signature = failureSignature(run);
      streak = signature === last ? streak + 1 : 1;
      last = signature;
      const revisited = failedStates.has(state);
      failedStates.add(state);
      if (!revisited && streak < LOOP_RUNS) return undefined;
      streak = 0;
      strikes += 1;
      if (strikes === 1) return "warn";
      stuck = true;
      return "stop";
    },
    get stuck() {
      return stuck;
    },
    get failing() {
      return failing;
    },
    reset() {
      strikes = 0;
      stuck = false;
      streak = 0;
      last = undefined;
    },
  };
}

/** What the agent is told with a run when it is going round in circles. */
function loopNotice(loop: "warn" | "stop"): string {
  return renderPrompt("regenerate/test-scripts-going-round", { stop: loop === "stop" });
}

/**
 * How long a run took against its time limit, in a line: for whoever judges it or works out its cause - so a run that
 * ended on its own is never taken for one the limit stopped, nor the other way.
 */
export function runTiming(run: Pick<ScriptRun, "exitCode" | "timedOut" | "timeoutMs" | "elapsedMs">): string {
  const seconds = (ms: number) => `${(ms / 1000).toFixed(1)}s`;
  return renderPrompt("regenerate/test-scripts-timing", {
    timedOut: run.timedOut === true,
    timed: run.elapsedMs !== undefined,
    elapsed: seconds(run.elapsedMs ?? run.timeoutMs),
    limit: seconds(run.timeoutMs),
    exitCode: String(run.exitCode),
  });
}

/** A run the time limit stopped: failed, and what most often keeps a test run from ending. */
function timedOutFailure(run: ScriptRun, what: string): string {
  return renderPrompt("regenerate/test-scripts-timed-out", { what, command: run.command, limit: String(Math.round(run.timeoutMs / 1000)), output: run.output.trimEnd() });
}

/** A command `timeout` could not start, or a shell could not find - on a line of its own. */
const COULD_NOT_RUN = /^(?:[^:]*: )?failed to run command [‘'`"]?([\w.+-]+)[’'`"]?: No such file or directory$/;
const NOT_FOUND = /^(?:[^:]*: )?(?:line \d+: )?([\w.+-]+): command not found$/;

/**
 * What a failed run says is not installed where it ran - the command, when its output names it - or undefined when
 * the run failed for another reason. A missing command is the cause only on evidence that it ended the run: exit 69,
 * the testing scripts' own way to say a toolchain is missing, or 127, what a shell or `timeout` gives for a command it
 * could not find - else a command not found on the last line the run printed, nothing having run after it. Earlier in
 * the output it is a warning, not the failure: a shell profile's, an optional tool probed for, a fallback taken - and a
 * run that failed for its own reasons is the agent's to fix, not a stop for the person.
 */
export function missingToolchain(run: Pick<ScriptRun, "exitCode" | "output">): { command?: string } | undefined {
  if (run.exitCode === 0) return undefined;
  const lines = run.output.split("\n").map((line) => line.trim()).filter((line) => line !== "");
  const named = (line: string): string | undefined => COULD_NOT_RUN.exec(line)?.[1] ?? NOT_FOUND.exec(line)?.[1];
  if (run.exitCode === 69 || run.exitCode === 127) {
    // The command is the last one named: the one the run stopped on.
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

/**
 * Where `command` is on this machine's PATH - `env`'s, by default turri's own - or undefined when it is not there. On
 * Windows a program is a file with one of PATHEXT's extensions (`uv` is `uv.exe`), or a script Git Bash runs by its
 * shebang, and the variables' names are in any case (`Path`); elsewhere it is the executable file of that name.
 */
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

/** Whether a path is a folder. A Windows app execution alias - the Store's `python.exe` - runs, and cannot be stat'ed. */
function isFolder(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

/** What a failed script run means, for the agent that has to fix it. */
export function scriptFailure(run: ScriptRun, what: string): string {
  if (run.timedOut === true) return timedOutFailure(run, what);
  const missing = missingToolchain(run);
  const unit = what === "unit testing";
  return renderPrompt("regenerate/test-scripts-failure", {
    what,
    command: run.command,
    exitCode: String(run.exitCode),
    staticOnly: missing === undefined && staticChecksOnly(run),
    staticChecksFailed: String(STATIC_CHECKS_FAILED),
    output: run.output.trimEnd(),
    missing: missing !== undefined,
    needs: missing?.command !== undefined ? `\`${missing.command}\`` : "the toolchain it needs",
    // How a failure is fixed: the conformance agent fixes whichever is wrong - a test that misreads the specification, or the code.
    unitTests: unit,
    fixesCode: unit,
    fixesTests: false,
    runTool: unit ? "run_unit_tests" : "run_conformance_tests",
  });
}

/** How many rounds running the same failure, taken the same way, is nothing changing. */
export const STUCK_ROUNDS = 3;

/**
 * A failing run, as a fingerprint: the lines that say what went wrong, without what changes from run
 * to run - numbers, times, paths, ids. Two runs failing the same way have the same one.
 */
export function failureSignature(run: ScriptRun): string {
  if (run.timedOut === true) return "the run did not finish in the time limit";
  const lines = run.output.split("\n").map((line) => line.trim()).filter((line) => line !== "");
  const telling = lines.filter((line) => /error|exception|fail|refused|timed out|cannot|unable|not found|denied/i.test(line));
  const normal = (line: string) =>
    line
      // Colour codes, and ids a service makes up for each response - a request's UUID, a correlation id in hex.
      .replace(/\x1B\[[0-9;]*m/g, "")
      .replace(/\/[^\s:'"]+/g, "<path>")
      .replace(/\b[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\b/gi, "<id>")
      .replace(/\b(?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{4,}\b/gi, "<id>")
      .replace(/\b[0-9a-f]{8,}\b/gi, "<id>")
      .replace(/\d+(\.\d+)?/g, "<n>")
      .replace(/\s+/g, " ");
  return [...new Set((telling.length > 0 ? telling : lines.slice(-20)).map(normal))].slice(0, 30).join("\n");
}

/** The module whose config file builds a module, for finding its scripts - none when it cannot be told: the parse says why. */
function moduleOfSpec(plainFile: string): string | undefined {
  try {
    return configModuleFor(plainFile);
  } catch {
    return undefined;
  }
}
