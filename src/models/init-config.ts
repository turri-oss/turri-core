import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { availableParallelism, homedir } from "node:os";
import { basename, join, resolve } from "node:path";
import { load as loadYaml } from "js-yaml";
import { adoptLegacyConfig, CONFIG_FILE, CONFIG_KEYS, DEFAULT_COMMAND_TIMEOUT_S, globalConfigDir, globalConfigFile, LEGACY_CONFIG_FILE, projectModels, readConfigFile, ROLE_THINKING, shownGlobalConfigFile, type AgentRole, type ProjectConfig } from "../project/index.ts";
import { currentValue, withSetting, withTopLevelValue } from "../project/index.ts";
import { closestModels, piModelCatalogue, type CatalogueModel, type ModelCatalogue } from "./model-check.ts";
import { EXTENSION_PROVIDERS } from "./installed-providers.ts";

/**
 * A project's first config.turri.yaml - the two models, a strong one to talk to and a smaller one to write the code - so a
 * new project starts with a choice that works rather than an empty file: what `turri login` and the chat's /login write,
 * once login.ts has asked which models, and a capture or `openProject` starts from. It fills in the vendor's models. Every other setting is written out with the value turri uses for it (DEFAULTS),
 * so the file says how the project is built; the optional ones, which have no value of their own - the testing
 * scripts, `module`, `judge-model` - are there commented out, with an example.
 *
 * Then it says what to do next: where the file is - turri reads it from that folder and the folders below it, nowhere
 * else - and how to sign in to the vendor so pi, which turri runs on, can reach the models.
 *
 * Amazon Bedrock serves many makers' models - Anthropic's, OpenAI's, xAI's, Meta's... - each in a geography, an inference
 * profile its id starts with (`global.`, `us.`, `eu.`, ...), or in the AWS region it is called in: it asks whose, where, and
 * which two, from pi's catalogue - turri's own pair offered where it has one. The two models can be given instead, any pair
 * pi's catalogue has, and are checked against it. An existing file gets the chosen pair; a new one takes from a
 * config.yaml beside it the keys turri reads too.
 */

/** A vendor whose models the quick start config is filled in with. */
export type Vendor = "anthropic" | "openai" | "google" | "amazon-bedrock" | "claude-code" | "other";

/** Whose models Amazon Bedrock serves: the maker a model's id names after its geography - anthropic, openai, xai, meta... */
export type BedrockMaker = string;

/**
 * Amazon Bedrock's choice: the geography of the inference profile the models run in, and whose they are - read from the
 * models when they are given, Anthropic's when nothing says.
 */
export interface BedrockChoice {
  maker?: BedrockMaker;
  region: string;
}

/** The three models a config names: the one you talk to, the one that codes, and a strong one for the judging examples. */
export interface ModelSet {
  harness: string;
  coding: string;
  strong: string;
}

/** The two models given, full specs without a thinking level - `amazon-bedrock/global.xai.grok-4.7`; strong is harness unless named. */
/** The two models given in place of a vendor's - the strong one, the judging examples', the harness model unless named. */
export type ModelPair = Omit<ModelSet, "strong"> & { strong?: string };

/** The makers turri has a pair of its own for on Bedrock. */
/** The makers turri has a pair of its own for on Bedrock. */
export type PresetMaker = "anthropic" | "openai";

/** The geographies turri's own pair for each maker is served in - the first the default. Every other: bedrockMakers. */
export const BEDROCK_REGIONS: Record<PresetMaker, string[]> = {
  anthropic: ["global", "us", "eu", "jp", "au"],
  openai: ["global", "us"],
};

/** The geographies an inference profile's id starts with, in the order they are offered. */
export const BEDROCK_GEOGRAPHIES = ["global", "us", "eu", "jp", "au", "apac", "in", "ca", "us-gov"];

/** A Bedrock model whose id names no geography: served in the AWS region it is called in. */
export const BEDROCK_IN_REGION = "in-region";

/** An AWS region in each geography, for AWS_REGION: pi calls Bedrock there - us-east-1 when nothing names another. */
const AWS_REGION_IN: Record<string, string> = {
  global: "us-east-1",
  us: "us-east-1",
  eu: "eu-central-1",
  jp: "ap-northeast-1",
  au: "ap-southeast-2",
  apac: "ap-southeast-1",
  in: "ap-south-1",
  ca: "ca-central-1",
  "us-gov": "us-gov-west-1",
};

/** The AWS region to call a geography's models in - AWS_REGION's value. */
export function bedrockAwsRegion(geography: string): string {
  return AWS_REGION_IN[geography] ?? "us-east-1";
}

/**
 * Whether a geography's models need AWS_REGION set: every one but global, us and in-region, which pi's us-east-1 serves.
 * pi calls Bedrock in AWS_REGION, else - with an AWS_PROFILE - the profile's region, else us-east-1. It pins eu's
 * endpoint itself only with neither AWS_REGION nor AWS_PROFILE set, so eu needs it too.
 */
export function bedrockNeedsAwsRegion(geography: string): boolean {
  return !["global", "us", BEDROCK_IN_REGION].includes(geography);
}

