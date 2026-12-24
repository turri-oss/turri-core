// :Project:
// func-id: read-settings-file

import { statSync } from "node:fs";
import { RACY_MS } from "./config-files.ts";
import { readConfigMapping } from "./config-mapping.ts";
import { modelChoice, modelsSetting, turnLimitSetting } from "./config-models.ts";
import {
  text,
  type ProjectConfig,
  type PulseMode,
  type SentinelSetting,
} from "./config-schema.ts";

const MAX_FILE_CACHE = 64;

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

function intMin(value: unknown, min: number): number | undefined {
  return typeof value === "number" && Number.isInteger(value) && value >= min ? value : undefined;
}

function positiveNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : undefined;
}

function sentinelValue(value: unknown): SentinelSetting | undefined {
  if (typeof value === "boolean") return value;
  return value === "ask" ? "ask" : undefined;
}

function runOnValue(value: unknown): "copy" | "in-place" | undefined {
  return value === "copy" || value === "in-place" ? value : undefined;
}

function pulseModeValue(value: unknown): PulseMode | undefined {
  return value === "auto" || value === "module" ? value : undefined;
}

function verbatimStrings(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  return value.filter((item): item is string => typeof item === "string");
}

function trimmedStrings(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  return value.map((item) => text(item)).filter((item): item is string => item !== undefined);
}

function stringOrList(value: unknown): string[] {
  const single = text(value);
  if (single !== undefined) return [single];
  return trimmedStrings(value) ?? [];
}

function agentEnvValue(value: unknown): ProjectConfig["agentEnv"] {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return undefined;
  }
  const record = value as Record<string, unknown>;
  const files = stringOrList(record.files);
  const vars = stringOrList(record.vars);
  return files.length > 0 || vars.length > 0 ? { files, vars } : undefined;
}

function normalizeKeys(values: Record<string, unknown>): Record<string, unknown> {
  const normalized: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(values)) {
    normalized[key.replace(/_/g, "-")] = value;
  }
  return normalized;
}

function parseMapping(raw: Record<string, unknown>): ProjectConfig {
  const v = normalizeKeys(raw);
  return {
    module: text(v.module),
    harnessModel: modelChoice(v["harness-model"]),
    codingModel: modelChoice(v["coding-model"] ?? v.model),
    judgeModel: modelChoice(v["judge-model"]),
    review: bool(v.review),
    mutationTesting: bool(v["mutation-testing"]),
    allowToStopJobs: bool(v["allow-to-stop-jobs"]),
    launchAfterPulse: bool(v["launch-after-pulse"]),
    sentinel: sentinelValue(v.sentinel),
    testDir: text(v["test-dir"]),
    conformanceTests: bool(v["conformance-tests"]),
    captureConformance: bool(v["capture-conformance"]),
    baseFolder: text(v["base-folder"]),
    buildInto: text(v["build-into"]),
    captureFrom: text(v["capture-from"]),
    unittestsScript: text(v["unittests-script"]),
    conformanceTestsScript: text(v["conformance-tests-script"]),
    prepareEnvironmentScript: text(v["prepare-environment-script"]),
    testingScriptsRunOn: runOnValue(v["testing-scripts-run-on"]),
    parallelJobs: intMin(v["parallel-jobs"], 1),
    rulesOff: verbatimStrings(v["rules-off"]),
    compactAt: intMin(v["compact-at"], 1000),
    pulseMode: pulseModeValue(v["pulse-mode"]),
    maxSpecsPerPulse: intMin(v["max-specs-per-pulse"], 1),
    maxLinesPerPulse: intMin(v["max-lines-per-pulse"], 1),
    agentEnv: agentEnvValue(v["agent-env"]),
    toolchains: trimmedStrings(v.toolchains),
    ledgerKeep: intMin(v["ledger-keep"], 0),
    debug: bool(v.debug),
    cacheKeep: intMin(v["cache-keep"], 0),
    models: modelsSetting(v.models),
    turnLimit: turnLimitSetting(v["turn-limit"]),
    commandTimeout: positiveNumber(v["command-timeout"]),
  };
}

function cloneConfig(config: ProjectConfig): ProjectConfig {
  return structuredClone(config);
}

/**
 * One config file, read, or nothing of it when it is not there or does not parse. Parsed again only once the file has
 * changed - its size or its modification time - and each caller given its own copy. A file modified less than a second
 * before it was read is read again each time, as git treats a racily clean file: written again within the same tick of
 * the file system's clock - milliseconds on Linux - and to the same size, its stamp would not change.
 */
export function readConfigFile(path: string): ProjectConfig {
  let stats: ReturnType<typeof statSync>;
  try {
    stats = statSync(path);
  } catch {
    return {};
  }
  if (!stats.isFile()) return {};

  const stamp = `${stats.size}:${stats.mtimeMs}:${stats.ino}`;
  const cached = fileCache.get(path);
  if (cached && cached.stamp === stamp && cached.mtimeMs < cached.readAt - RACY_MS) {
    return cloneConfig(cached.config);
  }

  const mapping = readConfigMapping(path);
  const config = mapping ? parseMapping(mapping.values) : {};

  if (fileCache.size >= MAX_FILE_CACHE && !fileCache.has(path)) {
    const oldest = fileCache.keys().next().value;
    if (oldest !== undefined) fileCache.delete(oldest);
  }
  fileCache.set(path, { stamp, mtimeMs: stats.mtimeMs, readAt: Date.now(), config });
  return cloneConfig(config);
}
