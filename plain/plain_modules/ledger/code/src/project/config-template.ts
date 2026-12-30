// Starter configuration template rendering, global model pair and quick-start file writing.
// func-id: [render-starter-settings, write-starter-settings]
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { join, resolve } from "node:path";
import { readsConfigKey } from "./config-diagnostics.ts";
import { withSetting, withTopLevelValue } from "./config-edit.ts";
import { adoptLegacyConfig, CONFIG_FILE, globalConfigDir, globalConfigFile, LEGACY_CONFIG_FILE, shownGlobalConfigFile } from "./config-files.ts";
import { parseConfigDocument, readConfigMapping } from "./config-mapping.ts";
import { formatModelChoice, modelChoice, projectModels, ROLE_THINKING } from "./config-models.ts";
import { readConfigFile } from "./config-read.ts";

/** The three models a config names: the one you talk to, the one that codes, and a strong one for the judging examples. */
export interface ModelSet {
  harness: string;
  coding: string;
  strong: string;
}

/** The two models given in place of a vendor's - the strong one, the judging examples', the harness model unless named. */
export type ModelPair = Omit<ModelSet, "strong"> & {
  strong?: string;
};

/** The default mix of models used in unconfigured templates. */
export const DEFAULT_MODEL_SET: ModelSet = {
  harness: "anthropic/claude-opus-5-5",
  coding: "google/gemini-3.1-flash-lite",
  strong: "google/gemini-3.1-pro-preview",
};

/** How hard the model you talk to thinks, as written: the conversation, the planner and the rest of its side. */
export const HARNESS_THINKING = "medium";

/**
 * What turri does with each setting the config leaves out, written into the quick start config so it says so. They
 * must stay what the code falls back to - tests/models/init-config.test.ts holds them to the constants they mirror.
 */
export const DEFAULTS = {
  review: false,
  mutationTesting: true,
  allowToStopJobs: true,
  launchAfterPulse: true,
  sentinel: "ask",
  testingScriptsRunOn: "in-place",
  turnLimit: 120,
  commandTimeout: 120,
  compactAt: 0,
  maxSpecsPerPulse: 3,
  maxLinesPerPulse: 120,
  ledgerKeep: 100,
  debug: false,
  cacheKeep: 4096,
} as const;

/** How many pulses run at once without a setting: half this machine's cores, one to four. */
export function defaultParallelJobs(cores: number = availableParallelism()): number {
  return Math.min(4, Math.max(1, Math.floor(cores / 2)));
}

function replaceModelKey(lines: string[], key: string, replacement: string): boolean {
  const prefix = `${key}:`;
  const idx = lines.findIndex((line) => line.startsWith(prefix));
  if (idx === -1) return false;
  let end = idx;
  while (end + 1 < lines.length && /^\s+\S/.test(lines[end + 1] ?? "")) {
    end++;
  }
  lines.splice(idx, end - idx + 1, replacement);
  return true;
}

/**
 * A config.turri.yaml with its two models set to these lines, and nothing else changed: each key's line - and the lines
 * indented under it, when it is written as a block - replaced where it is, or put at the top when it is not there.
 */
export function withModels(text: string, lines: [string, string]): string {
  const trailing = text.endsWith("\n");
  const rawLines = text.length > 0 ? text.replace(/\n$/, "").split("\n") : [];
  const replacedHarness = replaceModelKey(rawLines, "harness-model", lines[0]);
  const replacedCoding = replaceModelKey(rawLines, "coding-model", lines[1]);
  const prepend: string[] = [];
  if (!replacedHarness) prepend.push(lines[0]);
  if (!replacedCoding) prepend.push(lines[1]);
  const merged = [...prepend, ...rawLines];
  return trailing || text.length === 0 ? `${merged.join("\n")}\n` : merged.join("\n");
}

function padRole(entry: string, description: string): string {
  const padded = entry.length >= 72 ? `${entry} ` : entry.padEnd(72, " ");
  return `${padded}# ${description}`;
}

