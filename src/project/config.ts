// Layered project configuration, session overrides and runtime settings.
// func-id: [session-settings, layer-settings, runtime-settings]
import { join, resolve } from "node:path";
import { globalConfigFile, moduleConfigFileIn, projectConfigFile, renameOldKeys } from "./config-files.ts";
import { formatModelChoice, inheritModel, joinModels, projectModels } from "./config-models.ts";
import { configModuleFor, configModuleOf } from "./config-module.ts";
import { readConfigFile } from "./config-read.ts";
import { type ProjectConfig } from "./config-schema.ts";
import { isWithin, projectDirOf } from "./paths.ts";

/** Seconds a command may run when no setting says. */
export const DEFAULT_COMMAND_TIMEOUT_S = 120;

/** Megabytes of package caches a project keeps when `cache-keep:` does not say. */
export const DEFAULT_CACHE_KEEP_MB = 4096;

/** Where the test plain files are when `test-dir:` does not say. */
export const DEFAULT_TEST_DIR = "tests";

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

const sessionOverrides = new Map<string, ConfigOverrides>();

const MODULE_EXCLUDED: ReadonlySet<string> = new Set([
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

function combineLists(lower: string[] | undefined, upper: string[] | undefined): string[] | undefined {
  if (lower === undefined) return upper ? [...upper] : undefined;
  if (upper === undefined) return [...lower];
  const seen = new Set<string>(lower);
  const combined = [...lower];
  for (const item of upper) {
    if (!seen.has(item)) {
      seen.add(item);
      combined.push(item);
    }
  }
  return combined;
}

function combineAgentEnv(lower: ProjectConfig["agentEnv"], upper: ProjectConfig["agentEnv"]): ProjectConfig["agentEnv"] {
  if (!lower) return upper ? { files: [...upper.files], vars: [...upper.vars] } : undefined;
  if (!upper) return { files: [...lower.files], vars: [...lower.vars] };
  return {
    files: combineLists(lower.files, upper.files) ?? [],
    vars: combineLists(lower.vars, upper.vars) ?? [],
  };
}

function mergeExperimental(lower: ProjectConfig["experimental"], upper: ProjectConfig["experimental"]): ProjectConfig["experimental"] {
  if (!lower && !upper) return undefined;
  const result: NonNullable<ProjectConfig["experimental"]> = {};
  if (lower?.minimal !== undefined) result.minimal = lower.minimal;
  if (lower?.agentTesting !== undefined) result.agentTesting = lower.agentTesting;
  if (lower?.mementoSearch !== undefined) result.mementoSearch = lower.mementoSearch;
  if (upper?.minimal !== undefined) result.minimal = upper.minimal;
  if (upper?.agentTesting !== undefined) result.agentTesting = upper.agentTesting;
  if (upper?.mementoSearch !== undefined) result.mementoSearch = upper.mementoSearch;
  return Object.keys(result).length > 0 ? result : undefined;
}

function mergeLayers(lower: ProjectConfig, upper: ProjectConfig, options: { allowChat: boolean; excludeProjectOnly: boolean }): ProjectConfig {
  const result: Record<string, unknown> = { ...withoutUndefined(lower) };
  for (const [key, value] of Object.entries(upper)) {
    if (value === undefined) continue;
    if (options.excludeProjectOnly && MODULE_EXCLUDED.has(key)) continue;
    if (key === "codingModel") {
      result.codingModel = inheritModel(upper.codingModel, lower.codingModel);
    } else if (key === "judgeModel") {
      result.judgeModel = inheritModel(upper.judgeModel, lower.judgeModel);
    } else if (key === "models") {
      result.models = joinModels(lower.models, upper.models, { chat: options.allowChat });
    } else if (key === "experimental") {
      result.experimental = mergeExperimental(lower.experimental, upper.experimental);
    } else if (key === "toolchains") {
      result.toolchains = combineLists(lower.toolchains, upper.toolchains);
    } else if (key === "agentEnv") {
      result.agentEnv = combineAgentEnv(lower.agentEnv, upper.agentEnv);
    } else {
      result[key] = value;
    }
  }
  return result;
}

function findOverrideRoot(folder: string): string | undefined {
  const resolved = resolve(folder);
  for (const root of sessionOverrides.keys()) {
    if (isWithin(resolved, root)) return root;
  }
  return undefined;
}

function copyOverrides(overrides: ConfigOverrides): ConfigOverrides {
  const copy: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(overrides)) {
    if (value === undefined) continue;
    if (key === "experimental") {
      const exp = mergeExperimental(undefined, value as ProjectConfig["experimental"]);
      if (exp) copy.experimental = exp;
    } else {
      copy[key] = value;
    }
  }
  return copy;
}

export function withoutUndefined(config: ProjectConfig): ProjectConfig {
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(config)) {
    if (value !== undefined) result[key] = value;
  }
  return result;
}

/** The session's overrides in `project` - undefined to clear them. */
export function setConfigOverrides(project: string, overrides: ConfigOverrides | undefined): void {
  const key = resolve(project);
  if (!overrides) {
    sessionOverrides.delete(key);
    return;
  }
  const cleaned = copyOverrides(overrides);
  if (Object.keys(cleaned).length === 0) {
    sessionOverrides.delete(key);
  } else {
    sessionOverrides.set(key, cleaned);
  }
}

