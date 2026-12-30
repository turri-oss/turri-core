// Settings catalogue, input parsing, raw/typed inspection, comment-preserving editing and options.
// func-id: [settings-catalogue, parse-setting-input, inspect-setting, edit-settings-text, clean-settings-text, persist-settings, setting-overrides, setting-options]
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { dump as dumpYaml } from "js-yaml";
import { ruleFiles } from "../prompts/index.ts";
import { PACKAGE_ROOT } from "../system/index.ts";
import { readsConfigKey } from "./config-diagnostics.ts";
import {
  adoptLegacyConfig,
  CONFIG_FILE,
  globalConfigDir,
  globalConfigFile,
  moduleConfigFile,
  moduleConfigFileIn,
  moduleConfigsOf,
  projectConfigFile,
  RENAMED_KEYS,
  shownGlobalConfigFile,
} from "./config-files.ts";
import { parseConfigDocument } from "./config-mapping.ts";
import { parseModelChoice } from "./config-models.ts";
import { AGENT_ROLES, THINKING_LEVELS, type AgentRole } from "./config-schema.ts";
import { TurriError } from "./errors.ts";

/** When a change takes effect. Nothing turri reads needs a restart: what is fixed at its start is changed live. */
export type Effect = "now" | "next-message" | "next-pulse" | "next-plan" | "next-test-run" | "next-landing" | "next-regenerate" | "next-start";

export type SettingKind = "boolean" | "choice" | "number" | "model" | "list" | "path";

/** A role with an entry of its own under `models:` - each agent role, and `default`, which the others take. */
export type ModelRole = "default" | AgentRole;

/**
 * What each setting takes, by its key as config.turri.yaml writes it: a model as provider/model-id with an optional
 * `:thinking`, a path from the project root, a list as YAML's.
 */
export type SettingValues = {
  "harness-model": string;
  "coding-model": string;
  "judge-model": string;
  module: string;
  review: boolean;
  "experimental.minimal": boolean;
  "experimental.agent-testing": boolean;
  "experimental.memento-search": boolean;
  "mutation-testing": boolean;
  "allow-to-stop-jobs": boolean;
  "launch-after-pulse": boolean;
  sentinel: boolean | "ask";
  "conformance-tests": boolean;
  "capture-conformance": boolean;
  "test-dir": string;
  "base-folder": string;
  "unittests-script": string;
  "conformance-tests-script": string;
  "prepare-environment-script": string;
  "testing-scripts-run-on": "in-place" | "copy";
  "parallel-jobs": number;
  "pulse-mode": "auto" | "module";
  "max-specs-per-pulse": number;
  "max-lines-per-pulse": number;
  "turn-limit": number;
  "command-timeout": number;
  "compact-at": number;
  "rules-off": string[];
  "agent-env.files": string[];
  "agent-env.vars": string[];
  toolchains: string[];
  debug: boolean;
  "cache-keep": number;
  "ledger-keep": number;
} & {
  [R in ModelRole as `models.${R}`]: string;
} & {
  [R in ModelRole as `models.${R}.turn-limit`]: number;
};

/** A setting, by its key as config.turri.yaml writes it. */
export type SettingKey = keyof SettingValues;

export interface Setting {
  /** As written in the file - a nested one by its path: `models.coding`, `models.coding.turn-limit`, `agent-env.files`. */
  key: SettingKey;
  /** What it does, in a line. */
  about: string;
  kind: SettingKind;
  /** What it is when it is not set. */
  unset: string;
  effect: Effect;
  /** The words it takes (choice), or the values offered first (number, list). */
  options?: string[];
  /** The numeric minimum; compact-at also accepts zero. */
  min?: number;
  /** Set in the project's config.turri.yaml only: a module's config.turri.<module>.yaml does not change it. */
  projectOnly?: boolean;
  /**
   * Changed by the person alone, with /settings: the chat's settings tool refuses it. What it decides is theirs - turning
   * conformance tests on doubles each change - or it widens what the agents reach (credentials, folders past the
   * sandbox), or it is a check on the chat's own work (the sentinel, the ***plain rules, the ledger).
   */
  personOnly?: boolean;
}

/** What each effect is, said to the person. */
export const EFFECT_TEXT: Record<Effect, string> = {
  now: "in effect now",
  "next-message": "in effect from your next message",
  "next-pulse": "in effect from the next pulse - one running now keeps what it started with",
  "next-plan": "in effect the next time the work is planned - at the next pulse",
  "next-test-run": "in effect from the next test run - the running pulse's too",
  "next-landing": "in effect from the next pulse that lands - the running one too",
  "next-regenerate": "in effect for the next regeneration that names no .plain file",
  "next-start": "in effect the next time turri starts here",
};

/** A value read from what was typed: what to write, or that it is to be unset, or why it cannot be. */
export type Parsed = { value: unknown } | { unset: true } | { error: string };

const ROLE_DESCRIPTIONS: Readonly<Record<ModelRole, string>> = {
  default: "every role not named",
  chat: "the conversation - as harness-model, which it wins over",
  sentinel: "the sentinel: checks every finished pulse and tests what is launched",
  planner: "cuts the work into pulses",
  diagnosis: "looks into a pulse that failed for good",
  launch: "the launch agent",
  coding: "writes the code, and is the chat's sub-agents - as coding-model, which it wins over",
  conformance: "writes the conformance tests, and fixes the code they find wrong",
  reviewer: "reviews the code and its unit tests",
  "test-reviewer": "reviews the conformance tests - unnamed, on judge-model",
  arbiter: "weighs a second review",
  debugger: "a fresh look at tests that keep failing the same way",
};