function roleExampleLine(role: string, fields: string[], description: string): string {
  return padRole(`#   ${role}: { ${fields.join(", ")} }`, description);
}

/** Render a full quick-start `config.turri.yaml` for a resolved `ModelSet`. */
export function formatQuickStartConfig(models: ModelSet): string {
  const codingThinking = ROLE_THINKING.coding ?? "low";
  const strong = models.strong || models.harness;
  const harnessSetting = `harness-model: ${models.harness}:${HARNESS_THINKING}`;
  const codingSetting = `coding-model: ${models.coding}:${codingThinking}`;
  const modelWidth = Math.max(46, Math.max(harnessSetting.length, codingSetting.length) + 2);
  const lines = [
    "# Any model pi supports works (https://pi.dev): a capable one to talk to, a smaller, cheaper one for the coding.",
    `${harnessSetting.padEnd(modelWidth, " ")}# you talk to it: it writes the memento and plans the work`,
    `${codingSetting.padEnd(modelWidth, " ")}# it writes the code`,
    "# The :level is how hard each thinks - off, minimal, low, medium, high, xhigh or max. The reviews and judges run on the",
    "# coding model but think medium, as models: below shows.",
    "",
    "# Every other setting is written out below with the value turri uses for it, so the file says how the project is",
    "# built: change one to change it. The optional ones, which have no value of their own, are commented out - uncomment",
    "# one to use it. docs/config.md has them all.",
    "",
    "# Whether functional specs are conformance tested: black-box tests of the built software against the scenarios of",
    "# their test plain files, run with the whole suite as more lands. They make each change take about twice as long.",
    "# false: none - no scenarios written or tested. /conform in the chat turns them on, or true here.",
    "conformance-tests: false",
    "# Whether /capture writes ***test reqs***, testing scenarios and a conformance testing script (default: true; false skips them).",
    "# capture-conformance: true",
    "",
    "# Whether the code and its tests are reviewed once they pass - two reviews at most, the second weighed by the arbiter.",
    `review: ${DEFAULTS.review}`,
    "",
    "# Experimental: independent switches. Minimal shortens the chat brief and limits coding and conformance tools.",
    "# experimental:",
    "#   minimal: false",
    "#   agent-testing: false  # agents run the full suites and report bugs instead of using testing scripts",
    "#   memento-search: false  # focused task prompts and read-only searchable memento snapshots for coding and conformance agents",
    "",
    "# Whether the coding agent and the reviewer can put a bug in the code for one run of the unit tests (can_it_fail),",
    "# to see that a test catches it - on a copy of the code, or in place and put back after.",
    `mutation-testing: ${DEFAULTS.mutationTesting}`,
    "",
    "# Whether turri stops a running pulse the memento has moved on from. false: it lands, the change regenerated on top.",
    `allow-to-stop-jobs: ${DEFAULTS.allowToStopJobs}`,
    "",
    "# Whether every pulse that lands code is launched, in the background, as the project's launch guidance says.",
    `launch-after-pulse: ${DEFAULTS.launchAfterPulse}`,
    "",
    "# Whether a chat of its own, the sentinel, checks every pulse that finishes - and, with launch-after-pulse, tests what",
    "# was launched - and tells you in the chat you are in when something needs you. ask: you are asked, with what it does,",
    "# before it first opens in a session; true: it opens without asking; false: none.",
    `sentinel: ${DEFAULTS.sentinel}`,
    "",
    "# What the testing scripts run on: in-place - the code itself; copy - a fresh copy of it.",
    `testing-scripts-run-on: ${DEFAULTS.testingScriptsRunOn}`,
    "",
    "# Seconds each agent turn has, for every role without its own; 0 for none.",
    `turn-limit: ${DEFAULTS.turnLimit}`,
    "",
    "# Seconds a command may run before it is stopped - an agent's own, and each run of a testing script, which counts as",
    "# failed when stopped. Raise it for a suite that installs or builds a lot on every run. TURRI_COMMAND_TIMEOUT wins over it.",
    `command-timeout: ${DEFAULTS.commandTimeout}`,
    "",
    "# How many pulses run at once, on modules that share nothing - half this machine's cores, one to four.",
    `parallel-jobs: ${defaultParallelJobs()}`,
    "",
    "# Use pi's native compaction (0), or compact earlier between turns after at least 1000 tokens of work.",
    `compact-at: ${DEFAULTS.compactAt}`,
    "",
    "# How big a pulse may be: the most functional specs the planner groups into one, and the most lines of memento - its",
    "# functional specs with the definitions they bring - before a group is split again.",
    "# Set pulse-mode to module to regenerate each module in one whole pulse, skipping the planner.",
    "# pulse-mode: auto",
    `max-specs-per-pulse: ${DEFAULTS.maxSpecsPerPulse}`,
    `max-lines-per-pulse: ${DEFAULTS.maxLinesPerPulse}`,
    "",
    "# Rules left out of the memento-writing agents' prompts - the files of genome/rules/, without .md. The integration rules",
    "# are left out to start with: take one out of this list when this project writes an integration against a REST API.",
    "rules-off: [integration-embedded, integration-embedded-testing, integration-standalone]",
    "",
    "# Credentials the agents' commands need while they work: dotenv files by path, and variables from turri's",
    "# environment by name - files: [.env], vars: [MY_SERVICE_API_KEY]. Their values are masked in everything an agent is shown.",
    "agent-env:",
    "  files: []",
    "  vars: []",
    "",
    "# Folders of this machine an agent's commands may read beside the usual ones - a toolchain somewhere unusual: [/srv/zig].",
    "toolchains: []",
    "",
    "# Megabytes of the ledger - what turri did, as facts, in .turri/ledger, never committed - the project keeps; past it,",
    "# the oldest runs' are pruned. 0 keeps none.",
    `ledger-keep: ${DEFAULTS.ledgerKeep}`,
    "",
    "# Megabytes of package caches - npm's, pip's, Maven's... in plain_modules/.turri/cache - the project keeps; past it,",
    "# the least recently written are removed. 0 keeps none.",
    `cache-keep: ${DEFAULTS.cacheKeep}`,
    "",
  ];
  return [...lines, ...optionalStarterLines(models, strong, codingThinking)].join("\n") + "\n";
}

