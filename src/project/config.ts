import { join, resolve, relative, isAbsolute } from "node:path";
import { projectDirOf } from "./paths.ts";
import { formatModelChoice, projectModels, inheritModel, joinModels } from "./config-models.ts";
import { configModuleOf, configModuleFor } from "./config-module.ts";
import { type ProjectConfig, CONFIG_KEYS } from "./config-schema.ts";
import { renameOldKeys, projectConfigFile, moduleConfigFileIn, globalConfigFile } from "./config-files.ts";
import { readConfigFile } from "./config-read.ts";

/**
 * Resolve a project's settings: global defaults, the project, its selected module, then session overrides.
 * File discovery and migration live in config-files, selection in config-module, YAML parsing in config-read,
 * role inheritance in config-models and diagnostics in config-diagnostics. See docs/config.md for the settings.
 */

/**
 * What a skill run from the command line runs on: the project's harness model, as a skill in the chat runs on the
 * chat's - or its coding model, for a skill that names it (`metadata.model: coding`) - undefined, and pi's default,
 * when the project names none.
 */
export function skillModel(root: string, role: "harness" | "coding" = "harness"): string | undefined {
  return formatModelChoice(projectModels(readProjectConfig(root, configModuleOf(root)))[role]);
}

/**
 * The project's config - with a module's own file over it, when one is named - or nothing of it when there is no file or it does
 * not parse.
 */
export function readProjectConfig(root: string, module?: string): ProjectConfig {
  return withSessionOverrides(root, readLayeredConfig(root, module));
}

// A module cannot move the project, change its chat or alter limits shared by all modules.
const PROJECT_ONLY = new Set<keyof ProjectConfig>([
  "module",
  "buildInto",
  "captureFrom",
  "harnessModel",
  "parallelJobs",
  "rulesOff",
  "compactAt",
  "ledgerKeep",
  "debug",
  "cacheKeep",
]);

function joinToolchains(base: string[] | undefined, own: string[] | undefined) {
  return base && own ? [...new Set([...base, ...own])] : (own ?? base);
}

function readLayeredConfig(root: string, module?: string): ProjectConfig {
  // A key turri has renamed, renamed in the files as they are first read.
  renameOldKeys(root);
  // The person's global config under the project's: the project's file overrides any key of it.
  const project = overGlobal(readConfigFile(join(root, projectConfigFile(root))));
  if (module === undefined) return project;
  const own = readConfigFile(join(root, moduleConfigFileIn(root, module)));
  const merged: ProjectConfig = { ...project };
  for (const key of Object.keys(CONFIG_KEYS) as Array<keyof ProjectConfig>) {
    if (PROJECT_ONLY.has(key) || key === "toolchains" || key === "agentEnv" || own[key] === undefined) continue;
    (merged as Record<string, unknown>)[key] = own[key];
  }
  merged.agentEnv = joinAgentEnv(project.agentEnv, own.agentEnv);
  merged.toolchains = joinToolchains(project.toolchains, own.toolchains);
  merged.codingModel = inheritModel(own.codingModel, project.codingModel);
  merged.judgeModel = inheritModel(own.judgeModel, project.judgeModel);
  merged.models = joinModels(project.models, own.models);
  if (own.experimental) merged.experimental = { ...project.experimental, ...own.experimental };
  return withoutUndefined(merged);
}

/**
 * A project's config over the person's global one, key by key: the project's value wherever it has one, the global's
 * where it has none. `models:` entries join, the project's winning a role; `agent-env` and `toolchains` add up; a global
 * `module`, `build-into` or `capture-from` is never read - a module, where its code is and what it is captured from are a project's.
 */
function overGlobal(project: ProjectConfig): ProjectConfig {
  const global = readConfigFile(globalConfigFile());
  delete global.module;
  delete global.buildInto;
  delete global.captureFrom;
  if (Object.keys(withoutUndefined(global)).length === 0) return project;
  const merged: ProjectConfig = { ...withoutUndefined(global), ...withoutUndefined(project) };
  merged.agentEnv = joinAgentEnv(global.agentEnv, project.agentEnv);
  merged.toolchains = joinToolchains(global.toolchains, project.toolchains);
  merged.codingModel = inheritModel(project.codingModel, global.codingModel);
  merged.judgeModel = inheritModel(project.judgeModel, global.judgeModel);
  merged.models = joinModels(global.models, project.models, { chat: true });
  if (global.experimental) merged.experimental = { ...global.experimental, ...project.experimental };
  return withoutUndefined(merged);
}

/** Seconds a command may run when no setting says. */
export const DEFAULT_COMMAND_TIMEOUT_S = 120;

/**
 * How long a command may run in a project before it is stopped, in milliseconds: `TURRI_COMMAND_TIMEOUT` in turri's
 * environment, else `command-timeout` - the module's own file, the project's, the person's global config - else 120
 * seconds. With no project, the environment's or the global config's.
 */
export function commandTimeoutMs(root?: string): number {
  const fromEnv = Number(process.env.TURRI_COMMAND_TIMEOUT);
  if (process.env.TURRI_COMMAND_TIMEOUT?.trim() && Number.isFinite(fromEnv) && fromEnv > 0) return fromEnv * 1000;
  const seconds = root !== undefined ? readProjectConfig(root, configModuleOf(root)).commandTimeout : readConfigFile(globalConfigFile()).commandTimeout;
  return (seconds ?? DEFAULT_COMMAND_TIMEOUT_S) * 1000;
}