const TURN_LIMIT_OPTIONS: readonly string[] = ["0", "60", "120", "180", "300"];
const MODEL_ROLES: readonly ModelRole[] = ["default", ...AGENT_ROLES];
const EXPERIMENTAL_KEYS: ReadonlySet<string> = new Set(["experimental.minimal", "experimental.agent-testing", "experimental.memento-search"]);
const ADDITIVE_KEYS: ReadonlySet<string> = new Set(["agent-env.files", "agent-env.vars", "toolchains"]);
const UNSET_WORDS: ReadonlySet<string> = new Set(["unset", "default", "none", "-"]);
const TRUE_WORDS: ReadonlySet<string> = new Set(["true", "yes", "on"]);
const FALSE_WORDS: ReadonlySet<string> = new Set(["false", "no", "off"]);
const THINKING_SET: ReadonlySet<string> = new Set(THINKING_LEVELS);
const QUOTED_SPANS = /"[^"]*"|'[^']*'/g;
const TRAILING_COMMENT = /\s+#.*$/;
const SCRIPT_SUFFIX = /\.(sh|ps1)$/;
const DOTENV_PATTERN = /^\.env(\..+)?$/;

const BASE_SETTINGS: readonly Setting[] = [
  {
    key: "harness-model",
    about: "the model you talk to: it writes the ***plain and plans the work",
    kind: "model",
    unset: "pi's own choice",
    effect: "now",
    projectOnly: true,
  },
  { key: "coding-model", about: "the model that writes the code", kind: "model", unset: "harness-model", effect: "next-pulse" },
  { key: "judge-model", about: "the test review of a conformance run", kind: "model", unset: "coding-model", effect: "next-pulse" },
  {
    key: "module",
    about: "the .plain file turri regenerate builds when none is named",
    kind: "path",
    unset: "the folder's .plain files",
    effect: "next-regenerate",
    projectOnly: true,
  },
  {
    key: "experimental.agent-testing",
    about: "let coding and conformance agents run and judge the full suites instead of testing scripts",
    kind: "boolean",
    unset: "false",
    effect: "next-pulse",
    personOnly: true,
  },
  {
    key: "experimental.minimal",
    about: "use the experimental minimal profile for chat, coding and conformance",
    kind: "boolean",
    unset: "false",
    effect: "next-message",
    personOnly: true,
  },
  {
    key: "experimental.memento-search",
    about: "use focused task prompts and read-only searchable memento snapshots for coding and conformance agents",
    kind: "boolean",
    unset: "false",
    effect: "next-pulse",
    personOnly: true,
  },
  { key: "review", about: "whether the code and its tests are reviewed once they pass", kind: "boolean", unset: "true", effect: "next-pulse" },
  {
    key: "mutation-testing",
    about: "whether the coding agent and the reviewer can put a bug in the code for one test run (can_it_fail)",
    kind: "boolean",
    unset: "true",
    effect: "next-pulse",
  },
  { key: "allow-to-stop-jobs", about: "whether turri stops a running pulse the ***plain has moved on from", kind: "boolean", unset: "true", effect: "now" },
  {
    key: "launch-after-pulse",
    about: "whether every pulse that lands code is launched, in the background",
    kind: "boolean",
    unset: "false",
    effect: "next-landing",
  },
  {
    key: "sentinel",
    about:
      "whether a chat of its own checks every finished pulse, tests what is launched, and tells you what is wrong - ask: you are asked before it first opens",
    kind: "choice",
    options: ["ask", "true", "false"],
    unset: "ask",
    effect: "next-landing",
    personOnly: true,
  },
  {
    key: "conformance-tests",
    about: "whether functional specs' scenarios are written and conformance tested - false: none, and the chat's conform refused",
    kind: "boolean",
    unset: "false",
    effect: "now",
    personOnly: true,
  },
  {
    key: "capture-conformance",
    about: "whether /capture writes test reqs, testing scenarios and a conformance testing script - false skips them",
    kind: "boolean",
    unset: "true",
    effect: "now",
    projectOnly: true,
  },
  {
    key: "test-dir",
    about: "the folder of the test plain files, a folder per module in it, by path from the project root",
    kind: "path",
    unset: "tests",
    effect: "now",
  },
  {
    key: "base-folder",
    about:
      "a project-relative folder that supplies the initial files of a codebase with no base module. Before the coding agent starts, later code pulses copy new files from the same folder to unused paths. They never overwrite files, restore removed copies or write to the base folder. Regenerate from scratch to pick up edits, deletions or a different base folder.",
    kind: "path",
    unset: "none: it starts empty",
    effect: "next-pulse",
  },
  {
    key: "unittests-script",
    about: "the unit testing script, by path from the project root",
    kind: "path",
    unset: "the one run_unittests*.sh found",
    effect: "next-test-run",
  },
  {
    key: "conformance-tests-script",
    about: "the conformance testing script, by path from the project root",
    kind: "path",
    unset: "the one run_conformance_tests*.sh found",
    effect: "next-test-run",
  },
  {
    key: "prepare-environment-script",
    about: "run on the build before every conformance testing script run, by path from the project root - optional",
    kind: "path",
    unset: "the one prepare_environment*.sh found, else none",
    effect: "next-test-run",
  },
  {
    key: "testing-scripts-run-on",
    about: "what the testing scripts run on: the code itself, or a fresh copy",
    kind: "choice",
    options: ["in-place", "copy"],
    unset: "in-place",
    effect: "next-test-run",
  },
  {
    key: "parallel-jobs",
    about: "how many pulses run at once, on modules that share nothing",
    kind: "number",
    options: ["1", "2", "3", "4", "6"],
    min: 1,
    unset: "half this machine's cores, one to four",
    effect: "now",
    projectOnly: true,
  },
  {
    key: "pulse-mode",
    about: "how work is cut into pulses: auto (planner groups up to max-specs-per-pulse) or module (one whole pulse per module)",
    kind: "choice",
    options: ["auto", "module"],
    unset: "auto",
    effect: "next-plan",
  },
  {
    key: "max-specs-per-pulse",
    about: "the most functional specs the planner groups into one pulse",
    kind: "number",
    options: ["1", "2", "3", "4", "5", "6"],
    min: 1,
    unset: "3",
    effect: "next-plan",
  },
  {
    key: "max-lines-per-pulse",
    about: "the most lines of ***plain in one pulse before a group is split",
    kind: "number",
    options: ["60", "120", "200", "300"],
    min: 1,
    unset: "120",
    effect: "next-plan",
  },
  {
    key: "turn-limit",
    about: "seconds each agent turn has, for every role without its own - 0 for none",
    kind: "number",
    options: [...TURN_LIMIT_OPTIONS],
    min: 0,
    unset: "120",
    effect: "next-pulse",
  },
  {
    key: "command-timeout",
    about:
      "seconds a command may run before it is stopped - an agent's own, and each test run, which counts as failed when stopped; TURRI_COMMAND_TIMEOUT wins over it",
    kind: "number",
    options: ["120", "300", "600", "1200"],
    min: 1,
    unset: "120",
    effect: "next-pulse",
  },
  {
    key: "compact-at",
    about: "extra compaction between turns after this many tokens of work - 0 for pi's native policy only",
    kind: "number",
    options: ["0", "50000", "100000", "150000", "200000"],
    min: 1000,
    unset: "0",
    effect: "next-pulse",
    projectOnly: true,
  },
  {
    key: "rules-off",
    about: "***plain rules left out of the prompts of the agents that write ***plain",
    kind: "list",
    options: [],
    unset: "none",
    effect: "next-message",
    projectOnly: true,
    personOnly: true,
  },
  {
    key: "agent-env.files",
    about: "dotenv files whose variables the agents' commands get",
    kind: "list",
    unset: "none",
    effect: "next-pulse",
    projectOnly: true,
    personOnly: true,
  },
  {
    key: "agent-env.vars",
    about: "variables from turri's environment the agents' commands get, by name",
    kind: "list",
    unset: "none",
    effect: "next-pulse",
    projectOnly: true,
    personOnly: true,
  },
  {
    key: "toolchains",
    about: "folders of this machine an agent's commands may read beside the usual ones",
    kind: "list",
    unset: "none",
    effect: "next-pulse",
    projectOnly: true,
    personOnly: true,
  },
  {
    key: "debug",
    about: "whether turri keeps what it writes for debugging it - agents' logs and sessions, pulse logs, outputs",
    kind: "boolean",
    unset: "false",
    effect: "next-pulse",
    projectOnly: true,
  },
  {
    key: "cache-keep",
    about: "megabytes of package caches the project keeps; 0 keeps none",
    kind: "number",
    options: ["0", "1024", "4096", "16384"],
    min: 0,
    unset: "4096",
    effect: "next-start",
    projectOnly: true,
  },
  {
    key: "ledger-keep",
    about: "megabytes of the ledger - what turri did, as facts - the project keeps; 0 keeps none",
    kind: "number",
    options: ["0", "50", "100", "500"],
    min: 0,
    unset: "100",
    effect: "next-start",
    projectOnly: true,
    personOnly: true,
  },
];