/** Where a Bedrock model is served and whose it is, from its id or spec: `global.xai.grok-4.7` - global, xai; `meta.llama4` - in-region, meta. */
export function bedrockPlaceOf(model: string): { geography: string; maker: BedrockMaker } {
  const [first = "", second = ""] = model.replace(/^amazon-bedrock\//, "").split(".");
  return BEDROCK_GEOGRAPHIES.includes(first) ? { geography: first, maker: second } : { geography: BEDROCK_IN_REGION, maker: first };
}

/** A maker's name, as the messages and questions say it. */
const MAKER_LABELS: Record<string, string> = {
  anthropic: "Anthropic",
  openai: "OpenAI",
  google: "Google",
  xai: "xAI",
  meta: "Meta",
  mistral: "Mistral",
  qwen: "Qwen",
  deepseek: "DeepSeek",
  amazon: "Amazon",
  moonshot: "Moonshot",
  moonshotai: "Moonshot AI",
  zai: "Z.ai",
  minimax: "MiniMax",
  nvidia: "NVIDIA",
  writer: "Writer",
};

/** A maker's - or a provider's - name, as the messages say it: xAI for xai; its id when turri has no name for it. */
export function makerLabel(maker: string): string {
  return MAKER_LABELS[maker] ?? maker;
}

/** A maker pi's catalogue serves on Bedrock, and the geographies it serves its chat models in - in the order they are offered. */
export interface BedrockOffer {
  maker: BedrockMaker;
  label: string;
  regions: string[];
}

/** Bedrock's chat models in pi's catalogue. */
const bedrockChat = (catalogue: ModelCatalogue) => catalogue.models("amazon-bedrock").filter((model) => model.type === "chat");

/** Every maker pi's catalogue serves on Bedrock - Anthropic and OpenAI first, the rest by name - with their geographies. */
export function bedrockMakers(catalogue: ModelCatalogue): BedrockOffer[] {
  const regions = new Map<string, Set<string>>();
  for (const model of bedrockChat(catalogue)) {
    const { geography, maker } = bedrockPlaceOf(model.id);
    if (maker === "") continue;
    regions.set(maker, (regions.get(maker) ?? new Set()).add(geography));
  }
  const order = [...BEDROCK_GEOGRAPHIES, BEDROCK_IN_REGION];
  const first = (maker: string) => (maker === "anthropic" ? 0 : maker === "openai" ? 1 : 2);
  return [...regions]
    .map(([maker, served]) => ({ maker, label: makerLabel(maker), regions: order.filter((region) => served.has(region)) }))
    .sort((a, b) => first(a.maker) - first(b.maker) || a.label.localeCompare(b.label));
}

/** A maker's chat models in a geography, as pi's catalogue has them on Bedrock. */
export function bedrockModelsIn(catalogue: ModelCatalogue, choice: Required<BedrockChoice>): CatalogueModel[] {
  return bedrockChat(catalogue).filter((model) => {
    const place = bedrockPlaceOf(model.id);
    return place.maker === choice.maker && place.geography === choice.region;
  });
}

/** Whether turri's own pair for the maker is served in the geography. */
export function hasPreset(choice: BedrockChoice): choice is { maker?: PresetMaker; region: string } {
  const maker = choice.maker ?? BEDROCK_DEFAULT.maker;
  return (maker === "anthropic" || maker === "openai") && BEDROCK_REGIONS[maker].includes(choice.region);
}

/** turri's own pair on Bedrock for a maker in a geography: Opus 5.5 and Haiku 5.5, or GPT-6 Astra and Luna. */
export function bedrockModels(choice: { maker?: PresetMaker; region: string }): ModelSet {
  const at = (id: string) => `amazon-bedrock/${choice.region}.${id}`;
  return (choice.maker ?? "anthropic") === "anthropic"
    ? { harness: at("anthropic.claude-opus-5-5"), coding: at("anthropic.claude-haiku-5-5"), strong: at("anthropic.claude-opus-5-5") }
    : { harness: at("openai.gpt-6-astra"), coding: at("openai.gpt-6-luna"), strong: at("openai.gpt-6.1-sol") };
}

/**
 * The pair to offer for a maker in a geography: turri's own where it has one; else, from pi's catalogue, the strongest
 * that reasons to talk to - price standing in for strength - and the cheapest costing at least a fifth of it to code,
 * ties to the newest. Undefined when the catalogue has none of the maker's models there.
 */
export function bedrockDefaultModels(catalogue: ModelCatalogue, choice: BedrockChoice): ModelSet | undefined {
  if (hasPreset(choice)) return bedrockModels(choice);
  const models = bedrockModelsIn(catalogue, { maker: choice.maker ?? BEDROCK_DEFAULT.maker, region: choice.region });
  if (models.length === 0) return undefined;
  const price = (model: CatalogueModel) => model.cost.input + model.cost.output;
  const newest = (a: CatalogueModel, b: CatalogueModel) => b.id.localeCompare(a.id, undefined, { numeric: true });
  const reasoning = models.some((model) => model.reasoning) ? models.filter((model) => model.reasoning) : models;
  const talk = [...reasoning].sort((a, b) => price(b) - price(a) || newest(a, b))[0]!;
  const code = models.filter((model) => price(model) >= price(talk) / 5).sort((a, b) => price(a) - price(b) || newest(a, b))[0]!;
  const spec = (model: CatalogueModel) => `amazon-bedrock/${model.id}`;
  return { harness: spec(talk), coding: spec(code), strong: spec(talk) };
}

/** Bedrock's default: Anthropic's models, anywhere. */
export const BEDROCK_DEFAULT: Required<BedrockChoice> = { maker: "anthropic", region: "global" };

/** A vendor's own pair, and how it is named. */
export interface VendorPreset {
  label: string;
  /** The model you talk to: it writes the specs and plans the work. */
  harness: string;
  /** The smaller, cheaper one that writes the code. */
  coding: string;
  /** A strong model for the commented-out judge, reviewer and debugger examples. */
  strong: string;
  /** The environment variables pi reads the vendor's keys from - pi's own names (pi.dev, providers). */
  keys: Array<{ vendor: string; variable: string }>;
}

export const VENDORS: Record<Vendor, VendorPreset> = {
  anthropic: {
    label: "Anthropic",
    harness: "anthropic/claude-opus-5-5",
    coding: "anthropic/claude-haiku-5-5",
    strong: "anthropic/claude-sonnet-5-5",
    keys: [{ vendor: "Anthropic", variable: "ANTHROPIC_API_KEY" }],
  },
  openai: {
    label: "OpenAI",
    harness: "openai/gpt-6-astra",
    coding: "openai/gpt-6-luna",
    strong: "openai/gpt-6.1-sol",
    keys: [{ vendor: "OpenAI", variable: "OPENAI_API_KEY" }],
  },
  google: {
    label: "Google",
    harness: "google/gemini-3.1-pro-preview",
    coding: "google/gemini-3.1-flash-lite",
    strong: "google/gemini-3.1-pro-preview",
    keys: [{ vendor: "Google", variable: "GEMINI_API_KEY" }],
  },
  // Any maker's models on AWS - whose, where and which, is asked: this is the default, Anthropic's anywhere.
  "amazon-bedrock": {
    label: "Amazon Bedrock",
    ...bedrockModels({ maker: "anthropic", region: BEDROCK_DEFAULT.region }),
    keys: [{ vendor: "AWS", variable: "AWS_PROFILE" }],
  },
  // A Claude Pro or Max subscription, through Claude Code: its pi extension's provider (installed-providers.ts), no key.
  "claude-code": {
    label: "Claude subscription",
    harness: "claude-code/claude-opus-5-5",
    coding: "claude-code/claude-sonnet-5",
    strong: "claude-code/claude-opus-5-5",
    keys: [],
  },
  // A mix - the strongest to talk to, a cheap one to code - and the starting point for any other provider pi supports.
  other: {
    label: "Other",
    harness: "anthropic/claude-opus-5-5",
    coding: "google/gemini-3.1-flash-lite",
    strong: "google/gemini-3.1-pro-preview",
    keys: [
      { vendor: "Anthropic", variable: "ANTHROPIC_API_KEY" },
      { vendor: "Google", variable: "GEMINI_API_KEY" },
    ],
  },
};

/** A config line's text, padded to where its comment starts - at least one space before it. */
const column = (text: string, width: number) => (text.length >= width ? `${text} ` : text.padEnd(width));

/** How hard the model you talk to thinks, as written: the conversation, the planner and the rest of its side. */
const HARNESS_THINKING = "medium";

/** A role's commented-out entry: its model, and the thinking it has unless one is named - as turri runs it unset. */
function role(name: AgentRole, model: string | undefined, comment: string): string {
  const fields = [...(model !== undefined ? [`model: ${model}`] : []), `thinking: ${ROLE_THINKING[name]}`].join(", ");
  return `${column(`#   ${name}: { ${fields} }`, 72)}# ${comment}`;
}

/** A vendor's three models - for Bedrock, turri's own pair for the maker and geography chosen. */
function modelsOf(vendor: Vendor, bedrock?: BedrockChoice): ModelSet {
  if (vendor !== "amazon-bedrock") return VENDORS[vendor];
  const choice = bedrock ?? BEDROCK_DEFAULT;
  if (!hasPreset(choice)) throw new Error(`turri has no pair of its own for ${choice.maker ?? BEDROCK_DEFAULT.maker}'s models on Bedrock (${choice.region}): name the two models`);
  return bedrockModels(choice);
}

/** The two model lines: the one you talk to thinking medium, the coding one low - their comments in one column. */
function modelLines(harness: string, coding: string): [string, string] {
  const width = Math.max(46, `harness-model: ${harness}:${HARNESS_THINKING}`.length + 2, `coding-model: ${coding}:${ROLE_THINKING.coding}`.length + 2);
  return [
    `${column(`harness-model: ${harness}:${HARNESS_THINKING}`, width)}# you talk to it: it writes the specs and plans the work`,
    `${column(`coding-model: ${coding}:${ROLE_THINKING.coding}`, width)}# it writes the code`,
  ];
}

/**
 * A config.turri.yaml with its two models set to these lines, and nothing else changed: each key's line - and the lines
 * indented under it, when it is written as a block - replaced where it is, or put at the top when it is not there.
 */
export function withModels(text: string, lines: [string, string]): string {
  let out = text.split("\n");
  const missing: string[] = [];
  for (const [key, line] of [["harness-model", lines[0]], ["coding-model", lines[1]]] as const) {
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

/**
 * What turri does with each setting the config leaves out, written into the quick start config so it says so. They
 * must stay what the code falls back to - tests/init-config.test.ts holds them to the constants they mirror.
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

/** How many pulses run at once without a setting: half this machine's cores, one to four - as regenerate/jobs.ts has it. */
export function defaultParallel(cores: number = availableParallelism()): number {
  return Math.min(4, Math.max(1, Math.floor(cores / 2)));
}

/** The quick start config.turri.yaml for a vendor's models - for Bedrock, the maker and geography chosen - or the models given. */
export function quickStartConfig(vendor: Vendor = "other", bedrock?: BedrockChoice, models?: ModelSet): string {
  const { harness, coding, strong } = models ?? modelsOf(vendor, bedrock);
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
    "# Whether the coding agent and the reviewer can put a bug in the code for one run of the unit tests (can_it_fail),",
    "# to see that a test catches it - on a copy of the code, or in place and put back after.",
    `mutation-testing: ${DEFAULTS.mutationTesting}`,
    "",
    "# Whether turri stops a running pulse the spec has moved on from. false: it lands, the change regenerated on top.",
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
    `parallel-jobs: ${defaultParallel()}`,
    "",
    "# Tokens of work an agent holds before it is compacted between turns; at least 1000.",
    `compact-at: ${DEFAULTS.compactAt}`,
    "",
    "# How big a pulse may be: the most functional specs the planner groups into one, and the most lines of spec - its",
    "# functional specs with the definitions they bring - before a group is split again.",
    "# Set pulse-mode to module to regenerate each module in one whole pulse, skipping the planner.",
    "# pulse-mode: auto",
    `max-specs-per-pulse: ${DEFAULTS.maxSpecsPerPulse}`,
    `max-lines-per-pulse: ${DEFAULTS.maxLinesPerPulse}`,
    "",
    "# Rules left out of the spec-writing agents' prompts - the files of genome/rules/, without .md. The integration rules",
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
    "# it, and capture copies what of it is not code or tests into base/, named as base-folder.",
    "# capture-from: ..",
    "",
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
    "",
  ].join("\n");
}

/** The quick start config for the mix of vendors: what turri wrote before it asked. */
export const QUICK_START_CONFIG = quickStartConfig("other");

/** A capture without a config starts with init-config's settings. Resolve an omitted model from the vendor's pair,
 * including the maker and geography on Bedrock, just as the wizard does. */
export async function quickStartForCapture(harness?: string, coding?: string): Promise<string> {
  if (harness && coding) return quickStartConfig("other", undefined, { harness, coding, strong: harness });
  const spec = harness ?? coding;
  const provider = spec?.split("/")[0] ?? (process.env.AWS_BEARER_TOKEN_BEDROCK || process.env.AWS_PROFILE || process.env.CLAUDE_CODE_USE_BEDROCK === "1" ? "amazon-bedrock" : "other");
  // A custom provider has no default pair. Stay on its named model rather than switching providers.
  if (!Object.hasOwn(VENDORS, provider) && spec) return quickStartConfig("other", undefined, { harness: spec, coding: spec, strong: spec });
  const vendor = provider as Vendor;
  const place = vendor === "amazon-bedrock" && spec ? bedrockPlaceOf(spec) : undefined;
  const chosen = await chosenModels({ vendor, ...(place ? { bedrock: { maker: place.maker, region: place.geography } } : {}) });
  if ("problem" in chosen) throw new Error(chosen.problem);
  const models = chosen.models;
  return quickStartConfig(vendor, chosen.bedrock, { ...models, harness: harness ?? models.harness, coding: coding ?? models.coding });
}

/** A vendor from what was typed: its number in the list, or its name. */
export function vendorOf(answer: string): Vendor | undefined {
  const typed = answer.trim().toLowerCase();
  const names = Object.keys(VENDORS) as Vendor[];
  const byNumber = /^\d+$/.test(typed) ? names[Number(typed) - 1] : undefined;
  if (typed === "bedrock" || typed === "aws") return "amazon-bedrock";
  if (typed === "claude" || typed === "subscription" || typed === "claude code") return "claude-code";
  return byNumber ?? names.find((name) => name === typed || VENDORS[name].label.toLowerCase() === typed);
}

/** The makers offered, as numbered: pi's catalogue's, or without it turri's two. */
function makersOffered(catalogue?: ModelCatalogue): BedrockOffer[] {
  return catalogue !== undefined
    ? bedrockMakers(catalogue)
    : (Object.keys(BEDROCK_REGIONS) as PresetMaker[]).map((maker) => ({ maker, label: makerLabel(maker), regions: BEDROCK_REGIONS[maker] }));
}

/** Bedrock's maker from what was typed: its number in the list - with no catalogue, 1 Anthropic, 2 OpenAI - or its name. */
export function bedrockMakerOf(answer: string, catalogue?: ModelCatalogue): BedrockMaker | undefined {
  const typed = answer.trim().toLowerCase();
  const offered = makersOffered(catalogue);
  const byNumber = /^\d+$/.test(typed) ? offered[Number(typed) - 1] : undefined;
  return (byNumber ?? offered.find((offer) => offer.maker === typed || offer.label.toLowerCase() === typed))?.maker;
}

/** A geography the maker's models are served in, from what was typed: its number in the list, or its name - pi's catalogue's, or without it turri's pair's. */
export function bedrockRegionOf(maker: BedrockMaker, answer: string, catalogue?: ModelCatalogue): string | undefined {
  const typed = answer.trim().toLowerCase();
  const regions = makersOffered(catalogue).find((offer) => offer.maker === maker)?.regions ?? [];
  return (/^\d+$/.test(typed) ? regions[Number(typed) - 1] : undefined) ?? regions.find((region) => region === typed);
}

/** The shell profile an exported key is kept in, for the shell this person uses. */
function shellProfile(): string {
  const shell = basename(process.env.SHELL ?? "");
  if (shell === "zsh") return "~/.zshrc";
  if (shell === "fish") return "~/.config/fish/config.fish";
  return "~/.bashrc";
}

/** How to sign in to the vendor's models, as pi takes them: a key in the environment, or /login - a few lines. */
function signInText(vendor: Vendor, bedrock?: BedrockChoice, models?: ModelSet, paint: Paint = PLAIN_PAINT): string[] {
  // Models given on another vendor's terms - other's, a provider of their own: the keys of the providers they name.
  const providers = models !== undefined && vendor === "other" ? [...new Set([models.harness, models.coding].map((model) => model.split("/")[0]!))] : [];
  // A provider a pi extension brings - a Claude subscription through Claude Code: no key, its extension and its own sign-in.
  const extensions = (vendor === "other" ? providers : [vendor]).flatMap((provider) => (EXTENSION_PROVIDERS[provider] !== undefined ? [EXTENSION_PROVIDERS[provider]!] : []));
  if (extensions.length > 0 && (vendor !== "other" || extensions.length === providers.length)) {
    return extensions.flatMap((extension) => [
      paint.bold(`Set up ${extension.label}`),
      `  ${paint.accent(extension.install)}   ${paint.muted("its pi extension: turri finds what pi has installed")}`,
      `  ${paint.muted(extension.signIn)}`,
    ]);
  }
  const keys =
    providers.length > 0
      ? providers.flatMap((provider) => (provider in VENDORS && provider !== "other" && provider !== "amazon-bedrock" ? VENDORS[provider as Vendor].keys : [{ vendor: makerLabel(provider), variable: "" }]))
      : VENDORS[vendor].keys;
  const windows = process.platform === "win32";
  const set = (variable: string, value = "...") => paint.accent(windows ? `setx ${variable} "${value}"` : `export ${variable}=${value}`);
  // Bedrock's are several; a vendor's own key is one, or the mix's two.
  const several = vendor === "amazon-bedrock" || keys.length > 1;
  const keep = windows
    ? `setx keeps ${several ? "them" : "it"} for new terminals - open one before you run turri.`
    : `Add ${several ? "them" : "it"} to ${shellProfile()} to keep ${several ? "them" : "it"}.`;
  if (vendor === "amazon-bedrock") {
    const geography = (bedrock ?? BEDROCK_DEFAULT).region;
    const region = bedrockAwsRegion(geography);
    return [
      paint.bold("Sign in to AWS"),
      `  ${set("AWS_PROFILE")}   ${paint.muted("your profile (aws configure, or aws sso login)")}`,
      `  ${paint.muted("or, instead of a profile, a Bedrock API key:")} ${set("AWS_BEARER_TOKEN_BEDROCK")}`,
      "",
      paint.muted(keep),
      // The region is turri's to set (bedrock-region.ts): said, not asked for.
      ...(bedrockNeedsAwsRegion(geography)
        ? [paint.muted(`turri calls ${geography}'s models in ${region}. AWS_REGION, set, overrides it - and so does your AWS profile's region, when it is in ${geography}.`)]
        : []),
      paint.muted("Your AWS account needs access to the models: Bedrock console, model access."),
    ];
  }
  return [
    paint.bold(`Sign in to ${keys.map((key) => key.vendor).join(" and ")}`),
    ...keys.map((key) => (key.variable !== "" ? `  ${set(key.variable)}` : `  ${paint.muted(`the key pi reads for ${key.vendor} - https://pi.dev`)}`)),
    "",
    paint.muted(`${keep} Or sign in with turri login - /login in the chat.`),
    ...(vendor === "other" && models === undefined ? [paint.muted("Another provider: change the two models to any pi supports, and set its key - https://pi.dev.")] : []),
  ];
}

/**
 * How to sign in to a pair of models' providers, as initConfig says it once it writes them - for models already written:
 * the vendor and Bedrock's maker and geography read from the models.
 */
export function signInHelp(models: ModelPair, paint: Paint = PLAIN_PAINT): string {
  const providers = [...new Set([models.harness, models.coding].map((spec) => spec.split("/")[0]!))];
  const vendor: Vendor = providers.length === 1 && Object.hasOwn(VENDORS, providers[0]!) ? (providers[0] as Vendor) : "other";
  const place = vendor === "amazon-bedrock" ? bedrockPlaceOf(models.harness) : undefined;
  return signInText(vendor, place !== undefined ? { maker: place.maker, region: place.geography } : undefined, { ...models, strong: models.strong ?? models.harness }, paint).join("\n");
}

/** Names joined as a sentence says them: "a", "a and b", "a, b and c". */
const and = (names: string[]) => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);

/**
 * Whose models these are, in the message - from the models written: "OpenAI's models", "a mix of models", "xAI's models
 * on Amazon Bedrock (global)", "Anthropic's and OpenAI's models" for a pair of two providers given.
 */
function whose(vendor: Vendor, models: ModelSet, given: boolean): string {
  const pair = [models.harness, models.coding];
  if (vendor === "amazon-bedrock") {
    const places = pair.map(bedrockPlaceOf);
    const makers = [...new Set(places.map((place) => `${makerLabel(place.maker)}'s`))];
    return `${and(makers)} models on Amazon Bedrock (${[...new Set(places.map((place) => place.geography))].join(", ")})`;
  }
  if (vendor === "claude-code") return "your Claude subscription's models, through Claude Code";
  if (vendor !== "other") return `${VENDORS[vendor].label}'s models`;
  if (!given) return "a mix of models";
  return `${and([...new Set(pair.map((model) => `${makerLabel(model.split("/")[0]!)}'s`))])} models`;
}

/** The thinking levels a spec may end with - not part of a model given to init-config. */
const THINKING = /:(off|minimal|low|medium|high|xhigh|max)$/;

/** Why a model given cannot be written - or undefined when pi's catalogue has it as a chat model. */
function notInCatalogue(spec: string, catalogue: ModelCatalogue): string | undefined {
  const slash = spec.indexOf("/");
  if (slash <= 0) return `${spec} is not provider/model-id - amazon-bedrock/global.xai.grok-4.7, say.`;
  const [provider, id] = [spec.slice(0, slash), spec.slice(slash + 1)];
  const known = catalogue.models(provider);
  const model = known.find((entry) => entry.id === id);
  if (model === undefined) {
    if (THINKING.test(id) && known.some((entry) => entry.id === id.replace(THINKING, ""))) return `${spec} names a thinking level: give the model alone, ${spec.replace(THINKING, "")} - turri writes how hard each thinks.`;
    if (known.length === 0) {
      const extension = EXTENSION_PROVIDERS[provider];
      return extension !== undefined
        ? `${spec} is not in pi's model catalogue: ${provider} - ${extension.label} - comes with a pi extension that is not installed: ${extension.install}`
        : `${spec} is not in pi's model catalogue: pi knows no provider ${provider}.`;
    }
    const close = closestModels(id, known.filter((entry) => entry.type === "chat").map((entry) => entry.id));
    return `${spec} is not in pi's model catalogue${close.length > 0 ? ` - did you mean ${close.map((other) => `${provider}/${other}`).join(", ")}?` : "."}`;
  }
  if (model.type !== "chat") return `${spec} is pi's ${model.type} model, not a chat model: turri's agents need one to talk to.`;
  return undefined;
}

/** Whose models a vendor's are: the provider its specs start with. */
const providerOf = (vendor: Vendor) => (vendor === "other" ? undefined : vendor);

/**
 * The models to write, and the vendor and Bedrock choice they are written for - or what is wrong with what was given:
 * models given, checked against pi's catalogue; a Bedrock maker or geography turri has no pair of its own for, the
 * catalogue's default pair; otherwise the vendor's own, as before, no catalogue read.
 */
async function chosenModels(options: InitConfigOptions): Promise<{ vendor: Vendor; bedrock?: BedrockChoice; models: ModelSet; given: boolean } | { problem: string }> {
  const catalogue = async () => options.catalogue ?? (await piModelCatalogue());
  if (options.models !== undefined) {
    const { harness, coding } = options.models;
    const models: ModelSet = { harness, coding, strong: options.models.strong ?? harness };
    const known = await catalogue();
    const problems = [...new Set([models.harness, models.coding, models.strong])].map((spec) => notInCatalogue(spec, known)).filter((problem) => problem !== undefined);
    if (problems.length > 0) return { problem: problems.join("\n") };
    const providers = [...new Set(Object.values(models).map((spec) => spec.split("/")[0]!))];
    const vendor = options.vendor ?? (providers.length === 1 && providers[0]! in VENDORS ? (providers[0] as Vendor) : "other");
    const wrong = [...new Set(Object.values(models))].filter((spec) => providerOf(vendor) !== undefined && spec.split("/")[0] !== providerOf(vendor));
    if (wrong.length > 0) return { problem: `${wrong.join(", ")} ${wrong.length === 1 ? "is not" : "are not"} ${VENDORS[vendor].label}'s: with vendor ${vendor}, every model is ${vendor}/... - or leave the vendor out.` };
    if (vendor !== "amazon-bedrock") return { vendor, models, given: true };
    const places = [models.harness, models.coding].map(bedrockPlaceOf);
    const region = options.bedrock?.region ?? places[0]!.geography;
    if (!places.some((place) => place.geography === region)) return { problem: `Neither model is served in ${region} on Bedrock: ${models.harness} and ${models.coding} are ${and([...new Set(places.map((place) => place.geography))])}'s.` };
    const maker = options.bedrock?.maker ?? places[0]!.maker;
    if (!places.some((place) => place.maker === maker)) return { problem: `Neither model is ${makerLabel(maker)}'s: ${models.harness} and ${models.coding}.` };
    return { vendor, bedrock: { maker, region }, models, given: true };
  }
  const vendor = options.vendor ?? "other";
  if (vendor !== "amazon-bedrock") return { vendor, models: modelsOf(vendor), given: false };
  const bedrock: Required<BedrockChoice> = { maker: options.bedrock?.maker ?? BEDROCK_DEFAULT.maker, region: options.bedrock?.region ?? BEDROCK_DEFAULT.region };
  if (hasPreset(bedrock)) return { vendor, bedrock, models: bedrockModels(bedrock), given: false };
  const known = await catalogue();
  const offer = bedrockMakers(known).find((entry) => entry.maker === bedrock.maker);
  if (offer === undefined) return { problem: `pi's catalogue has no models of ${makerLabel(bedrock.maker)}'s on Amazon Bedrock.` };
  const models = bedrockDefaultModels(known, bedrock);
  if (models === undefined) return { problem: `Amazon Bedrock serves ${offer.label}'s models in ${and(offer.regions)}, not ${bedrock.region}.` };
  return { vendor, bedrock, models, given: false };
}

/**
 * What a config.yaml in `folder` says that turri reads too - another tool's testing scripts, say - by turri's names
 * (`template_dir` read as `template-dir`), in the file's order; and the keys it leaves, turri reading none of them. The
 * two models are the vendor's, so they are not taken.
 */
export function sharedWithLegacy(folder: string): { carried: Array<[string, unknown]>; left: string[] } {
  const path = join(folder, LEGACY_CONFIG_FILE);
  if (!existsSync(path)) return { carried: [], left: [] };
  let raw: unknown;
  try {
    raw = loadYaml(readFileSync(path, "utf8"));
  } catch {
    return { carried: [], left: [] };
  }
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return { carried: [], left: [] };
  const known = new Set<string>(Object.values(CONFIG_KEYS));
  const models = new Set<string>([CONFIG_KEYS.harnessModel, CONFIG_KEYS.codingModel, "model"]);
  const carried: Array<[string, unknown]> = [];
  const left: string[] = [];
  for (const [written, value] of Object.entries(raw as Record<string, unknown>)) {
    const key = written.replace(/_/g, "-");
    if (models.has(key) || value === null || value === undefined) continue;
    if (known.has(key)) carried.push([key, value]);
    else left.push(written);
  }
  return { carried, left };
}

/** How what init-config says is coloured: what to look at, what was done, what can be skimmed, and bold. */
export interface Paint {
  accent: (text: string) => string;
  success: (text: string) => string;
  muted: (text: string) => string;
  bold: (text: string) => string;
}

/** No colour at all: the text as it is. */
export const PLAIN_PAINT: Paint = { accent: (text) => text, success: (text) => text, muted: (text) => text, bold: (text) => text };

export interface InitConfigOptions {
  /** Write the whole file again, not only the project models. */
  force?: boolean;
  /** Whose models: read from the models when they are given, other when nothing says. */
  vendor?: Vendor;
  /** On Amazon Bedrock: the geography, and whose models - read from the models when they are given. */
  bedrock?: BedrockChoice;
  /** The two models - any pair pi's catalogue has as chat models - in place of the vendor's own. */
  models?: ModelPair;
  /** pi's catalogue, to check the models against - read from pi when it is needed and not given. */
  catalogue?: ModelCatalogue;
  /** How the message is coloured: plain unless given - `turri login` gives turri's colours for a terminal. */
  paint?: Paint;
  /**
   * Write the person's global config, `~/.turri/config.turri.yaml`, not the project's: read under every project's
   * config.turri.yaml, which overrides any key of it. `dir` is not read.
   */
  global?: boolean;
  /**
   * The folder every module is built in, by path from `dir` - `..` for a project in `plain/` inside an existing
   * codebase, as `openProject` sets one up: written as `build-into:`, `dir` made when it is not there.
   */
  buildInto?: string;
  /**
   * The codebase the project is captured from, by path from `dir` - `..` for a project in `plain/` inside an existing
   * codebase, as `openProject` sets one up: written as `capture-from:`, `dir` made when it is not there.
   */
  captureFrom?: string;
  /**
   * The two models are the person's global config's (`globalModels`), given as `models`: the project's file names none of
   * its own - its two lines commented out - so it reads them from there, as every project does, and follows a change to them.
   */
  modelsFromGlobal?: boolean;
}

/**
 * What initConfig did: written or not, and what it says of it - whole, and once written in its parts, for a front end
 * that does the sign-in itself between them: what was written, how to sign in to the models, what to do next.
 */
export interface InitConfigResult {
  written: boolean;
  message: string;
  parts?: { written: string; signIn: string; next: string };
  /** The file written. */
  path?: string;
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

/**
 * Write the quick start config.turri.yaml in `dir`, with what a config.yaml beside it says that turri reads too. One already
 * there gets the new project models, keeping turn limits and other settings; `force` writes the
 * whole of it again. Says what it did; a model pi's catalogue does not have writes nothing and says so.
 */
export async function initConfig(dir: string, options: InitConfigOptions = {}): Promise<InitConfigResult> {
  const chosen = await chosenModels(options);
  if ("problem" in chosen) return { written: false, message: chosen.problem };
  const paint = options.paint ?? PLAIN_PAINT;
  const { vendor, bedrock, models, given } = chosen;
  const global = options.global === true;
  const folder = global ? globalConfigDir() : resolve(dir);
  if (global || options.buildInto !== undefined || options.captureFrom !== undefined) mkdirSync(folder, { recursive: true });
  // The modules' old files, config.<module>.yaml, copied to their new names; config.turri.yaml is written below.
  else adoptLegacyConfig(folder, { projectFile: false });
  const path = join(folder, CONFIG_FILE);
  const existing = existsSync(path) && options.force !== true;
  const { harness, coding } = models;
  const lines = modelLines(harness, coding);
  // A new file takes what a config.yaml beside it - another tool's, say - says that turri reads too: its testing scripts, say.
  const shared = existing || global ? { carried: [], left: [] } : sharedWithLegacy(folder);
  let config = existing
    ? withModels(readFileSync(path, "utf8"), lines)
    : shared.carried.reduce((text, [key, value]) => withTopLevelValue(text, key, value), quickStartConfig(vendor, bedrock, models));
  // Active chat/coding entries take precedence over the top-level pair. The pair just selected must take effect there too.
  for (const [role, value] of [["chat", `${harness}:${HARNESS_THINKING}`], ["coding", `${coding}:${ROLE_THINKING.coding}`]] as const) {
    const key = `models.${role}`;
    const old = currentValue(config, key);
    if (old !== undefined && old !== value) config = withSetting(config, key, value);
  }
  const buildInto = global ? undefined : options.buildInto;
  const captureFrom = global ? undefined : options.captureFrom;
  if (options.modelsFromGlobal === true && !global) {
    // The project names no models of its own: its two lines say where they come from instead - in a new file, or one
    // whose models give way to the global config's.
    for (const key of [CONFIG_KEYS.harnessModel, CONFIG_KEYS.codingModel]) {
      config = config.replace(new RegExp(`^${key}:.*$`, "m"), `# ${key}: your global ${shownGlobalConfigFile()}'s - set it here to override it for this project`);
    }
  }
  // Each in the template's place for it, its comment above it: the commented line is the one set.
  for (const [key, value] of [[CONFIG_KEYS.captureFrom, captureFrom], [CONFIG_KEYS.buildInto, buildInto]] as const) {
    if (value === undefined) continue;
    const commented = new RegExp(`^# ${key}:.*$`, "m");
    config = commented.test(config) ? config.replace(commented, `${key}: ${value}`) : withSetting(config, key, value);
  }
  writeFileSync(path, config);
  const fromGlobal = options.modelsFromGlobal === true && !global;
  const here = global || resolve(process.cwd()) === folder;
  const shownPath = global ? shownGlobalConfigFile() : path;
  // From the global config, as it names them - its thinking its own; otherwise as written here.
  const [talk, code] = [harness, coding].map((model, at) => (fromGlobal ? model : `${model}:${at === 0 ? HARNESS_THINKING : ROLE_THINKING.coding}`));
  const written = [
    "",
    `${paint.success("✓")} ${existing ? `Set the project models in ${paint.bold(shownPath)}` : `Wrote ${paint.bold(shownPath)}`}`,
    `  ${paint.muted(fromGlobal ? `with your models from ${shownGlobalConfigFile()} - the project names none of its own` : `with ${whose(vendor, models, given)}${existing ? " - everything else in it left as it was (--force writes it all again)" : ""}`)}`,
    "",
    `  ${paint.muted("you talk to")}   ${talk}`,
    `  ${paint.muted("it codes")}      ${code}`,
    ...(captureFrom !== undefined && buildInto === undefined ? [`  ${paint.muted("it captures")}   ${resolve(folder, captureFrom)} ${paint.muted(`(capture-from: ${captureFrom}) - regenerated in plain_modules/, the codebase never written`)}`] : []),
    ...(buildInto !== undefined ? [`  ${paint.muted("it builds in")}  ${resolve(folder, buildInto)} ${paint.muted(`(build-into: ${buildInto}) - on the code there, never over it`)}`] : []),
    ...(shared.carried.length > 0
      ? [
          "",
          paint.muted(
            `Took from ${LEGACY_CONFIG_FILE} what turri reads too - ${shared.carried.map(([key]) => key).join(", ")}.` +
              (shared.left.length > 0 ? ` Not taken, turri does not read them: ${shared.left.join(", ")}.` : ""),
          ),
        ]
      : []),
    "",
  ];
  // Its models are the ones turri already runs on: signed in to already.
  const signIn = fromGlobal ? [] : [...signInText(vendor, bedrock, given ? models : undefined, paint), ""];
  const next = [
    paint.bold("Then"),
    ...(here ? [] : [`  ${paint.accent(`cd ${folder}`)}`]),
    `  ${paint.accent("turri doctor")}   ${paint.muted("validates your login, and checks everything else turri needs")}`,
    `  ${paint.accent("turri")}`,
    "",
    paint.muted(
      global
        ? "turri reads this config under every project's config.turri.yaml: a project's own file overrides any key of it."
        : `turri reads this config when it starts in ${here ? "this folder" : folder} or one below it, over your global ${shownGlobalConfigFile()} when you have one.`,
    ),
    paint.muted(`Every other setting is in the file at its default - docs/config.md has them all.`),
    "",
  ];
  return {
    written: true,
    message: [...written, ...signIn, ...next].join("\n"),
    parts: { written: written.join("\n"), signIn: signIn.join("\n"), next: next.join("\n") },
    path,
  };
}

/** A model's price, as the list of models shows it: dollars a million tokens in and out. */
export const priced = (model: CatalogueModel) => `$${model.cost.input}/$${model.cost.output} a million tokens in/out${model.reasoning ? "" : ", no reasoning"}`;

/** What the choice of vendor asked: the vendor, and for Amazon Bedrock whose, where and which two. */
export interface Asked {
  /** Left out with the models named: read from them. */
  vendor?: Vendor;
  bedrock?: BedrockChoice;
  models?: ModelPair;
}