function optionalStarterLines(models: ModelSet, strong: string, codingThinking: string): string[] {
  return [
    "# Whether turri keeps what it writes for debugging it: every agent's whole log and session, each pulse's log, the",
    "# test runs' outputs, the agents' temporary files. Off, only what turri reads to work is kept. TURRI_DEBUG=1 for one run.",
    `debug: ${DEFAULTS.debug}`,
    "",
    "# The testing scripts, by path from the project root - written here by the skill that writes them. One not named is",
    "# looked for at the root, then in test_scripts/. Each runs the static checks of what it tests - the formatter, the",
    "# linter, the type checker - with the tests, exiting 80 when the tests pass and only the checks do not. The prepare",
    "# script, optional, runs on the build before every conformance testing script run.",
    "# unittests-script: test_scripts/run_unittests_python.sh",
    "# conformance-tests-script: test_scripts/run_conformance_tests_python.sh",
    "# prepare-environment-script: test_scripts/prepare_environment_python.sh",
    "",
    "# Optional: the .plain file turri regenerate builds when none is named.",
    "# module: app.plain",
    "",
    "# Optional: the folder of the test plain files - a functional spec's conformance and acceptance scenarios - a folder",
    "# per module in it: tests/<module>/<func-id>.plain. Without it, tests.",
    "# test-dir: tests",
    "",
    "# Optional: a folder the code starts from - an existing codebase to build on, or files to use, such as images.",
    "# turri never writes to this folder. The ***plain can refer to it and link into it.",
    "# Before the coding agent starts, later code pulses copy new files from the same folder to unused paths.",
    "# They never overwrite existing files or restore previously copied files removed from the codebase.",
    "# Regenerate from scratch to pick up edits, deletions or a different base folder.",
    "# base-folder: existing-app",
    "",
    "# Optional: one folder every module is built in - an application to work on, this folder inside it (..). The code",
    "# is built on what is there; turri's records and history are kept in its .turri/. Without it, each module is built in",
    "# plain_modules/<module>/code. Not with base-folder, unless capture-from names the same folder: then base-folder is ignored.",
    "# build-into: ..",
    "",
    "# Optional: the codebase this ***plain is captured from - this folder inside it (..). /capture with no path captures",
    "# it, and capture copies resources and recognised development infrastructure into base/, named as base-folder.",
    "# capture-from: ..",
    "",
    "# Optional: the test review of a conformance run, when not on coding-model. A model is provider/id,",
    "# provider/id:thinking, or { model, thinking } - thinking is off, minimal, low, medium, high, xhigh or max.",
    `# judge-model: ${strong}:high`,
    "",
    "# Optional: each agent role's own model, thinking and turn limit. Without it, every role runs on coding-model and the",
    "# conversation's side on harness-model, each thinking as written here. What an entry leaves out it takes from default.",
    "# models:",
    `#   default: ${models.coding}`,
    padRole(`#   chat: ${models.harness}`, "the conversation - as harness-model, which it wins over"),
    padRole(`#   sentinel: ${models.harness}`, "the sentinel: checks every finished pulse and tests what is launched"),
    roleExampleLine("planner", [`model: ${models.harness}`, "thinking: medium"], "cuts the work into pulses"),
    roleExampleLine("diagnosis", [`model: ${models.harness}`, "thinking: medium"], "looks into a pulse that failed for good"),
    roleExampleLine("launch", [`model: ${models.coding}`, "thinking: low"], "the launch agent: turri launch's, the chat's and launch-after-pulse's"),
    padRole(`#   coding: { model: ${models.coding}, thinking: ${codingThinking}, turn-limit: 180 }`, "as coding-model, which it wins over"),
    roleExampleLine("conformance", [`model: ${models.coding}`, "thinking: low"], "writes the conformance tests, and fixes the code they find wrong"),
    roleExampleLine("reviewer", ["thinking: medium"], "reviews the code and its unit tests"),
    roleExampleLine("test-reviewer", [`model: ${strong}`, "thinking: medium"], "reviews the conformance tests - unnamed, on judge-model"),
    roleExampleLine("arbiter", [`model: ${strong}`, "thinking: medium"], "weighs a second review"),
    roleExampleLine("debugger", [`model: ${strong}`, "thinking: medium"], "a fresh look at tests that keep failing the same way"),
  ];
}