function baseSettings(rules: readonly string[]): Setting[] {
  return BASE_SETTINGS.map((entry) => {
    const copy: Setting = { ...entry };
    if (entry.key === "rules-off") copy.options = [...rules];
    else if (entry.options) copy.options = [...entry.options];
    return copy;
  });
}

function roleSettings(): Setting[] {
  const result: Setting[] = [];
  for (const role of MODEL_ROLES) {
    const isChat = role === "chat";
    const modelEntry: Setting = {
      key: `models.${role}` as SettingKey,
      about: `the ${role} role's model and thinking - ${ROLE_DESCRIPTIONS[role]}`,
      kind: "model",
      unset: role === "default" ? "harness-model's, for the conversation's side; coding-model's for the rest" : "default's",
      effect: isChat ? "now" : "next-pulse",
    };
    if (isChat) modelEntry.projectOnly = true;
    result.push(modelEntry);
    result.push({
      key: `models.${role}.turn-limit` as SettingKey,
      about: `seconds each turn of the ${role} role's agents has - 0 for none`,
      kind: "number",
      unset: "default's, else turn-limit",
      effect: "next-pulse",
      options: [...TURN_LIMIT_OPTIONS],
      min: 0,
    });
  }
  return result;
}

/** Every setting, in the order the list shows them. */
export function settings(rules: string[] = []): Setting[] {
  return [...baseSettings(rules), ...roleSettings()];
}

