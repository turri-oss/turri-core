// Testing script classification, discovery and requirement checks.
// func-id: [classify-testing-scripts, discover-testing-scripts, require-testing-scripts]
import { existsSync, readdirSync, statSync } from "node:fs";
import { basename, dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { CONFIG_FILE, moduleConfigFileIn, moduleConfigsOf, projectConfigFile } from "./config-files.ts";
import { configModuleFor, configModulePinned, pinnedConfigModule } from "./config-module.ts";
import { CONFIG_KEYS } from "./config-schema.ts";
import { readProjectConfig } from "./config.ts";
import { MODULES_DIR } from "./paths.ts";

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

const UNIT_PATTERN = /^run_unit_?tests[^/]*\.sh$/i;
const CONFORMANCE_PATTERN = /^run_conformance_?tests[^/]*\.sh$/i;

/** The name the prepare script has: `prepare_environment_<lang>.sh`. */
export const PREPARE_NAME = /^prepare_environment[^/]*\.sh$/i;

export const SCRIPTS_DIR = "test_scripts";
export const STATIC_CHECKS_FAILED = 80;

/**
 * The scripts, with the conformance testing script set aside because conformance was turned
 * off: no conformance tests are written or run - not even those already in the codebase - and
 * no agent is shown it.
 */
export function withoutConformance(scripts: TestScripts): TestScripts {
  const copy: TestScripts = { conformanceOff: true };
  if (scripts.unit !== undefined) copy.unit = scripts.unit;
  if (scripts.notes !== undefined) copy.notes = { ...scripts.notes };
  if (scripts.runOn !== undefined) copy.runOn = scripts.runOn;
  return copy;
}

export function scriptKind(name: string): ScriptKind | undefined {
  const base = basename(name);
  if (UNIT_PATTERN.test(base)) return "unit";
  if (CONFORMANCE_PATTERN.test(base)) return "conformance";
  return undefined;
}

/** Whether a file is named as a testing script is - unit, conformance or prepare: none by another name is ever run. */
export function isTestingScriptName(path: string): boolean {
  const base = basename(path);
  return scriptKind(base) !== undefined || PREPARE_NAME.test(base);
}

/**
 * The project a build belongs to: the folder that holds its plain_modules. A build folder
 * elsewhere belongs to the folder of its memento.
 */
export function projectRootFor(plainFile: string, buildDir: string): string {
  const parts = resolve(buildDir).split(sep);
  const idx = parts.lastIndexOf(MODULES_DIR);
  if (idx > 0) return parts.slice(0, idx).join(sep) || sep;
  return dirname(resolve(plainFile));
}

/** Whether a failed run of a testing script failed on its static checks alone: the tests passed. */
export function staticChecksOnly(run: { exitCode: number; timedOut?: boolean }): boolean {
  return run.exitCode === STATIC_CHECKS_FAILED && run.timedOut !== true;
}

/** The skill that writes a testing script of a kind, and what the script is called in words. */
export function testingScriptSkill(kind: ScriptKind): { skill: string; what: string } {
  return kind === "unit"
    ? { skill: "implement-unit-testing-script", what: "unit testing script" }
    : { skill: "implement-conformance-testing-script", what: "conformance testing script" };
}

/** The kind of testing script a skill writes, by its name - one that writes none, undefined. */
export function scriptKindOfSkill(skill: string): ScriptKind | undefined {
  if (skill === "implement-unit-testing-script") return "unit";
  if (skill === "implement-conformance-testing-script") return "conformance";
  return undefined;
}

/** Raised before a build starts when the script that would decide it is done is missing. */
export class MissingTestScriptError extends Error {
  readonly moduleName: string;
  readonly kind: ScriptKind;

  constructor(moduleName: string, kind: ScriptKind, note?: string) {
    const { skill, what } = testingScriptSkill(kind);
    const prefix = kind === "unit" ? "run_unittests" : "run_conformance_tests";
    const key = kind === "unit" ? CONFIG_KEYS.unittestsScript : CONFIG_KEYS.conformanceTestsScript;
    const lines = [
      `Stopped before building ${moduleName}: it has no ${what}, so nothing can decide when its ${kind} tests pass.`,
      ...(note ? ["", note] : []),
      "",
      "What to change in the project:",
      `- Add one with the \`${skill}\` skill: it writes \`${SCRIPTS_DIR}/${prefix}_<language>.sh\`.`,
      `- It is looked for in \`${CONFIG_FILE}\` at the project root (\`${key}: <path>\`) - or the module's own`,
      "  `config.turri.<module>.yaml` beside it, or the one of a base module - then in the root,",
      `  then in \`${SCRIPTS_DIR}/\` - one ${prefix}*.sh in either folder is used.`,
      "Then build again.",
    ];
    super(lines.join("\n"));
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
  if (scripts.unit === undefined) {
    throw new MissingTestScriptError(moduleName, "unit", scripts.notes?.unit);
  }
  if (needs.conformance && scripts.conformance === undefined) {
    throw new MissingTestScriptError(moduleName, "conformance", scripts.notes?.conformance);
  }
}

function insidePlainModules(root: string, absPath: string): boolean {
  const rel = relative(resolve(root), resolve(absPath));
  const target = isAbsolute(rel) ? resolve(absPath) : rel;
  return target.split(sep).includes(MODULES_DIR);
}

function isFileSafe(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

function resolveOwnerModule(root: string, plainFile: string | undefined): string | undefined {
  if (configModulePinned()) {
    const pinned = pinnedConfigModule();
    return pinned && moduleConfigsOf(root).includes(pinned) ? pinned : undefined;
  }
  if (!plainFile) return undefined;
  try {
    return configModuleFor(plainFile);
  } catch {
    return undefined;
  }
}

function claimedPathsByOtherModules(root: string, moduleNames: string[]): Set<string> {
  const claimed = new Set<string>();
  for (const mod of moduleNames) {
    const cfg = readProjectConfig(root, mod);
    for (const raw of [cfg.unittestsScript, cfg.conformanceTestsScript, cfg.prepareEnvironmentScript]) {
      const trimmed = raw?.trim();
      if (trimmed) claimed.add(resolve(root, trimmed));
    }
  }
  return claimed;
}

function listMatchingScripts(dir: string, matcher: (name: string) => boolean, claimed: Set<string>): string[] {
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return [];
  }
  const matched: string[] = [];
  for (const name of entries) {
    if (!matcher(name)) continue;
    const full = resolve(dir, name);
    if (claimed.has(full) || !isFileSafe(full)) continue;
    matched.push(name);
  }
  return matched.sort();
}

function checkExplicitScript(
  root: string,
  configured: string | undefined,
  label: string,
  settingsLabel: string,
  stopOnUnsafe: boolean,
): { done: boolean; path?: string; note?: string } {
  const trimmed = configured?.trim();
  if (!trimmed) return { done: false };
  const abs = resolve(root, trimmed);
  if (insidePlainModules(root, abs)) {
    const note = `${settingsLabel} names ${trimmed} as the ${label}, inside plain_modules - where agents write, so it is not used.`;
    return { done: stopOnUnsafe, note };
  }
  if (existsSync(abs) && isFileSafe(abs)) return { done: true, path: abs };
  return { done: false, note: `${settingsLabel} names ${trimmed} as the ${label}, and there is no such file.` };
}

function searchScriptDirs(
  options: { root: string; key: string; settingsLabel: string; matcher: (name: string) => boolean; claimed: Set<string> },
  initialNote: string | undefined,
): { path?: string; note?: string } {
  const { root, key, settingsLabel, matcher, claimed } = options;
  let note = initialNote;
  const searchDirs = [
    { dir: resolve(root), label: "The project root" },
    { dir: resolve(root, SCRIPTS_DIR), label: `${SCRIPTS_DIR}/` },
  ];
  for (const folder of searchDirs) {
    const matches = listMatchingScripts(folder.dir, matcher, claimed);
    if (matches.length === 1) {
      return note ? { path: resolve(folder.dir, matches[0]!), note } : { path: resolve(folder.dir, matches[0]!) };
    }
    if (matches.length > 1 && !note) {
      const suffix = key === CONFIG_KEYS.prepareEnvironmentScript ? "" : `, as ${key}:`;
      note = `${folder.label} holds ${matches.join(", ")} - name the one to use in ${settingsLabel}${suffix}.`;
    }
  }
  return note ? { note } : {};
}

function discoverOneScript(options: {
  root: string;
  configured: string | undefined;
  label: string;
  key: string;
  attributionLabel: string;
  adviceLabel: string;
  matcher: (name: string) => boolean;
  claimed: Set<string>;
  stopOnUnsafe: boolean;
}): { path?: string; note?: string } {
  const { root, configured, label, key, attributionLabel, adviceLabel, matcher, claimed, stopOnUnsafe } = options;
  const explicit = checkExplicitScript(root, configured, label, attributionLabel, stopOnUnsafe);
  if (explicit.done) return explicit.path ? { path: explicit.path } : explicit.note ? { note: explicit.note } : {};
  return searchScriptDirs({ root, key, settingsLabel: adviceLabel, matcher, claimed }, explicit.note);
}

function otherModulesHint(root: string, otherModules: string[], kind: ScriptKind): string {
  const projFile = projectConfigFile(root);
  const files = otherModules.map((m) => moduleConfigFileIn(root, m));
  const choices: string[] = [];
  for (const mod of otherModules) {
    const cfg = readProjectConfig(root, mod);
    const script = kind === "unit" ? cfg.unittestsScript : cfg.conformanceTestsScript;
    if (script) choices.push(`${moduleConfigFileIn(root, mod)} names ${script}`);
  }
  const extra = choices.length > 0 ? `, and ${choices.join("; ")}` : "";
  return `No module config file applies here, so ${projFile} alone is read - the modules' own are ${files.join(", ")}${extra}. A module takes its own config.turri.<module>.yaml, else the one of a base module: name its scripts in its own file - in the chat, the settings tool with module.`;
}

function appendMissingHint(
  notes: Partial<Record<ScriptKind | "prepare", string>>,
  kind: ScriptKind,
  foundPath: string | undefined,
  root: string,
  otherModules: string[],
): void {
  if (foundPath) return;
  const hint = otherModulesHint(root, otherModules, kind);
  const existing = notes[kind];
  notes[kind] = existing ? `${existing} ${hint}` : hint;
}

function collectScriptNotes(
  root: string,
  owner: string | undefined,
  otherModules: string[],
  discovered: {
    unit: { path?: string; note?: string };
    conformance: { path?: string; note?: string };
    prepare: { path?: string; note?: string };
  },
): Partial<Record<ScriptKind | "prepare", string>> {
  const notes: Partial<Record<ScriptKind | "prepare", string>> = {};
  if (discovered.unit.note) notes.unit = discovered.unit.note;
  if (discovered.conformance.note) notes.conformance = discovered.conformance.note;
  if (discovered.prepare.note) notes.prepare = discovered.prepare.note;
  if (!owner && otherModules.length > 0) {
    appendMissingHint(notes, "unit", discovered.unit.path, root, otherModules);
    appendMissingHint(notes, "conformance", discovered.conformance.path, root, otherModules);
  }
  return notes;
}

function buildTestScriptsResult(
  discovered: {
    unit: { path?: string; note?: string };
    conformance: { path?: string; note?: string };
    prepare: { path?: string; note?: string };
  },
  notes: Partial<Record<ScriptKind | "prepare", string>>,
  runOn: "copy" | "in-place" | undefined,
): TestScripts {
  const result: TestScripts = {};
  if (discovered.unit.path !== undefined) result.unit = discovered.unit.path;
  if (discovered.conformance.path !== undefined) result.conformance = discovered.conformance.path;
  if (discovered.prepare.path !== undefined) result.prepare = discovered.prepare.path;
  if (Object.keys(notes).length > 0) result.notes = notes;
  if (runOn !== undefined) result.runOn = runOn;
  return result;
}

export function findTestScripts(root: string, plainFile?: string, _buildDir?: string): TestScripts {
  const owner = resolveOwnerModule(root, plainFile);
  const cfg = readProjectConfig(root, owner);
  const otherModules = owner ? [] : moduleConfigsOf(root);
  const claimed = owner ? new Set<string>() : claimedPathsByOtherModules(root, otherModules);

  const projFile = projectConfigFile(root);
  const attributionLabel = owner ? `${moduleConfigFileIn(root, owner)} (over ${projFile})` : projFile;
  const adviceLabel = owner ? attributionLabel : `${projFile} - or the module's own config.turri.<module>.yaml`;

  const discovered = {
    unit: discoverOneScript({
      root,
      configured: cfg.unittestsScript,
      label: "unit testing script",
      key: CONFIG_KEYS.unittestsScript,
      attributionLabel,
      adviceLabel,
      matcher: (n) => scriptKind(n) === "unit",
      claimed,
      stopOnUnsafe: false,
    }),
    conformance: discoverOneScript({
      root,
      configured: cfg.conformanceTestsScript,
      label: "conformance testing script",
      key: CONFIG_KEYS.conformanceTestsScript,
      attributionLabel,
      adviceLabel,
      matcher: (n) => scriptKind(n) === "conformance",
      claimed,
      stopOnUnsafe: false,
    }),
    prepare: discoverOneScript({
      root,
      configured: cfg.prepareEnvironmentScript,
      label: "prepare script",
      key: CONFIG_KEYS.prepareEnvironmentScript,
      attributionLabel,
      adviceLabel,
      matcher: (n) => PREPARE_NAME.test(n),
      claimed,
      stopOnUnsafe: true,
    }),
  };

  const notes = collectScriptNotes(root, owner, otherModules, discovered);
  return buildTestScriptsResult(discovered, notes, cfg.testingScriptsRunOn);
}
