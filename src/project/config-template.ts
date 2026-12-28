import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { join, resolve } from "node:path";
import { readConfigMapping } from "./config-mapping.ts";
import { adoptLegacyConfig, CONFIG_FILE, globalConfigDir, globalConfigFile, LEGACY_CONFIG_FILE, shownGlobalConfigFile } from "./config-files.ts";
import { CONFIG_KEYS, type AgentRole, type ProjectConfig } from "./config-schema.ts";
import { DEFAULT_COMMAND_TIMEOUT_S } from "./config.ts";
import { projectModels, ROLE_THINKING } from "./config-models.ts";
import { readConfigFile } from "./config-read.ts";
import { currentValue, withSetting, withTopLevelValue } from "./config-edit.ts";

/**
 * The default `config.turri.yaml` template, its setting defaults, and legacy `config.yaml` key migration - project
 * configuration with no model provider runtime.
 */

/** The three models a config names: the one you talk to, the one that codes, and a strong one for the judging examples. */
export interface ModelSet {
  harness: string;
  coding: string;
  strong: string;
}

/** The two models given in place of a vendor's - the strong one, the judging examples', the harness model unless named. */
export type ModelPair = Omit<ModelSet, "strong"> & { strong?: string };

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
  commandTimeout: DEFAULT_COMMAND_TIMEOUT_S,
  compactAt: 100000,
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

/** A config line's text, padded to where its comment starts - at least one space before it. */
const column = (text: string, width: number) => (text.length >= width ? `${text} ` : text.padEnd(width));

/** A role's commented-out entry: its model, and the thinking it has unless one is named - as turri runs it unset. */
function role(name: AgentRole, model: string | undefined, comment: string): string {
  const fields = [...(model !== undefined ? [`model: ${model}`] : []), `thinking: ${ROLE_THINKING[name]}`].join(", ");
  return `${column(`#   ${name}: { ${fields} }`, 72)}# ${comment}`;
}

/** The two model lines: the one you talk to thinking medium, the coding one low - their comments in one column. */
function modelLines(harness: string, coding: string): [string, string] {
  const harnessLine = `harness-model: ${harness}:${HARNESS_THINKING}`;
  const codingLine = `coding-model: ${coding}:${ROLE_THINKING.coding}`;
  const width = Math.max(46, harnessLine.length + 2, codingLine.length + 2);
  return [`${column(harnessLine, width)}# you talk to it: it writes the memento and plans the work`, `${column(codingLine, width)}# it writes the code`];
}

/**
 * A config.turri.yaml with its two models set to these lines, and nothing else changed: each key's line - and the lines
 * indented under it, when it is written as a block - replaced where it is, or put at the top when it is not there.
 */
export function withModels(text: string, lines: [string, string]): string {
  let out = text.split("\n");
  const missing: string[] = [];
  for (const [key, line] of [
    ["harness-model", lines[0]],
    ["coding-model", lines[1]],
  ] as const) {
    const at = out.findIndex((entry) => entry.startsWith(`${key}:`));
    if (at === -1) {
      missing.push(line);
      continue;
    }
    let end = at + 1;
    while (end < out.length && /^\s+\S/.test(out[end]!)) end += 1;
    out = [...out.slice(0, at), line, ...out.slice(end)];
  }
  return [...missing, ...out].join("\n");
}

/** Render a full quick-start `config.turri.yaml` for a resolved `ModelSet`. */
export function formatQuickStartConfig(models: ModelSet): string {
  const { harness, coding, strong } = models;
  return [
    "# Any model pi supports works (https://pi.dev): a capable one to talk to, a smaller, cheaper one for the coding.",
    ...modelLines(harness, coding),
    "# The :level is how hard each thinks - off, minimal, low, medium, high, xhigh or max. The reviews and judges run on the",
    "# coding model but think medium, as models: below shows.",
    "",
    "# Every other setting is written out below with the value turri uses for it, so the file says how the project is",
    "# built: change one to change it. The optional ones, which have no value of their own, are commented out - uncomment",
    "# one to use it. docs/config.md has them all.",
    "",
    ...regenerationDefaults(),
    "",
    ...projectPaths,
    "",
    ...modelOverrides(harness, coding, strong),
    "",
  ].join("\n");
}

function regenerationDefaults(): string[] {
  return [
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
    "# Experimental: a shorter chat brief and fewer tools for coding and conformance.",
    "# experimental:",
    "#   minimal: false",
    "#   agent-testing: false  # agents run the full suites and report bugs instead of using testing scripts",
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
    "# Tokens of work an agent holds before it is compacted between turns; at least 1000.",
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
    "# Whether turri keeps what it writes for debugging it: every agent's whole log and session, each pulse's log, the",
    "# test runs' outputs, the agents' temporary files. Off, only what turri reads to work is kept. TURRI_DEBUG=1 for one run.",
    `debug: ${DEFAULTS.debug}`,
  ];
}

const projectPaths = [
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
  "# Optional: a folder the code starts from - an existing codebase to build on, or files to use, such as images. It is",
  "# copied in once, before the first pulse, and never written to; the ***plain can refer to it, and link into it.",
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
];