/** Every setting, as a host is given them: rules-off offering turri's own rules, as /settings offers them. */
export function configSettings(): Setting[] {
  const rules = ruleFiles(join(PACKAGE_ROOT, "genome", "rules")).map((name) => name.replace(/\.md$/, ""));
  return settings(rules);
}

/** A setting by its key - `review`, `models.coding` - or nothing. */
export function settingOf(key: string, rules: string[] = []): Setting | undefined {
  const normalized = key.trim().toLowerCase().replace(/_/g, "-");
  return settings(rules).find((item) => item.key === normalized);
}

function parseModelInput(setting: Setting, trimmed: string, known?: (model: string) => boolean): Parsed {
  const colon = trimmed.lastIndexOf(":");
  if (colon !== -1) {
    const suffix = trimmed.slice(colon + 1);
    if (!THINKING_SET.has(suffix) && !suffix.includes("/") && !/^\d+$/.test(suffix) && !(known && known(trimmed))) {
      return { error: `How hard it thinks is one of ${THINKING_LEVELS.join(", ")}: ${suffix} is not.` };
    }
  }
  const parsed = parseModelChoice(trimmed);
  if (!parsed.model) {
    return { error: `${setting.key} is a model, provider/id - with :thinking if you like, such as :low.` };
  }
  if (!parsed.model.includes("/")) {
    return { error: `A model is written provider/id, such as anthropic/claude-opus-5-5: ${parsed.model} is not.` };
  }
  if (known && !known(parsed.model)) {
    return { error: `${parsed.model} is not a model turri can reach here - sign in to its provider, or choose another.` };
  }
  return { value: trimmed };
}

function parseNumberInput(setting: Setting, trimmed: string): Parsed {
  const num = Number(trimmed);
  const min = setting.min ?? 0;
  if (setting.key === "compact-at") {
    if (Number.isInteger(num) && (num === 0 || num >= min)) return { value: num };
    return { error: "compact-at is 0 or a whole number of at least 1000." };
  }
  if (Number.isInteger(num) && num >= min) return { value: num };
  return { error: `${setting.key} is a whole number of at least ${min}.` };
}

function parseListInput(setting: Setting, trimmed: string): Parsed {
  const items = trimmed
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
  if (setting.options && setting.options.length > 0) {
    const allowed = new Set(setting.options);
    const bad = items.filter((item) => !allowed.has(item));
    if (bad.length > 0) {
      return { error: `Not one of ${setting.key}'s: ${bad.join(", ")}. It takes ${setting.options.join(", ")}.` };
    }
  }
  return { value: items };
}

function parseBooleanInput(setting: Setting, lower: string): Parsed {
  if (TRUE_WORDS.has(lower)) return { value: true };
  if (FALSE_WORDS.has(lower)) return { value: false };
  return { error: `${setting.key} is true or false.` };
}

function parseChoiceInput(setting: Setting, lower: string): Parsed {
  const opts = setting.options ?? [];
  if (!opts.includes(lower)) return { error: `${setting.key} is one of ${opts.join(", ")}.` };
  return { value: lower === "true" ? true : lower === "false" ? false : lower };
}

/**
 * What was typed for a setting, read as the file takes it: `true`/`false`, one of its words, a number at least its least,
 * a model `provider/id` with an optional `:thinking`, a list by commas. `known`: whether a model can be reached here -
 * when it is given, one that cannot is refused.
 */
