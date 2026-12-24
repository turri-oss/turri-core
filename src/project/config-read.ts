import { statSync } from "node:fs";
import { readConfigMapping } from "./config-mapping.ts";
import { type ProjectConfig, text, CONFIG_KEYS, type SentinelSetting, type PulseMode } from "./config-schema.ts";
import { RACY_MS } from "./config-files.ts";
import { modelChoice, modelsSetting, turnLimitSetting } from "./config-models.ts";

function integerAtLeast(value: unknown, minimum: number): number | undefined {
  return typeof value === "number" && Number.isInteger(value) && value >= minimum ? value : undefined;
}

function booleanSetting(value: unknown): boolean | undefined {
  return typeof value === "boolean" ? value : undefined;
}

function experiments(value: unknown): ProjectConfig["experimental"] {
  if (!value || typeof value !== "object") return undefined;
  const settings: NonNullable<ProjectConfig["experimental"]> = {};
  if ("minimal-harness" in value && typeof value["minimal-harness"] === "boolean") settings.minimalHarness = value["minimal-harness"];
  if ("minimal-chat" in value && typeof value["minimal-chat"] === "boolean") settings.minimalChat = value["minimal-chat"];
  return Object.keys(settings).length ? settings : undefined;
}

function whatScriptsRunOn(value: unknown): "copy" | "in-place" | undefined {
  return value === "copy" || value === "in-place" ? value : undefined;
}

/** An `agent-env:` as the config gives it: dotenv files and variable names, or nothing when it names neither. */
function agentEnvSetting(value: unknown): ProjectConfig["agentEnv"] {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return undefined;
  const list = (items: unknown) =>
    (Array.isArray(items) ? items : typeof items === "string" ? [items] : [])
      .filter((item): item is string => typeof item === "string" && item.trim() !== "")
      .map((item) => item.trim());
  const raw = value as { files?: unknown; vars?: unknown };
  const setting = { files: list(raw.files), vars: list(raw.vars) };
  return setting.files.length > 0 || setting.vars.length > 0 ? setting : undefined;
}

/**
 * One config file, read, or nothing of it when it is not there or does not parse. Parsed again only once the file has
 * changed - its size or its modification time - and each caller given its own copy. A file modified less than a second
 * before it was read is read again each time, as git treats a racily clean file: written again within the same tick of
 * the file system's clock - milliseconds on Linux - and to the same size, its stamp would not change.
 */
export function readConfigFile(path: string): ProjectConfig {
  let stamp: string;
  let modified: number;
  try {
    const stat = statSync(path);
    if (!stat.isFile()) return {};
    stamp = `${stat.size}:${stat.mtimeMs}:${stat.ino}`;
    modified = stat.mtimeMs;
  } catch {
    return {};
  }
  const kept = keptConfigs.get(path);
  if (kept !== undefined && kept.stamp === stamp && modified < kept.readAt - RACY_MS) return structuredClone(kept.config);
  const readAt = Date.now();
  const config = readConfigFileNow(path);
  keptConfigs.set(path, { stamp, config, readAt });
  if (keptConfigs.size > 64) keptConfigs.delete(keptConfigs.keys().next().value!);
  return structuredClone(config);
}

const keptConfigs = new Map<string, { stamp: string; config: ProjectConfig; readAt: number }>();

function readConfigFileNow(path: string): ProjectConfig {
  const parsed = readConfigMapping(path)?.values;
  if (!parsed) return {};
  const raw = Object.fromEntries(Object.entries(parsed).map(([key, value]) => [key.replace(/_/g, "-"), value]));
  return {
    module: text(raw[CONFIG_KEYS.module]),
    harnessModel: modelChoice(raw[CONFIG_KEYS.harnessModel]),
    codingModel: modelChoice(raw[CONFIG_KEYS.codingModel]) ?? modelChoice(raw.model),
    judgeModel: modelChoice(raw[CONFIG_KEYS.judgeModel]),
    review: booleanSetting(raw[CONFIG_KEYS.review]),
    experimental: experiments(raw[CONFIG_KEYS.experimental]),
    mutationTesting: booleanSetting(raw[CONFIG_KEYS.mutationTesting]),
    allowToStopJobs: booleanSetting(raw[CONFIG_KEYS.allowToStopJobs]),
    launchAfterPulse: booleanSetting(raw[CONFIG_KEYS.launchAfterPulse]),
    sentinel:
      typeof raw[CONFIG_KEYS.sentinel] === "boolean" || raw[CONFIG_KEYS.sentinel] === "ask" ? (raw[CONFIG_KEYS.sentinel] as SentinelSetting) : undefined,
    testDir: text(raw[CONFIG_KEYS.testDir]),
    conformanceTests: booleanSetting(raw[CONFIG_KEYS.conformanceTests]),
    captureConformance: booleanSetting(raw[CONFIG_KEYS.captureConformance]),
    baseFolder: text(raw[CONFIG_KEYS.baseFolder]),
    buildInto: text(raw[CONFIG_KEYS.buildInto]),
    captureFrom: text(raw[CONFIG_KEYS.captureFrom]),
    unittestsScript: text(raw[CONFIG_KEYS.unittestsScript]),
    conformanceTestsScript: text(raw[CONFIG_KEYS.conformanceTestsScript]),
    prepareEnvironmentScript: text(raw[CONFIG_KEYS.prepareEnvironmentScript]),
    testingScriptsRunOn: whatScriptsRunOn(raw[CONFIG_KEYS.testingScriptsRunOn]),
    agentEnv: agentEnvSetting(raw[CONFIG_KEYS.agentEnv]),
    toolchains: Array.isArray(raw[CONFIG_KEYS.toolchains])
      ? (raw[CONFIG_KEYS.toolchains] as unknown[]).filter((path): path is string => typeof path === "string" && path.trim() !== "").map((path) => path.trim())
      : undefined,
    rulesOff: Array.isArray(raw[CONFIG_KEYS.rulesOff])
      ? (raw[CONFIG_KEYS.rulesOff] as unknown[]).filter((name): name is string => typeof name === "string")
      : undefined,
    compactAt: integerAtLeast(raw[CONFIG_KEYS.compactAt], 1000),
    parallelJobs: integerAtLeast(raw[CONFIG_KEYS.parallelJobs], 1),
    pulseMode: raw[CONFIG_KEYS.pulseMode] === "auto" || raw[CONFIG_KEYS.pulseMode] === "module" ? (raw[CONFIG_KEYS.pulseMode] as PulseMode) : undefined,
    maxSpecsPerPulse: integerAtLeast(raw[CONFIG_KEYS.maxSpecsPerPulse], 1),
    maxLinesPerPulse: integerAtLeast(raw[CONFIG_KEYS.maxLinesPerPulse], 1),
    ledgerKeep: integerAtLeast(raw[CONFIG_KEYS.ledgerKeep], 0),
    debug: booleanSetting(raw[CONFIG_KEYS.debug]),
    cacheKeep: integerAtLeast(raw[CONFIG_KEYS.cacheKeep], 0),
    models: modelsSetting(raw[CONFIG_KEYS.models]),
    commandTimeout:
      typeof raw[CONFIG_KEYS.commandTimeout] === "number" && Number.isFinite(raw[CONFIG_KEYS.commandTimeout]) && (raw[CONFIG_KEYS.commandTimeout] as number) > 0
        ? (raw[CONFIG_KEYS.commandTimeout] as number)
        : undefined,
    turnLimit: turnLimitSetting(raw[CONFIG_KEYS.turnLimit]),
  };
}
