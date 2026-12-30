// Typed single-file YAML configuration reader with racy-mtime caching.
// func-id: read-settings-file
import { readFileSync, statSync } from "node:fs";
import { RACY_MS } from "./config-files.ts";
import { parseConfigDocument } from "./config-mapping.ts";
import { modelChoice, modelsSetting, turnLimitSetting } from "./config-models.ts";
import { text, type ProjectConfig, type PulseMode, type SentinelSetting } from "./config-schema.ts";

const FILE_CACHE_LIMIT = 64;

interface FileCacheEntry {
  stamp: string;
  mtimeMs: number;
  readAt: number;
  config: ProjectConfig;
}

const fileCache = new Map<string, FileCacheEntry>();

function bool(value: unknown): boolean | undefined {
  return typeof value === "boolean" ? value : undefined;
}

function intAtLeast(value: unknown, min: number): number | undefined {
  return typeof value === "number" && Number.isInteger(value) && value >= min ? value : undefined;
}

function compactAtSetting(value: unknown): number | undefined {
  if (typeof value !== "number" || !Number.isInteger(value)) return undefined;
  return value === 0 || value >= 1000 ? value : undefined;
}

function positiveNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : undefined;
}

function sentinelSetting(value: unknown): SentinelSetting | undefined {
  return typeof value === "boolean" || value === "ask" ? value : undefined;
}

function pulseModeSetting(value: unknown): PulseMode | undefined {
  return value === "auto" || value === "module" ? value : undefined;
}

function runOnSetting(value: unknown): "copy" | "in-place" | undefined {
  return value === "copy" || value === "in-place" ? value : undefined;
}

function trimmedList(value: unknown, allowSingle = false): string[] | undefined {
  if (allowSingle && typeof value === "string") {
    const one = text(value);
    return one ? [one] : [];
  }
  if (!Array.isArray(value)) return undefined;
  const result: string[] = [];
  for (const item of value) {
    const trimmed = text(item);
    if (trimmed !== undefined) result.push(trimmed);
  }
  return result;
}

function rawStringList(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  return value.filter((item): item is string => typeof item === "string");
}

function agentEnvSetting(value: unknown): ProjectConfig["agentEnv"] {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const obj = value as Record<string, unknown>;
  const files = trimmedList(obj.files, true) ?? [];
  const vars = trimmedList(obj.vars, true) ?? [];
  return files.length > 0 || vars.length > 0 ? { files, vars } : undefined;
}

function experimentalSetting(value: unknown): ProjectConfig["experimental"] {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const obj = value as Record<string, unknown>;
  const result: NonNullable<ProjectConfig["experimental"]> = {};
  if (typeof obj.minimal === "boolean") result.minimal = obj.minimal;
  if (typeof obj["agent-testing"] === "boolean") result.agentTesting = obj["agent-testing"];
  if (typeof obj["memento-search"] === "boolean") result.mementoSearch = obj["memento-search"];
  return Object.keys(result).length > 0 ? result : undefined;
}

function parseMapping(raw: Record<string, unknown>): ProjectConfig {
  const normalized: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(raw)) {
    normalized[key.replace(/_/g, "-")] = value;
  }
  return {
    module: text(normalized.module),
    harnessModel: modelChoice(normalized["harness-model"]),
    codingModel: modelChoice(normalized["coding-model"]) ?? modelChoice(normalized.model),
    judgeModel: modelChoice(normalized["judge-model"]),
    review: bool(normalized.review),
    experimental: experimentalSetting(normalized.experimental),
    mutationTesting: bool(normalized["mutation-testing"]),
    allowToStopJobs: bool(normalized["allow-to-stop-jobs"]),
    launchAfterPulse: bool(normalized["launch-after-pulse"]),
    sentinel: sentinelSetting(normalized.sentinel),
    testDir: text(normalized["test-dir"]),
    conformanceTests: bool(normalized["conformance-tests"]),
    captureConformance: bool(normalized["capture-conformance"]),
    baseFolder: text(normalized["base-folder"]),
    buildInto: text(normalized["build-into"]),
    captureFrom: text(normalized["capture-from"]),
    unittestsScript: text(normalized["unittests-script"]),
    conformanceTestsScript: text(normalized["conformance-tests-script"]),
    prepareEnvironmentScript: text(normalized["prepare-environment-script"]),
    testingScriptsRunOn: runOnSetting(normalized["testing-scripts-run-on"]),
    parallelJobs: intAtLeast(normalized["parallel-jobs"], 1),
    rulesOff: rawStringList(normalized["rules-off"]),
    compactAt: compactAtSetting(normalized["compact-at"]),
    pulseMode: pulseModeSetting(normalized["pulse-mode"]),
    maxSpecsPerPulse: intAtLeast(normalized["max-specs-per-pulse"], 1),
    maxLinesPerPulse: intAtLeast(normalized["max-lines-per-pulse"], 1),
    agentEnv: agentEnvSetting(normalized["agent-env"]),
    toolchains: trimmedList(normalized.toolchains),
    ledgerKeep: intAtLeast(normalized["ledger-keep"], 0),
    debug: bool(normalized.debug),
    cacheKeep: intAtLeast(normalized["cache-keep"], 0),
    models: modelsSetting(normalized.models),
    turnLimit: turnLimitSetting(normalized["turn-limit"]),
    commandTimeout: positiveNumber(normalized["command-timeout"]),
  };
}

/**
 * One config file, read, or nothing of it when it is not there or does not parse. Parsed again only once the file has
 * changed - its size or its modification time - and each caller given its own copy. A file modified less than a second
 * before it was read is read again each time, as git treats a racily clean file: written again within the same tick of
 * the file system's clock - milliseconds on Linux - and to the same size, its stamp would not change.
 */
export function readConfigFile(path: string): ProjectConfig {
  let stat: ReturnType<typeof statSync>;
  try {
    stat = statSync(path);
  } catch {
    return {};
  }
  if (!stat.isFile()) return {};
  const stamp = `${stat.size}:${stat.mtimeMs}:${stat.ino}`;
  const cached = fileCache.get(path);
  if (cached && cached.stamp === stamp && stat.mtimeMs < cached.readAt - RACY_MS) {
    return structuredClone(cached.config);
  }
  let content: string;
  try {
    content = readFileSync(path, "utf8");
  } catch {
    return {};
  }
  const doc = parseConfigDocument(content);
  const config: ProjectConfig = doc.kind === "mapping" ? parseMapping(doc.values) : {};
  if (!fileCache.has(path) && fileCache.size >= FILE_CACHE_LIMIT) {
    const oldest = fileCache.keys().next().value;
    if (oldest !== undefined) fileCache.delete(oldest);
  }
  fileCache.set(path, { stamp, mtimeMs: stat.mtimeMs, readAt: Date.now(), config });
  return structuredClone(config);
}