export function parseValue(setting: Setting, typed: string, known?: (model: string) => boolean): Parsed {
  const trimmed = typed.trim();
  if (!trimmed) return { error: `${setting.key} needs a value - or unset, for ${setting.unset}.` };
  const lower = trimmed.toLowerCase();
  if (UNSET_WORDS.has(lower)) return { unset: true };
  switch (setting.kind) {
    case "boolean":
      return parseBooleanInput(setting, lower);
    case "choice":
      return parseChoiceInput(setting, lower);
    case "number":
      return parseNumberInput(setting, trimmed);
    case "list":
      return parseListInput(setting, trimmed);
    case "model":
      return parseModelInput(setting, trimmed, known);
    default:
      return { value: trimmed };
  }
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function findTopLevelBlock(lines: string[], key: string): { start: number; end: number } | undefined {
  const prefix = `${key}:`;
  const start = lines.findIndex((line) => line.startsWith(prefix));
  if (start === -1) return undefined;
  let end = start;
  for (let i = start + 1; i < lines.length; i++) {
    const line = lines[i] ?? "";
    if (/^\s*(?:#|$)/.test(line)) continue;
    if (/^\s/.test(line)) {
      end = i;
    } else {
      break;
    }
  }
  return { start, end };
}

function trailingCommentOf(line: string): string {
  const masked = line.replace(QUOTED_SPANS, (match) => " ".repeat(match.length));
  const match = TRAILING_COMMENT.exec(masked);
  return match ? line.slice(match.index) : "";
}

function formatTopLevelLines(key: string, value: unknown): string[] {
  if (value !== null && typeof value === "object" && !Array.isArray(value)) {
    return dumpYaml({ [key]: value }, { flowLevel: 2, lineWidth: -1 })
      .trimEnd()
      .split("\n")
      .map((line) => line.trimEnd());
  }
  const inline = dumpYaml(value, { flowLevel: 0, lineWidth: -1 }).trim();
  return [`${key}: ${inline}`];
}

function joinLinesWithTrailingNewline(lines: string[]): string {
  if (lines.length === 0) return "";
  return `${lines.join("\n")}\n`;
}

/** The file with a top-level key set to a value as it is - a block, such as `models:`, written whole - in its line, or under its commented-out example. */
function insertMissingTopLevel(content: string, rawLines: string[], key: string, replacement: string[]): string {
  const examplePattern = new RegExp(`^#\\s?${escapeRegExp(key)}:`);
  const exIdx = rawLines.findIndex((line) => examplePattern.test(line));
  if (exIdx !== -1) {
    let insertAt = exIdx + 1;
    while (insertAt < rawLines.length && /^#\s{2,}\S/.test(rawLines[insertAt] ?? "")) {
      insertAt++;
    }
    rawLines.splice(insertAt, 0, ...replacement);
    return joinLinesWithTrailingNewline(rawLines);
  }
  const blockText = replacement.join("\n");
  if (content.length === 0) return `${blockText}\n`;
  const sep = content.endsWith("\n") ? "" : "\n";
  return `${content}${sep}${blockText}\n`;
}

/** The file with a top-level key set to a value as it is - a block, such as `models:`, written whole - in its line, or under its commented-out example. */
export function withTopLevelValue(text: string, key: string, value: unknown): string {
  const rawLines = text.length > 0 ? text.replace(/\n$/, "").split("\n") : [];
  const block = findTopLevelBlock(rawLines, key);
  if (value === undefined) {
    if (!block) return text;
    rawLines.splice(block.start, block.end - block.start + 1);
    return joinLinesWithTrailingNewline(rawLines);
  }
  const replacement = formatTopLevelLines(key, value);
  if (!block) return insertMissingTopLevel(text, rawLines, key, replacement);
  if (block.start === block.end && replacement.length === 1) {
    const comment = trailingCommentOf(rawLines[block.start] ?? "");
    if (comment) replacement[0] = `${replacement[0]}${comment}`;
  }
  rawLines.splice(block.start, block.end - block.start + 1, ...replacement);
  return joinLinesWithTrailingNewline(rawLines);
}

function readRoleEntry(raw: unknown): { model?: string; thinking?: string; turnLimit?: number } {
  if (typeof raw === "string") {
    const parsed = parseModelChoice(raw);
    return { ...(parsed.model !== undefined ? { model: parsed.model } : {}), ...(parsed.thinking !== undefined ? { thinking: parsed.thinking } : {}) };
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const obj = raw as Record<string, unknown>;
  const result: { model?: string; thinking?: string; turnLimit?: number } = {};
  if (typeof obj.model === "string") result.model = obj.model;
  if (typeof obj.thinking === "string") result.thinking = obj.thinking;
  const limit = obj["turn-limit"] ?? obj["turn_limit"];
  if (typeof limit === "number") result.turnLimit = limit;
  return result;
}

function formatRoleEntry(entry: { model?: string; thinking?: string; turnLimit?: number }): unknown {
  if (entry.turnLimit !== undefined) {
    const out: Record<string, unknown> = {};
    if (entry.model !== undefined) out.model = entry.model;
    if (entry.thinking !== undefined) out.thinking = entry.thinking;
    out["turn-limit"] = entry.turnLimit;
    return out;
  }
  if (entry.model === undefined && entry.thinking === undefined) return undefined;
  return `${entry.model ?? ""}${entry.thinking !== undefined ? `:${entry.thinking}` : ""}`;
}

function applyRoleField(current: { model?: string; thinking?: string; turnLimit?: number }, field: string | undefined, value: unknown): void {
  if (field === "turn-limit") {
    if (value === undefined) delete current.turnLimit;
    else if (typeof value === "number") current.turnLimit = value;
    return;
  }
  delete current.model;
  delete current.thinking;
  if (typeof value !== "string") return;
  const parsed = parseModelChoice(value);
  if (parsed.model !== undefined) current.model = parsed.model;
  if (parsed.thinking !== undefined) current.thinking = parsed.thinking;
}

function editModelsSetting(content: string, role: string, field: string | undefined, value: unknown): string {
  const doc = parseConfigDocument(content);
  const existingModels = doc.kind === "mapping" ? doc.values.models : undefined;
  const modelsCopy: Record<string, unknown> =
    existingModels && typeof existingModels === "object" && !Array.isArray(existingModels) ? { ...(existingModels as Record<string, unknown>) } : {};
  const current = readRoleEntry(modelsCopy[role]);
  applyRoleField(current, field, value);
  const formatted = formatRoleEntry(current);
  if (formatted === undefined) delete modelsCopy[role];
  else modelsCopy[role] = formatted;
  return withTopLevelValue(content, "models", Object.keys(modelsCopy).length > 0 ? modelsCopy : undefined);
}

/**
 * The file with a setting set to a value, or unset (`undefined`). A top-level one is changed in its line; one under
 * `models:` or `agent-env:` has that block written again whole.
 */
export function withSetting(text: string, key: string, value: unknown): string {
  if (!key.includes(".")) return withTopLevelValue(text, key, value);
  const parts = key.split(".");
  const parent = parts[0]!;
  const child = parts[1]!;
  if (parent === "models") return editModelsSetting(text, child, parts[2], value);
  const doc = parseConfigDocument(text);
  const existingParent = doc.kind === "mapping" ? doc.values[parent] : undefined;
  const copy: Record<string, unknown> =
    existingParent && typeof existingParent === "object" && !Array.isArray(existingParent) ? { ...(existingParent as Record<string, unknown>) } : {};
  if (value === undefined) {
    delete copy[child];
  } else {
    copy[child] = value;
  }
  return withTopLevelValue(text, parent, Object.keys(copy).length > 0 ? copy : undefined);
}

function removeBlockWithComments(lines: string[], key: string): void {
  const block = findTopLevelBlock(lines, key);
  if (!block) return;
  let start = block.start;
  while (start > 0 && (lines[start - 1] ?? "").startsWith("#")) {
    start--;
  }
  const endsAtBoundary = block.end === lines.length - 1 || (lines[block.end + 1] ?? "") === "";
  if (endsAtBoundary && start > 0 && (lines[start - 1] ?? "") === "") {
    start--;
  }
  lines.splice(start, block.end - start + 1);
}

/**
 * A config file's text with only what turri reads: an old name of a renamed key under its new one - its line and comment
 * kept - or taken out where the new one is set too, and every key turri does not read taken out, with the comment written
 * for it. A text that does not parse is given back as it is.
 */
export function withKeysTurriReads(text: string): string {
  const doc = parseConfigDocument(text);
  if (doc.kind !== "mapping") return text;
  const trailingNewline = text.endsWith("\n");
  let working = text;
  const toRemove: string[] = [];
  for (const [from, to] of Object.entries(RENAMED_KEYS)) {
    if (!(from in doc.values)) continue;
    if (to in doc.values) {
      toRemove.push(from);
    } else {
      const escaped = from.replace(/-/g, "\\-");
      working = working.replace(new RegExp(`^${escaped}(?=[ \\t]*:)`, "m"), to);
    }
  }
  for (const key of Object.keys(doc.values)) {
    if (!readsConfigKey(key)) toRemove.push(key);
  }
  if (toRemove.length === 0) return working;
  const lines = working.replace(/\n$/, "").split("\n");
  for (const key of toRemove) {
    removeBlockWithComments(lines, key);
  }
  if (lines.length === 0) return "";
  return trailingNewline ? `${lines.join("\n")}\n` : lines.join("\n");
}

/** A setting's value as the file has it - the raw value, before turri reads it - or undefined when it is not set. */
function currentRoleValue(roleRaw: unknown, field: string | undefined): unknown {
  if (field === "turn-limit") {
    if (!roleRaw || typeof roleRaw !== "object" || Array.isArray(roleRaw)) return undefined;
    const roleObj = roleRaw as Record<string, unknown>;
    return roleObj["turn-limit"] ?? roleObj["turn_limit"];
  }
  if (typeof roleRaw === "string") return parseModelChoice(roleRaw);
  if (!roleRaw || typeof roleRaw !== "object" || Array.isArray(roleRaw)) return undefined;
  const roleObj = roleRaw as Record<string, unknown>;
  const copy: Record<string, unknown> = {};
  if (typeof roleObj.model === "string") copy.model = roleObj.model;
  if (typeof roleObj.thinking === "string") copy.thinking = roleObj.thinking;
  return Object.keys(copy).length > 0 ? copy : undefined;
}

/** A setting's value as the file has it - the raw value, before turri reads it - or undefined when it is not set. */
export function currentValue(text: string, key: string): unknown {
  const doc = parseConfigDocument(text);
  if (doc.kind !== "mapping") return undefined;
  if (!key.includes(".")) return doc.values[key];
  const parts = key.split(".");
  const parent = doc.values[parts[0]!];
  if (!parent || typeof parent !== "object" || Array.isArray(parent)) return undefined;
  const parentObj = parent as Record<string, unknown>;
  if (parts[0] !== "models") return parentObj[parts[1]!];
  return currentRoleValue(parentObj[parts[1]!], parts[2]);
}

/** A value for showing: `true`, `anthropic/claude-opus-5-5:low`, `[.env, .env.local]`. */
export function shownValue(value: unknown): string {
  if (value === undefined) return "";
  if (value !== null && typeof value === "object" && !Array.isArray(value)) {
    const obj = value as Record<string, unknown>;
    const model = typeof obj.model === "string" ? obj.model : "";
    const thinking = typeof obj.thinking === "string" ? obj.thinking : "";
    if (model || thinking) return `${model}${thinking ? `:${thinking}` : ""}`;
  }
  return dumpYaml(value, { flowLevel: 0, lineWidth: -1 }).trim();
}

/** What a setting takes, in words: `true or false`, `a model, provider/model-id[:thinking]`, `one of in-place, copy`. */
export function settingTakes(setting: Setting): string {
  if (setting.kind === "boolean") return "true or false";
  if (setting.kind === "model") return "a model, provider/model-id[:thinking]";
  if (setting.kind === "path") return "a path from the project root";
  if (setting.kind === "choice") return `one of ${(setting.options ?? []).join(", ")}`;
  if (setting.kind === "list") {
    const suffix = setting.options && setting.options.length > 0 ? ` of ${setting.options.join(", ")}` : "";
    return `a list${suffix}`;
  }
  if (setting.options && setting.options.length > 0) return `a number - e.g. ${setting.options.join(", ")}`;
  return "a number";
}

function coerceNumber(key: SettingKey, raw: unknown): { ok: true; value: number } | { ok: false } {
  if (typeof raw !== "number" || !Number.isFinite(raw)) return { ok: false };
  if (key === "compact-at" && (!Number.isInteger(raw) || (raw !== 0 && raw < 1000))) return { ok: false };
  return { ok: true, value: raw };
}

function coerceList(raw: unknown): { ok: true; value: string[] } | { ok: false } {
  if (typeof raw === "string") return { ok: true, value: [raw] };
  if (Array.isArray(raw) && raw.every((item) => typeof item === "string")) return { ok: true, value: raw };
  return { ok: false };
}

function coerceByKind(setting: Setting, raw: unknown): { ok: true; value: unknown } | { ok: false } {
  switch (setting.kind) {
    case "boolean":
      return typeof raw === "boolean" ? { ok: true, value: raw } : { ok: false };
    case "number":
      return coerceNumber(setting.key, raw);
    case "path":
      return typeof raw === "string" ? { ok: true, value: raw } : { ok: false };
    case "list":
      return coerceList(raw);
    case "choice": {
      const opts = setting.options ?? [];
      const valid = (typeof raw === "string" || typeof raw === "boolean") && opts.includes(String(raw));
      return valid ? { ok: true, value: raw } : { ok: false };
    }
    case "model": {
      if (typeof raw !== "string" && (raw === null || typeof raw !== "object" || Array.isArray(raw))) return { ok: false };
      const shown = shownValue(raw);
      return { ok: true, value: shown.length > 0 ? shown : undefined };
    }
  }
}

function coerceTypedSetting(setting: Setting, raw: unknown, file: string): unknown {
  if (raw === undefined || (raw === null && setting.key !== "compact-at")) return undefined;
  const coerced = coerceByKind(setting, raw);
  if (coerced.ok) return coerced.value;
  throw new TurriError("config-invalid", `${file}'s ${setting.key} is ${shownValue(raw)}: it takes ${settingTakes(setting)}.`);
}

/**
 * A setting's value in config.turri.yaml - `module`'s own config.turri.<module>.yaml, or `global` for the person's
 * ~/.turri/config.turri.yaml - as its kind takes it; undefined when it is unset there. A model is read as
 * provider/model-id[:thinking], its turn limit apart. A value its kind cannot take throws `config-invalid`, naming the
 * file and what it takes; a key there is no setting of, `not-found`.
 * A present compact-at must be numeric zero or an integer of at least 1000; other numbers need only be finite.
 */
export function readSetting<K extends SettingKey>(
  projectDir: string,
  key: K,
  options: { module?: string; global?: boolean } = {},
): SettingValues[K] | undefined {
  const setting = settingOf(key);
  if (!setting) throw new TurriError("not-found", `There is no setting ${key}.`);
  if (options.global && options.module) {
    throw new TurriError("refused", "module and global cannot be given together: a module's config file is a project's.");
  }
  if (options.global && setting.key === "module") {
    throw new TurriError("refused", `module is a project's alone: a global one in ${shownGlobalConfigFile()} is never read.`);
  }
  const content = options.global ? readGlobalConfigText() : options.module ? readModuleConfigText(projectDir, options.module) : readConfigText(projectDir);
  const file = options.global ? shownGlobalConfigFile() : options.module ? moduleConfigFile(options.module) : CONFIG_FILE;
  const raw = currentValue(content, setting.key);
  return coerceTypedSetting(setting, raw, file) as SettingValues[K] | undefined;
}

/** The project's config.turri.yaml - or the config.yaml it is read from until it has one - its text, empty when there is neither. */
export function readConfigText(dir: string): string {
  const file = join(dir, projectConfigFile(dir));
  if (!existsSync(file)) return "";
  return readFileSync(file, "utf8");
}

/** The person's global ~/.turri/config.turri.yaml - its text, empty when there is none. */
export function readGlobalConfigText(): string {
  try {
    return readFileSync(globalConfigFile(), "utf8");
  } catch {
    return "";
  }
}

/** A module's own config.turri.<module>.yaml - or the config.<module>.yaml it is read from until the project has turri's files - its text, empty when there is none. */
export function readModuleConfigText(dir: string, module: string): string {
  try {
    return readFileSync(join(dir, moduleConfigFileIn(dir, module)), "utf8");
  } catch {
    return "";
  }
}

/**
 * Write a setting into the project's config.turri.yaml - or, with `module`, that module's config.turri.<module>.yaml -
 * made when it is not there, from config.yaml and each module's file in the old naming when they are what the project
 * is read from - and give back the file as written.
 */
export function writeSetting(dir: string, key: string, value: unknown, module?: string): string {
  adoptLegacyConfig(dir);
  const current = module ? readModuleConfigText(dir, module) : readConfigText(dir);
  const next = withSetting(current, key, value);
  const target = join(dir, module ? moduleConfigFile(module) : CONFIG_FILE);
  writeFileSync(target, next, "utf8");
  return next;
}

/** Write a setting into the person's global ~/.turri/config.turri.yaml - its folder made when missing - and give back the file as written. */
export function writeGlobalSetting(key: string, value: unknown): string {
  const target = globalConfigFile();
  const next = withSetting(readGlobalConfigText(), key, value);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, next, "utf8");
  return next;
}

function overridingRoleOf(key: SettingKey): string | undefined {
  if (key === "harness-model") return "models.chat";
  if (key === "coding-model") return "models.coding";
  return undefined;
}

/**
 * What a change does beside setting the value: the files and settings that win over it, said to the person. `module`:
 * written into that module's own file - the project's file is the one it wins over, and nothing over it is said.
 * `options.global`: written into ~/.turri/config.turri.yaml - what this project's own files set over it is said too.
 * Experimental notices identify the same individual flag, including false, never just its parent block.
 */
function projectOverrideNotices(dir: string, setting: Setting, roleKey: string | undefined, shownGlobal: string): string[] {
  if (ADDITIVE_KEYS.has(setting.key)) return [];
  const notices: string[] = [];
  const projFile = projectConfigFile(dir);
  const projText = readConfigText(dir);
  if (currentValue(projText, setting.key) !== undefined) {
    notices.push(
      `${projFile} sets ${setting.key} in this project, and wins over ${shownGlobal} here - unset it with /settings ${setting.key} unset to follow your global one.`,
    );
  }
  if (roleKey && currentValue(projText, roleKey) !== undefined) {
    notices.push(
      `${projFile} sets ${roleKey} in this project, and wins over ${shownGlobal} here - unset it with /settings ${roleKey} unset to follow your global one.`,
    );
  }
  return notices;
}

function moduleOverrideNotices(dir: string, setting: Setting): string[] {
  const notices: string[] = [];
  const matchKey = EXPERIMENTAL_KEYS.has(setting.key) ? setting.key : setting.key.split(".")[0]!;
  for (const mod of moduleConfigsOf(dir)) {
    const modText = readModuleConfigText(dir, mod);
    if (currentValue(modText, matchKey) !== undefined) {
      notices.push(`${moduleConfigFileIn(dir, mod)} sets ${matchKey} too, and wins for ${mod}.plain and the modules built on it.`);
    }
  }
  return notices;
}

/**
 * What a change does beside setting the value: the files and settings that win over it, said to the person. `module`:
 * written into that module's own file - the project's file is the one it wins over, and nothing over it is said.
 * `options.global`: written into ~/.turri/config.turri.yaml - what this project's own files set over it is said too.
 * Experimental notices identify the same individual flag, including false, never just its parent block.
 */
export function overriddenBy(dir: string, text: string, setting: Setting, module?: string, options: { global?: boolean } = {}): string[] {
  const notices: string[] = [];
  const roleKey = overridingRoleOf(setting.key);
  const shownGlobal = shownGlobalConfigFile();
  if (roleKey && currentValue(text, roleKey) !== undefined) {
    notices.push(
      options.global
        ? `${roleKey} is set in ${shownGlobal} too, and wins over ${setting.key} - change it with /settings --global ${roleKey}.`
        : `${roleKey} is set too, and wins over ${setting.key} - change it with /settings ${roleKey}.`,
    );
  }
  const inGlobalDir = resolve(dir) === resolve(globalConfigDir());
  if (options.global && !inGlobalDir) {
    notices.push(...projectOverrideNotices(dir, setting, roleKey, shownGlobal));
  }
  if (!setting.projectOnly && !module && !(options.global && inGlobalDir)) {
    notices.push(...moduleOverrideNotices(dir, setting));
  }
  return notices;
}

function listDirSafe(dir: string): string[] {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
}

function isFileSafe(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

function isDirSafe(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

function scriptOptions(dir: string, key: string): string[] {
  const prefix = key === "unittests-script" ? "run_unittests" : key === "conformance-tests-script" ? "run_conformance_tests" : "prepare_environment";
  const found: string[] = [];
  for (const name of listDirSafe(dir)) {
    if (name.startsWith(prefix) && SCRIPT_SUFFIX.test(name) && isFileSafe(join(dir, name))) {
      found.push(name);
    }
  }
  const scriptsDir = join(dir, "test_scripts");
  for (const name of listDirSafe(scriptsDir)) {
    if (name.startsWith(prefix) && SCRIPT_SUFFIX.test(name) && isFileSafe(join(scriptsDir, name))) {
      found.push(`test_scripts/${name}`);
    }
  }
  return found.sort();
}

/** The files a path setting is offered: the testing scripts in the root and test_scripts/, the .plain files of the folder, or - the test folder - its folders. */
export function pathOptions(dir: string, key: string): string[] {
  if (key === "module") {
    return listDirSafe(dir)
      .filter((name) => name.endsWith(".plain") && isFileSafe(join(dir, name)))
      .sort();
  }
  if (key === "test-dir" || key === "base-folder") {
    const folders = new Set<string>();
    for (const name of listDirSafe(dir)) {
      if (name.startsWith(".") || name === "plain_modules" || name === "node_modules") continue;
      if (isDirSafe(join(dir, name))) folders.add(name);
    }
    if (key === "test-dir") folders.add("tests");
    return [...folders].sort();
  }
  return scriptOptions(dir, key);
}

/** The dotenv files of the project root, for agent-env.files. */
export function dotenvFiles(dir: string): string[] {
  return listDirSafe(dir)
    .filter((name) => DOTENV_PATTERN.test(name))
    .sort();
}