/** The overrides that hold in `folder`: its project's session's, when one is open there or above it. */
export function configOverrides(folder: string): ConfigOverrides {
  const key = findOverrideRoot(folder);
  if (!key) return {};
  const found = sessionOverrides.get(key);
  return found ? copyOverrides(found) : {};
}

/** The session's value for one key dropped, in the project holding `folder` - the person set the key itself. */
export function dropConfigOverride(folder: string, key: keyof ConfigOverrides, experiment?: keyof NonNullable<ProjectConfig["experimental"]>): void {
  const matched = findOverrideRoot(folder);
  if (!matched) return;
  const current = sessionOverrides.get(matched);
  if (!current) return;
  if (key === "experimental" && experiment !== undefined) {
    if (!current.experimental) return;
    const nextExp = { ...current.experimental };
    delete nextExp[experiment];
    if (Object.keys(nextExp).length === 0) {
      delete current.experimental;
    } else {
      current.experimental = nextExp;
    }
  } else {
    delete current[key];
  }
  if (Object.keys(current).length === 0) sessionOverrides.delete(matched);
}

/** `--review <value>`, `--mutation-testing <value>`: the config's own, true or false. Undefined for anything else. */
export function booleanOption(value: string): boolean | undefined {
  const lower = value.trim().toLowerCase();
  if (lower === "true") return true;
  if (lower === "false") return false;
  return undefined;
}

/** The config with the session's overrides in place of the keys they name. */
export function withSessionOverrides(root: string, config: ProjectConfig): ProjectConfig {
  const overrides = configOverrides(root);
  if (Object.keys(overrides).length === 0) return config;
  const merged: ProjectConfig = { ...config, ...overrides };
  if (overrides.experimental !== undefined) {
    merged.experimental = mergeExperimental(config.experimental, overrides.experimental);
  }
  return merged;
}

/**
 * The project's config - with a module's own file over it, when one is named - or nothing of it when there is no file or it does
 * not parse.
 */
export function readProjectConfig(root: string, module?: string): ProjectConfig {
  renameOldKeys(root);
  const rawGlobal = readConfigFile(globalConfigFile());
  const globalClean = withoutUndefined({
    ...rawGlobal,
    module: undefined,
    buildInto: undefined,
    captureFrom: undefined,
  });
  const project = readConfigFile(join(root, projectConfigFile(root)));
  let layered = Object.keys(globalClean).length === 0 ? project : mergeLayers(globalClean, project, { allowChat: true, excludeProjectOnly: false });
  if (module) {
    const own = readConfigFile(join(root, moduleConfigFileIn(root, module)));
    layered = mergeLayers(layered, own, { allowChat: false, excludeProjectOnly: true });
  }
  return withSessionOverrides(root, layered);
}

/**
 * What a skill run from the command line runs on: the project's harness model, as a skill in the chat runs on the
 * chat's - or its coding model, for a skill that names it (`metadata.model: coding`) - undefined, and pi's default,
 * when the project names none.
 */
export function skillModel(root: string, role: "harness" | "coding" = "harness"): string | undefined {
  const cfg = readProjectConfig(root, configModuleOf(root));
  const models = projectModels(cfg);
  return formatModelChoice(role === "coding" ? models.coding : models.harness);
}

/**
 * How long a command may run in a project before it is stopped, in milliseconds: `TURRI_COMMAND_TIMEOUT` in turri's
 * environment, else `command-timeout` - the module's own file, the project's, the person's global config - else 120
 * seconds. With no project, the environment's or the global config's.
 */
export function commandTimeoutMs(root?: string): number {
  const fromEnv = process.env.TURRI_COMMAND_TIMEOUT?.trim();
  if (fromEnv) {
    const parsed = Number(fromEnv);
    if (Number.isFinite(parsed) && parsed > 0) return parsed * 1000;
  }
  const seconds = root
    ? (readProjectConfig(root, configModuleOf(root)).commandTimeout ?? DEFAULT_COMMAND_TIMEOUT_S)
    : (readConfigFile(globalConfigFile()).commandTimeout ?? DEFAULT_COMMAND_TIMEOUT_S);
  return seconds * 1000;
}

/**
 * Whether turri keeps what it writes for a person debugging it, in this project: TURRI_DEBUG - `--debug` sets it, and
 * `0` or `false` turns it off - else the project's `debug:`. Off by default.
 */
export function debugMode(project: string): boolean {
  const fromEnv = process.env.TURRI_DEBUG?.trim().toLowerCase();
  if (fromEnv) return fromEnv !== "0" && fromEnv !== "false";
  try {
    return readProjectConfig(project).debug === true;
  } catch {
    return false;
  }
}

export function agentTestingFor(plainFile: string): boolean {
  return configForPlainFile(plainFile).experimental?.agentTesting === true;
}

/** The folder of a module's project's test plain files: `test-dir:` - its own file's over the project's - from the project's folder. */
export function testDirOf(plainFile: string): string {
  const root = projectDirOf(plainFile);
  const cfg = configForPlainFile(plainFile);
  return resolve(root, cfg.testDir ?? DEFAULT_TEST_DIR);
}

/** The config a memento is built with: its project's, with its module's own file over it - or a base module's (`configModuleFor`). */
export function configForPlainFile(plainFile: string): ProjectConfig {
  const root = projectDirOf(plainFile);
  try {
    const mod = configModuleFor(plainFile);
    return readProjectConfig(root, mod);
  } catch {
    return readProjectConfig(root);
  }
}