/** The two models the person's global config names, `~/.turri/config.turri.yaml` - none unless it names both. */
export function globalModels(): ModelPair | undefined {
  try {
    const resolved = projectModels(readConfigFile(globalConfigFile()));
    if (!resolved.harness?.model || !resolved.coding?.model) return undefined;
    return { harness: resolved.harness.model, coding: resolved.coding.model };
  } catch {
    return undefined;
  }
}

function updateActiveRoles(content: string, models: ModelSet): string {
  const doc = parseConfigDocument(content);
  if (doc.kind !== "mapping") return content;
  const rawModels = doc.values.models;
  if (!rawModels || typeof rawModels !== "object" || Array.isArray(rawModels)) return content;
  const roles = rawModels as Record<string, unknown>;
  let next = content;
  const updates: Array<[string, string]> = [
    ["chat", `${models.harness}:${HARNESS_THINKING}`],
    ["coding", `${models.coding}:${ROLE_THINKING.coding ?? "low"}`],
  ];
  for (const [role, target] of updates) {
    const current = modelChoice(roles[role]);
    if (!current) continue;
    if (formatModelChoice(current) !== target) {
      next = withSetting(next, `models.${role}`, target);
    }
  }
  return next;
}

function applyPathOption(content: string, key: string, value: string): string {
  const commented = new RegExp(`^# ${key}:.*$`, "m");
  if (commented.test(content)) return content.replace(commented, `${key}: ${value}`);
  return withSetting(content, key, value);
}