/**
 * A session's own values for config keys - a front end's `--harness-model`, `--coding-model`, `--judge-model`,
 * `--review`, `--mutation-testing` - read in its project as if config.turri.yaml had them: each takes its key's value and
 * keeps its place in the order, so a `models:` entry still wins over `harness-model`, `coding-model` or `judge-model`.
 * No config file is edited. Set by the session as it opens and cleared as it closes; a key the person sets with
 * /settings drops the session's value for it.
 */
export type ConfigOverrides = Partial<
  Pick<
    ProjectConfig,
    "harnessModel" | "codingModel" | "judgeModel" | "review" | "mutationTesting" | "debug" | "captureConformance" | "pulseMode" | "experimental"
  >
>;

/** The open sessions' overrides, by their project's folder. */
const sessionOverrides = new Map<string, ConfigOverrides>();

/** Megabytes of package caches a project keeps when `cache-keep:` does not say. */
export const DEFAULT_CACHE_KEEP_MB = 4096;

/**
 * Whether turri keeps what it writes for a person debugging it, in this project: TURRI_DEBUG - `--debug` sets it, and
 * `0` or `false` turns it off - else the project's `debug:`. Off by default.
 */
export function debugMode(project: string): boolean {
  const said = process.env.TURRI_DEBUG?.trim().toLowerCase();
  if (said !== undefined && said !== "") return said !== "0" && said !== "false";
  try {
    return readProjectConfig(project).debug === true;
  } catch {
    return false;
  }
}

/** The session's overrides in `project` - undefined to clear them. */
export function setConfigOverrides(project: string, overrides: ConfigOverrides | undefined): void {
  const key = resolve(project);
  const given = Object.fromEntries(Object.entries(overrides ?? {}).filter(([, value]) => value !== undefined)) as ConfigOverrides;
  if (Object.keys(given).length === 0) sessionOverrides.delete(key);
  else sessionOverrides.set(key, given);
}

/** The folder of the open session whose project holds `folder`, if one does. */
function sessionProjectOf(folder: string): string | undefined {
  const at = resolve(folder);
  for (const project of sessionOverrides.keys()) {
    const from = relative(project, at);
    if (from === "" || (!from.startsWith("..") && !isAbsolute(from))) return project;
  }
  return undefined;
}

/** The overrides that hold in `folder`: its project's session's, when one is open there or above it. */
export function configOverrides(folder: string): ConfigOverrides {
  const project = sessionProjectOf(folder);
  return project !== undefined ? sessionOverrides.get(project)! : {};
}

/** The session's value for one key dropped, in the project holding `folder` - the person set the key itself. */
export function dropConfigOverride(folder: string, key: keyof ConfigOverrides, experiment?: keyof NonNullable<ProjectConfig["experimental"]>): void {
  const project = sessionProjectOf(folder);
  if (project === undefined) return;
  const { [key]: _dropped, ...rest } = sessionOverrides.get(project)!;
  if (experiment) {
    const remaining = { ...sessionOverrides.get(project)?.experimental };
    delete remaining[experiment];
    if (Object.keys(remaining).length) return setConfigOverrides(project, { ...rest, experimental: remaining });
  }
  setConfigOverrides(project, rest);
}

/** `--review <value>`, `--mutation-testing <value>`: the config's own, true or false. Undefined for anything else. */
export function booleanOption(value: string): boolean | undefined {
  const word = value.trim().toLowerCase();
  return word === "true" ? true : word === "false" ? false : undefined;
}

/** The config with the session's overrides in place of the keys they name. */
export function withSessionOverrides(root: string, config: ProjectConfig): ProjectConfig {
  const given = configOverrides(root);
  if (!Object.keys(given).length) return config;
  const merged = { ...config, ...given };
  if (given.experimental) merged.experimental = { ...config.experimental, ...given.experimental };
  return merged;
}

export function agentTestingFor(plainFile: string): boolean {
  return configForPlainFile(plainFile).experimental?.agentTesting === true;
}

/** A module's `agent-env:` added to the project's. */
function joinAgentEnv(project: ProjectConfig["agentEnv"], own: ProjectConfig["agentEnv"]): ProjectConfig["agentEnv"] {
  if (project === undefined || own === undefined) return own ?? project;
  return { files: [...new Set([...project.files, ...own.files])], vars: [...new Set([...project.vars, ...own.vars])] };
}

export function withoutUndefined(config: ProjectConfig): ProjectConfig {
  return Object.fromEntries(Object.entries(config).filter(([, value]) => value !== undefined));
}

/** Where the test plain files are when `test-dir:` does not say. */
export const DEFAULT_TEST_DIR = "tests";

/** The folder of a module's project's test plain files: `test-dir:` - its own file's over the project's - from the project's folder. */
export function testDirOf(plainFile: string): string {
  return resolve(projectDirOf(resolve(plainFile)), configForPlainFile(plainFile).testDir ?? DEFAULT_TEST_DIR);
}

/** The config a memento is built with: its project's, with its module's own file over it - or a base module's (`configModuleFor`). */
export function configForPlainFile(plainFile: string): ProjectConfig {
  const root = projectDirOf(resolve(plainFile));
  // Two module files among its base modules: the project's alone, read as anything reads it - the parse, and
  // every call that would build the module, refuse it with why (`configModuleFor`).
  let module: string | undefined;
  try {
    module = configModuleFor(plainFile);
  } catch {
    module = undefined;
  }
  return readProjectConfig(root, module);
}