function modelOverrides(harness: string, coding: string, strong: string): string[] {
  return [
    "# Optional: the test review of a conformance run, when not on coding-model. A model is provider/id,",
    "# provider/id:thinking, or { model, thinking } - thinking is off, minimal, low, medium, high, xhigh or max.",
    `# judge-model: ${strong}:high`,
    "",
    "# Optional: each agent role's own model, thinking and turn limit. Without it, every role runs on coding-model and the",
    "# conversation's side on harness-model, each thinking as written here. What an entry leaves out it takes from default.",
    "# models:",
    `#   default: ${coding}`,
    `${column(`#   chat: ${harness}`, 72)}# the conversation - as harness-model, which it wins over`,
    `${column(`#   sentinel: ${harness}`, 72)}# the sentinel: checks every finished pulse and tests what is launched`,
    role("planner", harness, "cuts the work into pulses"),
    role("diagnosis", harness, "looks into a pulse that failed for good"),
    role("launch", coding, "the launch agent: turri launch's, the chat's and launch-after-pulse's"),
    `${column(`#   coding: { model: ${coding}, thinking: ${ROLE_THINKING.coding}, turn-limit: 180 }`, 72)}# as coding-model, which it wins over`,
    role("conformance", coding, "writes the conformance tests, and fixes the code they find wrong"),
    role("reviewer", undefined, "reviews the code and its unit tests"),
    role("test-reviewer", strong, "reviews the conformance tests - unnamed, on judge-model"),
    role("arbiter", strong, "weighs a second review"),
    role("debugger", strong, "a fresh look at tests that keep failing the same way"),
  ];
}

/**
 * What a config.yaml in `folder` says that turri reads too - another tool's testing scripts, say - by turri's names
 * (`template_dir` read as `template-dir`), in the file's order; and the keys it leaves, turri reading none of them. The
 * two models are the vendor's, so they are not taken.
 */
function sharedWithLegacy(folder: string): { carried: Array<[string, unknown]>; left: string[] } {
  const path = join(folder, LEGACY_CONFIG_FILE);
  const raw = readConfigMapping(path)?.values;
  if (!raw) return { carried: [], left: [] };
  const known = new Set<string>(Object.values(CONFIG_KEYS));
  const models = new Set<string>([CONFIG_KEYS.harnessModel, CONFIG_KEYS.codingModel, "model"]);
  const carried: Array<[string, unknown]> = [];
  const left: string[] = [];
  for (const [written, value] of Object.entries(raw)) {
    const key = written.replace(/_/g, "-");
    if (models.has(key) || value === null || value === undefined) continue;
    if (known.has(key)) carried.push([key, value]);
    else left.push(written);
  }
  return { carried, left };
}

/** The two models the person's global config names, `~/.turri/config.turri.yaml` - none unless it names both. */
export function globalModels(): ModelPair | undefined {
  let config: ProjectConfig;
  try {
    config = readConfigFile(globalConfigFile());
  } catch {
    return undefined;
  }
  const { harness, coding } = projectModels(config);
  return harness?.model !== undefined && coding?.model !== undefined ? { harness: harness.model, coding: coding.model } : undefined;
}

/** Write the project or global config once the models are chosen. Login reports what was written and carried over. */
export function writeQuickStartConfig(
  dir: string,
  models: ModelSet,
  options: { global?: boolean; force?: boolean; buildInto?: string; captureFrom?: string; modelsFromGlobal?: boolean },
) {
  const global = options.global === true;
  const folder = global ? globalConfigDir() : resolve(dir);
  if (global || options.buildInto !== undefined || options.captureFrom !== undefined) mkdirSync(folder, { recursive: true });
  // The modules' old files, config.<module>.yaml, copied to their new names; config.turri.yaml is written below.
  else adoptLegacyConfig(folder, { projectFile: false });
  const path = join(folder, CONFIG_FILE);
  const existing = existsSync(path) && options.force !== true;
  const { harness, coding } = models;
  // A new file takes what a config.yaml beside it - another tool's, say - says that turri reads too: its testing scripts, say.
  const shared = existing || global ? { carried: [], left: [] } : sharedWithLegacy(folder);
  let config = existing
    ? withModels(readFileSync(path, "utf8"), modelLines(harness, coding))
    : shared.carried.reduce((text, [key, value]) => withTopLevelValue(text, key, value), formatQuickStartConfig(models));
  // Active chat/coding entries take precedence over the top-level pair. The pair just selected must take effect there too.
  for (const [role, value] of [
    ["chat", `${harness}:${HARNESS_THINKING}`],
    ["coding", `${coding}:${ROLE_THINKING.coding}`],
  ] as const) {
    const key = `models.${role}`;
    const old = currentValue(config, key);
    if (old !== undefined && old !== value) config = withSetting(config, key, value);
  }
  const buildInto = global ? undefined : options.buildInto;
  const captureFrom = global ? undefined : options.captureFrom;
  const fromGlobal = options.modelsFromGlobal === true && !global;
  if (fromGlobal) {
    // The project names no models of its own: its two lines say where they come from instead - in a new file, or one
    // whose models give way to the global config's.
    for (const key of [CONFIG_KEYS.harnessModel, CONFIG_KEYS.codingModel]) {
      config = config.replace(
        new RegExp(`^${key}:.*$`, "m"),
        `# ${key}: your global ${shownGlobalConfigFile()}'s - set it here to override it for this project`,
      );
    }
  }
  // Each in the template's place for it, its comment above it: the commented line is the one set.
  for (const [key, value] of [
    [CONFIG_KEYS.captureFrom, captureFrom],
    [CONFIG_KEYS.buildInto, buildInto],
  ] as const) {
    if (value === undefined) continue;
    const commented = new RegExp(`^# ${key}:.*$`, "m");
    config = commented.test(config) ? config.replace(commented, `${key}: ${value}`) : withSetting(config, key, value);
  }
  writeFileSync(path, config);
  return { global, folder, path, existing, shared, captureFrom, buildInto, fromGlobal };
}