function carryLegacySettings(folder: string, starter: string): { content: string; carried: Array<[string, unknown]>; left: string[] } {
  const carried: Array<[string, unknown]> = [];
  const left: string[] = [];
  const mapped = readConfigMapping(join(folder, LEGACY_CONFIG_FILE));
  if (!mapped) return { content: starter, carried, left };
  let content = starter;
  for (const [rawKey, value] of Object.entries(mapped.values)) {
    if (value === null || value === undefined) continue;
    const normalized = rawKey.replace(/_/g, "-");
    if (normalized === "harness-model" || normalized === "coding-model" || normalized === "model") continue;
    if (readsConfigKey(normalized)) {
      carried.push([normalized, value]);
      content = withTopLevelValue(content, normalized, value);
    } else {
      left.push(rawKey);
    }
  }
  return { content, carried, left };
}

function globalModelComments(): [string, string] {
  const shown = shownGlobalConfigFile();
  return [
    `# harness-model: your global ${shown}'s - set it here to override it for this project`,
    `# coding-model: your global ${shown}'s - set it here to override it for this project`,
  ];
}

function buildQuickStartContent(
  folder: string,
  path: string,
  models: ModelSet,
  isGlobal: boolean,
  reuse: boolean,
): { content: string; shared: { carried: Array<[string, unknown]>; left: string[] } } {
  if (reuse) {
    const modelLines: [string, string] = [
      `harness-model: ${models.harness}:${HARNESS_THINKING}`,
      `coding-model: ${models.coding}:${ROLE_THINKING.coding ?? "low"}`,
    ];
    return {
      content: updateActiveRoles(withModels(readFileSync(path, "utf8"), modelLines), models),
      shared: { carried: [], left: [] },
    };
  }
  const starter = formatQuickStartConfig(models);
  if (isGlobal) return { content: starter, shared: { carried: [], left: [] } };
  const result = carryLegacySettings(folder, starter);
  return { content: result.content, shared: { carried: result.carried, left: result.left } };
}

function applyProjectStarterOptions(content: string, options: { buildInto?: string; captureFrom?: string; modelsFromGlobal?: boolean }): string {
  let next = content;
  if (options.modelsFromGlobal) {
    next = withModels(next, globalModelComments());
  }
  if (options.captureFrom !== undefined) {
    next = applyPathOption(next, "capture-from", options.captureFrom);
  }
  if (options.buildInto !== undefined) {
    next = applyPathOption(next, "build-into", options.buildInto);
  }
  return next;
}

/** Write the project or global config once the models are chosen. Login reports what was written and carried over. */
export function writeQuickStartConfig(
  dir: string,
  models: ModelSet,
  options: {
    global?: boolean;
    force?: boolean;
    buildInto?: string;
    captureFrom?: string;
    modelsFromGlobal?: boolean;
  },
): {
  global: boolean;
  folder: string;
  path: string;
  existing: boolean;
  shared: { carried: Array<[string, unknown]>; left: string[] };
  captureFrom: string | undefined;
  buildInto: string | undefined;
  fromGlobal: boolean;
} {
  const isGlobal = options.global === true;
  const folder = isGlobal ? globalConfigDir() : resolve(dir);
  const path = join(folder, CONFIG_FILE);
  if (isGlobal || options.buildInto !== undefined || options.captureFrom !== undefined) {
    mkdirSync(folder, { recursive: true });
  } else {
    adoptLegacyConfig(folder, { projectFile: false });
  }
  const reuse = existsSync(path) && !options.force;
  const built = buildQuickStartContent(folder, path, models, isGlobal, reuse);
  const content = isGlobal ? built.content : applyProjectStarterOptions(built.content, options);
  mkdirSync(folder, { recursive: true });
  writeFileSync(path, content, "utf8");
  return {
    global: isGlobal,
    folder,
    path,
    existing: reuse,
    shared: built.shared,
    captureFrom: isGlobal ? undefined : options.captureFrom,
    buildInto: isGlobal ? undefined : options.buildInto,
    fromGlobal: !isGlobal && options.modelsFromGlobal === true,
  };
}
