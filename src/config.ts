import { AsyncLocalStorage } from "node:async_hooks";
import { copyFileSync, existsSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { load as loadYaml } from "js-yaml";
import { isWithin, projectDirOf, resolveTemplateDirs } from "./regenerate/paths.ts";

/**
 * The project's `config.turri.yaml`, at its root - the folder that holds `plain_modules` - or, before it had one, its `config.yaml`.
 *
 * One file for what a project says about how it is built:
 *
 * ```yaml
 * module: prism_cli.plain                                   # what `turri regenerate` builds by default
 * conformance-tests: false                                  # whether scenarios are written and conformance tested - false: none (default: false)
 * test-dir: tests                                           # where the test plain files are, a folder per module: tests/<module>/ (default: tests)
 * base-folder: existing-app                                 # a codebase that requires none starts as a copy of it - code to build on, assets to use
 * harness-model:                                            # the model you chat with in `turri`
 *   model: anthropic/claude-opus-5-5
 *   thinking: high
 * coding-model:                                             # the rendering agents (default: harness-model)
 *   model: google/gemini-3.1-flash
 *   thinking: medium
 * judge-model:                                              # the test review (default: coding-model)
 *   model: google/gemini-3.1-pro
 * review: false                                             # review the code and its tests once they pass (default: true)
 * mutation-testing: false                                   # give the coding agent and the reviewer can_it_fail (default: true)
 * allow-to-stop-jobs: false                                 # stop a running job the spec moved on from (default: true)
 * launch-after-pulse: true                                  # launch what each pulse lands, in the background, the newest commit winning (default: false)
 * sentinel: true                                            # a chat of its own every finished pulse goes to, which tests what is launched and tells you what is wrong: true, false, or ask - the person asked before it first opens in a session (default: ask)
 * rules-off: [integrations]                                 # ***plain rules to leave out of the prompts, by name (default: none)
 * unittests-script: test_scripts/run_unittests.sh           # the testing scripts - see test-scripts.ts
 * conformance-tests-script: test_scripts/run_conformance_tests.sh
 * prepare-environment-script: test_scripts/prepare_environment.sh  # optional: run before the conformance testing script - see test-scripts.ts
 * testing-scripts-run-on: in-place                         # what the testing scripts run on: in-place (default), or copy - see test-scripts.ts
 * turn-limit: 150                                           # seconds each turn of an agent a render starts has (default: 120; 0 for none)
 * models:                                                   # each agent role's own model, thinking and turn limit - see AGENT_ROLES
 *   default: amazon-bedrock/global.openai.gpt-6-luna         #   every role not named
 *   coding: { model: amazon-bedrock/eu.anthropic.claude-sonnet-5, thinking: high, turn-limit: 150 }
 *   conformance: google/gemini-3.1-flash
 * ```
 *
 * `models:` names a model, a thinking level and a turn limit per agent role (AGENT_ROLES), each falling back as
 * roleModel says: a role it does not name takes `default`, and what an entry leaves out it takes from there too.
 * `harness-model` and `coding-model` are the same as `models: chat` and `coding`, which win over them; `judge-model`
 * names no role of its own - it is the reviews' and the debugger's model. The turn limit is the role's own, else `default`'s, else `turn-limit:`, else two minutes - the
 * config is the only place it is set.
 *
 * Each model is a model reference and a thinking level (off, minimal, low, medium, high, xhigh, max),
 * either of which may be left out; a bare string is the model alone. What a model leaves out it takes
 * from the one it inherits: judge-model from coding-model, coding-model from harness-model. They are
 * defaults: `--harness-model` / `--coding-model` / `--judge-model` on the command line win over them,
 * and so does a model chosen during the conversation (pi's /model) or named on a call. `model:` is read
 * as `coding-model`, which it was before there were two.
 *
 * Keys are written with dashes; underscores are read the same (`conformance_tests`). Keys it
 * does not know - another tool's `config.yaml`, read while it is the old file, may carry several - are ignored, and so is a value of
 * the wrong type. Everything is optional, and what is given on the command line wins.
 *
 * A module can have settings of its own in `config.turri.<module>.yaml` beside `config.turri.yaml`:
 * `config.turri.backend.yaml` for `backend.plain` - its testing scripts, its toolchains, its models - laid over
 * `config.turri.yaml` key by key, a model it names taking what it leaves out from the project's. A module with no file
 * of its own takes the one of a module it requires - `config.turri.backend.yaml` builds `backend_auth.plain`, which
 * requires `backend.plain` - and two among the modules it requires is an error (`configModuleFor`). Nobody chooses it:
 * it is worked out from the module, and a pulse keeps the one it started with. `module:`, `harness-model:` and the
 * other settings of the whole project are read from `config.turri.yaml` alone.
 */

/** turri's settings for a project, in a file of its own: a `config.yaml` beside it may be another tool's. */
export const CONFIG_FILE = "config.turri.yaml";

/**
 * The folder of the person's global config, `~/.turri`: its config.turri.yaml holds what every project of theirs
 * starts from - the models, the time limit of a command, the caches - and a project's own config.turri.yaml overrides
 * any key of it. `TURRI_HOME` names another folder, as the tests do.
 */
export function globalConfigDir(): string {
  return process.env.TURRI_HOME?.trim() || join(homedir(), ".turri");
}

/**
 * The person's own guidance for turri's chats, `~/.turri/AGENTS.md`: put in the system prompt of every chat - the
 * sentinel's too - each turn, first among the context files, as pi puts its own `~/.pi/agent/AGENTS.md`. The agents of a
 * pulse are never given it, nor any context file (pi.ts).
 */
export function globalAgentsFile(): string {
  return join(globalConfigDir(), "AGENTS.md");
}

/** The person's global config file, `~/.turri/config.turri.yaml`: read under every project's, written by `turri login --global`. */
export function globalConfigFile(): string {
  return join(globalConfigDir(), CONFIG_FILE);
}

/** The global config file as a person reads it: under their home folder, `~/.turri/config.turri.yaml`. */
export function shownGlobalConfigFile(): string {
  const file = globalConfigFile();
  const home = homedir();
  return isWithin(file, home) ? join("~", relative(home, file)) : file;
}

/**
 * Where turri's settings were before they had a file of their own. A project with no `config.turri*.yaml` yet is read
 * from it - and a `config.<name>.yaml` beside it as the module `<name>`'s - and turri never writes it: the first setting
 * turri writes copies them to the new names (`adoptLegacyConfig`), and from then on the old files are not read.
 */
export const LEGACY_CONFIG_FILE = "config.yaml";

/** A module's config file's name: `config.turri.backend.yaml` for `backend.plain`. */
export function moduleConfigFile(module: string): string {
  return `config.turri.${module}.yaml`;
}

function legacyModuleConfigFile(module: string): string {
  return `config.${module}.yaml`;
}

/**
 * The names in a folder - read again only once the folder itself has changed: a name added, removed or renamed in it
 * moves its modification time. Asked many times a look, for every module of every chain. A folder changed less than a
 * second before it was read is read again each time: a name added within the same tick of the file system's clock
 * would not move it (readConfigFile).
 */
function namesIn(root: string): string[] {
  try {
    const at = statSync(root).mtimeMs;
    const kept = keptNames.get(root);
    if (kept !== undefined && kept.at === at && at < kept.readAt - RACY_MS) return [...kept.names];
    const readAt = Date.now();
    const names = readdirSync(root);
    keptNames.set(root, { at, names, readAt });
    if (keptNames.size > 64) keptNames.delete(keptNames.keys().next().value!);
    return [...names];
  } catch {
    return [];
  }
}

const keptNames = new Map<string, { at: number; names: string[]; readAt: number }>();

/** The modules with a file of their own in the old naming, `config.<module>.yaml`. */
function legacyModuleConfigs(root: string): string[] {
  return namesIn(root)
    .map((name) => /^config\.(?!turri(?:\.|$))(.+)\.yaml$/.exec(name)?.[1])
    .filter((name): name is string => name !== undefined)
    .sort();
}

/** Whether a folder's settings are still in the old files: a config.yaml or a config.<module>.yaml, and no config.turri*.yaml. */
export function usesLegacyConfig(root: string): boolean {
  const names = namesIn(root);
  if (names.some((name) => /^config\.turri(?:\..+)?\.yaml$/.test(name))) return false;
  return names.includes(LEGACY_CONFIG_FILE) || legacyModuleConfigs(root).length > 0;
}

/** The file the project's settings are read from, by name: config.turri.yaml, or config.yaml while the folder has only the old files. */
export function projectConfigFile(root: string): string {
  return usesLegacyConfig(root) ? LEGACY_CONFIG_FILE : CONFIG_FILE;
}

/** The file a module's own settings are read from, by name - the old name while the folder has only the old files. */
export function moduleConfigFileIn(root: string, module: string): string {
  return usesLegacyConfig(root) ? legacyModuleConfigFile(module) : moduleConfigFile(module);
}

/** Whether a folder holds a project's settings: a config.turri.yaml, a module's file, or the old files. */
export function hasProjectConfig(root: string): boolean {
  return existsSync(join(root, CONFIG_FILE)) || moduleConfigsOf(root).length > 0 || usesLegacyConfig(root);
}

/**
 * The config files turri reads in a project folder now, as absolute paths, sorted: config.turri.yaml and each module's
 * config.turri.<module>.yaml - or, while the folder has only the old files, config.yaml and each config.<module>.yaml.
 */
export function configFilesOf(root: string): string[] {
  const folder = resolve(root);
  const project = projectConfigFile(folder);
  const names = [
    ...(namesIn(folder).includes(project) ? [project] : []),
    ...moduleConfigsOf(folder).map((module) => moduleConfigFileIn(folder, module)),
  ];
  return names.map((name) => join(folder, name)).sort();
}

/** The modules a project folder has config files for, by name. */
export function moduleConfigsOf(root: string): string[] {
  if (usesLegacyConfig(root)) return legacyModuleConfigs(root);
  return namesIn(root)
    .map((name) => /^config\.turri\.(.+)\.yaml$/.exec(name)?.[1])
    .filter((name): name is string => name !== undefined)
    .sort();
}

/**
 * Before turri first writes a setting in a folder whose settings are still in the old files: config.yaml copied to
 * config.turri.yaml, and each config.<module>.yaml to config.turri.<module>.yaml, so nothing is lost when the old files
 * stop being read. The old files are left as they are. Gives back the files written, by name.
 */
/**
 * Keys turri has renamed, old to new - no alias: a project's config.turri.yaml or config.turri.<module>.yaml that still has
 * the old one has it renamed as turri first reads or writes the project's config (`renameOldKeys`), its value and its
 * comment kept. One that sets the new one too is left as it is, the old one said in the banner as doing nothing.
 */
export const RENAMED_KEYS: Readonly<Record<string, string>> = { "release-after-pulse": "launch-after-pulse" };

/** A key renamed in a config file. */
export interface RenamedKey {
  file: string;
  from: string;
  to: string;
}

/** The projects whose config files were looked at for old keys this process, and what was renamed in each - for the banner. */
const renamedKeys = new Map<string, RenamedKey[]>();

/**
 * Rename the old keys of `RENAMED_KEYS` in the project's config.turri*.yaml files - once a process, or again with `again`
 * (a file just copied from its old name). A top-level key alone, its line kept but for the key's name; a file that also
 * sets the new key, one that does not parse, or one that cannot be written is left as it is. Returns every key renamed
 * in the project this process.
 */
export function renameOldKeys(root: string, options: { again?: boolean } = {}): RenamedKey[] {
  const dir = resolve(root);
  const done = renamedKeys.get(dir);
  if (done !== undefined && options.again !== true) return done;
  const renamed = done ?? [];
  renamedKeys.set(dir, renamed);
  for (const file of namesIn(dir).filter((name) => /^config\.turri(\.[^.]+)?\.yaml$/.test(name))) {
    const path = join(dir, file);
    let text: string;
    let parsed: unknown;
    try {
      text = readFileSync(path, "utf8");
      parsed = loadYaml(text);
    } catch {
      continue;
    }
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) continue;
    let changed = text;
    const now: RenamedKey[] = [];
    for (const [from, to] of Object.entries(RENAMED_KEYS)) {
      if (!(from in parsed) || to in parsed) continue;
      const line = new RegExp(`^${from.replace(/[-]/g, "\\-")}(?=[ \\t]*:)`, "m");
      if (!line.test(changed)) continue;
      changed = changed.replace(line, to);
      now.push({ file, from, to });
    }
    if (now.length === 0) continue;
    try {
      writeFileSync(path, changed);
      renamed.push(...now);
    } catch {
      /* a file turri cannot write keeps its old key: the banner says it does nothing */
    }
  }
  return renamed;
}

export function adoptLegacyConfig(root: string, options: { projectFile?: boolean } = {}): string[] {
  renameOldKeys(root);
  if (!usesLegacyConfig(root)) return [];
  const copies: Array<[string, string]> = [
    // `projectFile: false`: the modules' files alone - turri login writes config.turri.yaml itself.
    ...(options.projectFile !== false && existsSync(join(root, LEGACY_CONFIG_FILE)) ? [[LEGACY_CONFIG_FILE, CONFIG_FILE] as [string, string]] : []),
    ...legacyModuleConfigs(root).map((module) => [legacyModuleConfigFile(module), moduleConfigFile(module)] as [string, string]),
  ];
  for (const [from, to] of copies) copyFileSync(join(root, from), join(root, to));
  // What was copied may have keys turri has renamed since.
  if (copies.length > 0) renameOldKeys(root, { again: true });
  return copies.map(([, to]) => to);
}

/** The module whose config file a pulse runs with: worked out as it was queued, whatever the files say since. */
const pinnedConfig = new AsyncLocalStorage<{ module: string | undefined }>();

/** Inside a pulse - or work pinned like one - the module whose config file it runs with; none outside. */
export function pinnedConfigModule(): string | undefined {
  return pinnedConfig.getStore()?.module;
}

/** Run `work` with `module`'s config file over the project's, whatever the files say meanwhile: a pulse keeps the one it started with. */
export function withConfigModule<T>(module: string | undefined, work: () => T): T {
  return pinnedConfig.run({ module }, work);
}

/** Whether a module's config file is pinned here - by the pulse it runs in, or the work that plans it. */
export function configModulePinned(): boolean {
  return pinnedConfig.getStore() !== undefined;
}

/**
 * The module whose config file builds a module - its `config.turri.<module>.yaml` laid over `config.turri.yaml` - or
 * none, `config.turri.yaml` alone. The one pinned, inside a pulse; else the module's own file; else the one file among
 * the modules it requires, all the way down - a module is built on their code, in one codebase, with their testing
 * scripts. Two among them is an error: which one builds it cannot be told. Only `requires` counts, not imports.
 */
export function configModuleFor(plainFile: string): string | undefined {
  const root = projectDirOf(resolve(plainFile));
  if (configModulePinned()) return configModuleOf(root);
  const own = basename(plainFile).replace(/\.plain$/, "");
  const files = moduleConfigsOf(root);
  if (files.length === 0) return undefined;
  if (files.includes(own)) return own;
  const below = requiredModulesOf(resolve(plainFile)).filter((name) => files.includes(name));
  if (below.length > 1) throw new Error(moduleConfigClash(own, below, root));
  return below[0];
}

/** Why a module's config cannot be told: two or more of the modules it requires have a config file of their own. */
export function moduleConfigClash(module: string, below: string[], root: string): string {
  const named = below.map((name) => moduleConfigFileIn(root, name)).join(", ");
  return (
    `${module}.plain requires modules that each have a config file of their own - ${named} - and a module built on others ` +
    `takes theirs, so which builds ${module}.plain cannot be told. Give ${module}.plain its own ${moduleConfigFileIn(root, module)}, ` +
    `or keep only one of them.`
  );
}

/**
 * Every module a module requires, all the way down, by name - read from each file's frontmatter alone, found as the
 * parser finds them (the module's folder, its template/ folder, PLAIN_TEMPLATE_DIRS). One that is not there, or does
 * not read, ends its branch: the parse says what is wrong with it.
 */
export function requiredModulesOf(plainFile: string): string[] {
  const dirs = resolveTemplateDirs(plainFile);
  const found: string[] = [];
  const visit = (file: string) => {
    for (const name of requiresIn(file)) {
      const bare = basename(name.replace(/^\.\//, ""), ".plain");
      if (found.includes(bare)) continue;
      found.push(bare);
      const next = dirs.map((dir) => join(dir, `${name}.plain`)).find((candidate) => existsSync(candidate));
      if (next !== undefined) visit(next);
    }
  };
  visit(plainFile);
  return found;
}

/** The modules a .plain file's frontmatter says it requires. */
function requiresIn(file: string): string[] {
  try {
    const match = /^-{3,}[ \t]*\n(?:([\s\S]*?)\n)?-{3,}[ \t]*(?:\n|$)/.exec(readFileSync(file, "utf8"));
    const front = match?.[1] !== undefined ? (loadYaml(match[1]) as { requires?: unknown } | null) : undefined;
    const requires = front?.requires;
    const names = typeof requires === "string" ? [requires] : Array.isArray(requires) ? requires : [];
    return names.filter((name): name is string => typeof name === "string" && name.trim() !== "").map((name) => name.trim());
  } catch {
    return [];
  }
}

/** The module whose config file is pinned here, when the project folder has that file. */
export function configModuleOf(root: string): string | undefined {
  const module = pinnedConfigModule();
  return module !== undefined && moduleConfigsOf(root).includes(module) ? module : undefined;
}

export const THINKING_LEVELS = ["off", "minimal", "low", "medium", "high", "xhigh", "max"] as const;
export type ThinkingLevel = (typeof THINKING_LEVELS)[number];

/** A model, and how hard it thinks - either may be left to the one it inherits from. */
export interface ModelChoice {
  /** "provider/model-id". */
  model?: string;
  thinking?: ThinkingLevel;
}

/**
 * The agents turri starts, by what they do - each can be given its own model, thinking and turn limit (`models:`).
 * The conformance agent writes the conformance tests and fixes the code they find wrong; the unit-test and conformance
 * arbiters are both `arbiter`. No agent judges a conformance run any more: a `models: judge` entry, as an `explorer`
 * one, is an earlier turri's and is ignored - as are the capture tiers (`capture`, `capture-analysis`,
 * `capture-exploration`): capture's sub-agents are coding agents.
 */
export const AGENT_ROLES = ["chat", "sentinel", "planner", "diagnosis", "launch", "coding", "conformance", "reviewer", "test-reviewer", "arbiter", "debugger"] as const;
export type AgentRole = (typeof AGENT_ROLES)[number];

/**
 * How hard each role thinks when nothing names a level - not the config's `models:`, nor a `:level` on the model it is
 * given. The agents that do the work - write the code and the tests, launch - think little: they work from a
 * spec that leaves little to guess, and every turn of theirs is many. The ones that judge - review, weigh, plan, find a
 * cause - think more: a wrong call there costs pulses. The conversation keeps its own level, pi's.
 */
export const ROLE_THINKING: Partial<Record<AgentRole, ThinkingLevel>> = {
  coding: "low",
  conformance: "low",
  launch: "low",
  reviewer: "medium",
  "test-reviewer": "medium",
  arbiter: "medium",
  debugger: "medium",
  planner: "medium",
  diagnosis: "medium",
};

/** The roles on the conversation's side: without their own entry they take the chat's model, not `default`. */
// The launch is not: it follows steps - a script, a start command - and runs on the coding model, thinking low. Nor
// is the diagnosis: a post-mortem of a job that failed, read by the person - it runs on the coding model, thinking medium.
const CHAT_SIDE: readonly AgentRole[] = ["chat", "sentinel", "planner"];

/** A role's model and thinking, and how long each of its turns may take, in seconds - each may be left out. */
export interface RoleChoice extends ModelChoice {
  turnLimit?: number;
}

function isThinkingLevel(value: unknown): value is ThinkingLevel {
  return typeof value === "string" && (THINKING_LEVELS as readonly string[]).includes(value);
}

/**
 * A model choice as the one string every agent is given, in pi's own form: "provider/id", with
 * ":level" when it names how hard to think - ":level" alone for the default model thinking so.
 */
export function modelSpec(choice: ModelChoice | undefined): string | undefined {
  if (choice === undefined || (choice.model === undefined && choice.thinking === undefined)) return undefined;
  return `${choice.model ?? ""}${choice.thinking !== undefined ? `:${choice.thinking}` : ""}`;
}

/** A model spec back into its model and thinking level - "provider/id:high", "provider/id", ":high". */
export function splitModelSpec(spec: string | undefined): ModelChoice {
  const given = spec?.trim() ?? "";
  if (given === "") return {};
  const colon = given.lastIndexOf(":");
  const level = colon === -1 ? undefined : given.slice(colon + 1);
  if (colon !== -1 && isThinkingLevel(level)) {
    const model = given.slice(0, colon);
    return { ...(model !== "" ? { model } : {}), thinking: level };
  }
  return { model: given };
}

/**
 * A model spec's model alone, its thinking left behind: what a judging role falls back on when it runs on the coding
 * model - the model, not how hard the coding agent was told to think. Its role's level (ROLE_THINKING) applies instead.
 */
export function modelOnly(spec: string | undefined): ModelChoice {
  const { model } = splitModelSpec(spec);
  return model !== undefined ? { model } : {};
}

/** A choice with what it leaves out taken from the one it inherits from - or that one, when it is not given at all. */
export function inheritModel(own: ModelChoice | undefined, from: ModelChoice | undefined): ModelChoice | undefined {
  if (own === undefined) return from;
  const model = own.model ?? from?.model;
  const thinking = own.thinking ?? from?.thinking;
  return { ...(model !== undefined ? { model } : {}), ...(thinking !== undefined ? { thinking } : {}) };
}

/**
 * The three models as they hold: judge-model inherits from the coding model, the coding model from the harness model -
 * `models:` over them: `chat` over harness-model, `coding` over coding-model, and `default` between the harness model
 * and the rest.
 */
export function projectModels(config: Pick<ProjectConfig, "harnessModel" | "codingModel" | "judgeModel" | "models">): {
  harness?: ModelChoice;
  coding?: ModelChoice;
  judge?: ModelChoice;
} {
  const models = config.models ?? {};
  const harness = inheritModel(choiceOf(models.chat), config.harnessModel);
  const coding = inheritModel(choiceOf(models.coding), inheritModel(config.codingModel, inheritModel(choiceOf(models.default), harness)));
  // judge-model falls back on the coding model, not on how hard it thinks: a reviewing role thinks as ROLE_THINKING has it.
  const codingModel = coding?.model !== undefined ? { model: coding.model } : undefined;
  return { harness, coding, judge: inheritModel(config.judgeModel, inheritModel(choiceOf(models.default), codingModel)) };
}

/**
 * What a skill run from the command line runs on: the project's harness model, as a skill in the chat runs on the
 * chat's - or its coding model, for a skill that names it (`metadata.model: coding`) - undefined, and pi's default,
 * when the project names none.
 */
export function skillModel(root: string, role: "harness" | "coding" = "harness"): string | undefined {
  return modelSpec(projectModels(readProjectConfig(root, configModuleOf(root)))[role]);
}

/** A role entry's model and thinking alone. */
function choiceOf(entry: RoleChoice | undefined): ModelChoice | undefined {
  if (entry === undefined || (entry.model === undefined && entry.thinking === undefined)) return undefined;
  return { ...(entry.model !== undefined ? { model: entry.model } : {}), ...(entry.thinking !== undefined ? { thinking: entry.thinking } : {}) };
}

/** What this model setting itself says, by its /settings key. Nothing inherited, and no role's turn limit. */
export function configuredModel(config: ProjectConfig, key: string): ModelChoice | undefined {
  if (key === CONFIG_KEYS.harnessModel) return config.harnessModel;
  if (key === CONFIG_KEYS.codingModel) return config.codingModel;
  if (key === CONFIG_KEYS.judgeModel) return config.judgeModel;
  if (!key.startsWith("models.")) return undefined;
  const role = key.slice("models.".length);
  const name = role === "default" ? role : AGENT_ROLES.find((candidate) => candidate === role);
  return name === undefined ? undefined : choiceOf(config.models?.[name]);
}

/**
 * What the config itself says a role runs on - its own entry, the key that names it (judge-model, for the test
 * review), then `default` (the chat's side: the chat's model instead) - or nothing when it says nothing
 * of it, and the role runs on what it is given: the job's model, which the command line and the conversation choose.
 * The coding role always runs on what it is given: its config is already in it (projectModels).
 */
export function roleModel(config: Pick<ProjectConfig, "harnessModel" | "judgeModel" | "models">, role: AgentRole): ModelChoice | undefined {
  if (role === "coding") return undefined;
  const models = config.models ?? {};
  const own = choiceOf(models[role]);
  // The debugger looks at the coding agent's failure: without its own entry it runs on the model it is given - a stronger one.
  if (role === "debugger") return own;
  if (CHAT_SIDE.includes(role)) return own === undefined ? undefined : inheritModel(own, inheritModel(choiceOf(models.chat), config.harnessModel));
  // The test review runs on judge-model, its own entry over it.
  const legacy = role === "test-reviewer" ? config.judgeModel : undefined;
  return inheritModel(own, inheritModel(legacy, choiceOf(models.default)));
}

/** How long each turn of a role's agents may take, in milliseconds: its own, `default`'s, `turn-limit:`'s - or undefined, the harness's default. */
export function roleTurnLimitMs(config: Pick<ProjectConfig, "models" | "turnLimit">, role: AgentRole | undefined): number | undefined {
  const models = config.models ?? {};
  const seconds = (role !== undefined ? models[role]?.turnLimit : undefined) ?? models.default?.turnLimit ?? config.turnLimit;
  return seconds !== undefined ? seconds * 1000 : undefined;
}

/** A whole number of at least 1, as the config gives it - or nothing. */
function positiveInteger(value: unknown): number | undefined {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 ? value : undefined;
}

/** A model as the config gives it: a string, or `model:` and `thinking:`. */
function modelChoice(value: unknown): ModelChoice | undefined {
  if (typeof value === "string") return text(value) !== undefined ? splitModelSpec(value) : undefined;
  if (value === null || typeof value !== "object" || Array.isArray(value)) return undefined;
  const raw = value as Record<string, unknown>;
  const model = text(raw.model) ?? text(raw.name) ?? text(raw.ref);
  const thinking = isThinkingLevel(raw.thinking) ? raw.thinking : undefined;
  if (model === undefined && thinking === undefined) return undefined;
  return { ...(model !== undefined ? { model } : {}), ...(thinking !== undefined ? { thinking } : {}) };
}

/** A role's entry under `models:`: a model string, or `model:`, `thinking:` and `turn-limit:`. */
function roleChoice(value: unknown): RoleChoice | undefined {
  const choice = modelChoice(value);
  const raw = value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  const turnLimit = turnLimitSetting(raw["turn-limit"] ?? raw.turn_limit);
  if (choice === undefined && turnLimit === undefined) return undefined;
  return { ...(choice ?? {}), ...(turnLimit !== undefined ? { turnLimit } : {}) };
}

/** A turn limit in seconds: a whole number, 0 for none. */
function turnLimitSetting(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.round(value) : undefined;
}

/** `models:` - each role's entry, by its name; `default` for every role not named. */
function modelsSetting(value: unknown): ProjectConfig["models"] {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return undefined;
  const models: NonNullable<ProjectConfig["models"]> = {};
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    const name = key.replace(/_/g, "-");
    if (name !== "default" && !(AGENT_ROLES as readonly string[]).includes(name)) continue;
    const choice = roleChoice(entry);
    if (choice !== undefined) models[name as AgentRole | "default"] = choice;
  }
  return Object.keys(models).length > 0 ? models : undefined;
}

/** `sentinel:` - on, off, or `ask`: on once the person says so, asked before it first opens in a session. */
export type SentinelSetting = boolean | "ask";

/** How work is cut into pulses: `auto` (planner groups up to max-specs-per-pulse) or `module` (one whole pulse per module). */
export type PulseMode = "auto" | "module";

export interface ProjectConfig {
  /** The .plain file the module command builds when it is given none. */
  module?: string;
  /** The model `turri` starts with: the one the person talks to. */
  harnessModel?: ModelChoice;
  /** The model the rendering agents run on - every render, conformance, repair and spec change. Unset: the harness model. */
  codingModel?: ModelChoice;
  /**
   * The model of the agents that look over the work rather than do it: the reviews - of the code and of the conformance
   * tests - and the debugger, when `models:` names none for it. No agent is called the judge any more. Unset: the coding model.
   */
  judgeModel?: ModelChoice;
  /**
   * Whether the code and its unit tests - and the conformance tests - are reviewed once they pass: two reviews at
   * most, the second weighed by the arbiter. false: the work goes on once its tests pass. Unset: false.
   */
  review?: boolean;
  /**
   * Whether the coding agent and the reviewer have can_it_fail: a bug put in the code for one run of the unit tests,
   * to see that a test catches it - on a copy, or in place and put back after. Unset: true.
   */
  mutationTesting?: boolean;
  /**
   * Whether turri stops a running job the spec has moved on from - a spec change, or a file it links edited - and
   * regenerates the spec as it now is instead. false: the job runs to its end and lands what it was regenerating, and
   * what changed since is regenerated on top of it by the next job: something lands as soon as it can, the software
   * evolving job by job. The person's own halt stops a job either way. Unset: true.
   */
  allowToStopJobs?: boolean;
  /**
   * Whether every pulse that lands code is launched (docs/launch.md): in the background, on the launch track - the newest
   * commit winning, no pulse waiting on it - by an agent that follows the project's launch guidance. Unset: false.
   */
  launchAfterPulse?: boolean;
  /**
   * Whether the session has a sentinel: a chat of its own that every finished pulse goes to - checked, what is launched tested,
   * and what is wrong put to the person - instead of the chat that asked for it (docs/sentinel.md). `ask`: the person is
   * asked, before it first opens in a session, whether to start it. Unset: ask.
   */
  sentinel?: SentinelSetting;
  /**
   * The folder of the test plain files, from the project's folder: a functional spec's scenarios are in its test plain
   * file in `<test-dir>/<module>/`. Unset: `tests`.
   */
  testDir?: string;
  /**
   * Whether functional specs' scenarios are written and conformance tested (conformance-switch.ts). False: none - no
   * conformance pulse, no conformance testing script, the chat's conform refused; the test plain
   * files there are kept, and not tested. They make each change take about twice as long, so only the person turns them
   * on - /conform, or this key. Unset: false.
   */
  conformanceTests?: boolean;
  /**
   * Whether `/capture` writes test reqs, testing scenarios and a conformance testing script, turning `conformance-tests: true`
   * on in the captured project. False (`capture-conformance: false`, or `turri --skip-capture-conformance`): skips all three
   * and leaves conformance tests off. Unset: true.
   */
  captureConformance?: boolean;
  /**
   * A folder, from the project's folder, that a codebase requiring no other module starts from - a copy of it, once,
   * before its first pulse: code to build on, files to use (src/regenerate/base-folder.ts). Unset: it starts empty.
   */
  baseFolder?: string;
  /**
   * A folder, from the project's folder, that every requires chain of the project is built in - one codebase, whichever
   * module is asked for, its code built on what is there already: an application to work on, the project's folder inside
   * it (`build-into: ..`). The records, notes and history are turri's, kept in `.turri/build-into/` (src/regenerate/place.ts).
   * The project's alone. Unset: each module is built in `plain_modules/<module>/code`, on a copy of the one it requires.
   */
  buildInto?: string;
  /**
   * The codebase the project's ***plain is captured from, by path from the project's folder (`..` for a project in `plain/`
   * inside it): where `/capture` with no path captures from, and what `base-folder:` is ignored for when `build-into:`
   * names the same folder - the code is regenerated there, on the files the base folder was copied from. Written by
   * `openProject` and by capture. The project's alone. Unset: the project is captured from no codebase.
   */
  captureFrom?: string;
  /** Path from the root to the unit testing script. */
  unittestsScript?: string;
  /** Path from the root to the conformance testing script. */
  conformanceTestsScript?: string;
  /** Run on the build before every conformance testing script run: `<script> <build folder>`. */
  prepareEnvironmentScript?: string;
  /**
   * What the testing scripts run on, on this machine: the code in place (the default) - as for an integration whose
   * scripts merge it into a host codebase - or a fresh copy of the code.
   */
  testingScriptsRunOn?: "copy" | "in-place";
  /** How many jobs run at once in the chat - modules that share nothing build side by side up to it. Unset: from the machine's memory. */
  parallelJobs?: number;
  /**
   * The ***plain authoring rules (genome/rules/<name>.md) left out of the conversation's prompt and every spec-writing
   * agent's, by name: a rule a project's own skills or AGENTS.md replace. The project's alone.
   */
  rulesOff?: string[];
  /**
   * Tokens of conversation - what an agent has done, past its instructions - after which an agent that keeps its
   * session through a job is compacted between turns. The project's alone. Unset: 100k.
   */
  compactAt?: number;
  /** The most functional specs the planner puts in one pulse. Unset: 3. A module's own file wins. */
  /** How work is cut into pulses: `auto` (default) or `module` (one whole pulse per module, skipping the planner). */
  pulseMode?: PulseMode;
  maxSpecsPerPulse?: number;
  /** The most lines of spec - its functional specs and the definitions they bring - in one pulse; past it, split. Unset: 120. */
  maxLinesPerPulse?: number;
  /**
   * What passes through to the agents' commands beside the scrubbed environment: every variable of the dotenv `files`
   * (paths from the project root), and the `vars` named, from the environment turri was started in. A module's own are
   * added to the project's.
   */
  agentEnv?: { files: string[]; vars: string[] };
  /**
   * Folders of this machine an agent's commands may read beside the system's and the toolchains turri finds itself: a
   * toolchain installed somewhere unusual. A module's own are added to the project's.
   */
  toolchains?: string[];
  /**
   * Megabytes of the ledger - what turri did, as facts, in .turri/ledger - the project keeps: past it, the oldest runs'
   * are pruned when a run first writes. 0 keeps none, and writes none. The project's alone. Unset: 100.
   */
  ledgerKeep?: number;
  /**
   * Whether turri keeps what it writes for a person debugging it: every agent's whole log and saved session, each
   * pulse's log, the testing scripts' and services' outputs, the agents' temporary files, and the dependencies installed
   * in the modules a chain has left behind. Off, only what turri reads to work is kept. The project's alone. Unset: false.
   */
  debug?: boolean;
  /**
   * Megabytes of package caches - plain_modules/.turri/cache, and the caches in the agents' home folders - the project
   * keeps: past it, the least recently written are removed when a run first starts an agent's command. 0 keeps none.
   * The project's alone. Unset: 4096.
   */
  cacheKeep?: number;
  /** Each agent role's own model, thinking and turn limit; `default` for every role not named. */
  models?: Partial<Record<AgentRole | "default", RoleChoice>>;
  /** Seconds each turn of an agent a render starts has, for every role without its own. Unset: 120. 0: none. */
  turnLimit?: number;
  /**
   * Seconds a command may run before it is stopped - an agent's own, and each run of a testing script, which counts as
   * failed when stopped. `TURRI_COMMAND_TIMEOUT` in turri's environment wins over it. Unset: 120.
   */
  commandTimeout?: number;
}

/** The config keys, as written in the file. */
export const CONFIG_KEYS = {
  module: "module",
  harnessModel: "harness-model",
  codingModel: "coding-model",
  judgeModel: "judge-model",
  review: "review",
  mutationTesting: "mutation-testing",
  allowToStopJobs: "allow-to-stop-jobs",
  launchAfterPulse: "launch-after-pulse",
  sentinel: "sentinel",
  testDir: "test-dir",
  conformanceTests: "conformance-tests",
  captureConformance: "capture-conformance",
  baseFolder: "base-folder",
  buildInto: "build-into",
  captureFrom: "capture-from",
  unittestsScript: "unittests-script",
  conformanceTestsScript: "conformance-tests-script",
  prepareEnvironmentScript: "prepare-environment-script",
  testingScriptsRunOn: "testing-scripts-run-on",
  parallelJobs: "parallel-jobs",
  rulesOff: "rules-off",
  compactAt: "compact-at",
  pulseMode: "pulse-mode",
  maxSpecsPerPulse: "max-specs-per-pulse",
  maxLinesPerPulse: "max-lines-per-pulse",
  agentEnv: "agent-env",
  toolchains: "toolchains",
  ledgerKeep: "ledger-keep",
  debug: "debug",
  cacheKeep: "cache-keep",
  models: "models",
  turnLimit: "turn-limit",
  commandTimeout: "command-timeout",
} as const satisfies Record<keyof ProjectConfig, string>;

function whatScriptsRunOn(value: unknown): "copy" | "in-place" | undefined {
  return value === "copy" || value === "in-place" ? value : undefined;
}

function text(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : undefined;
}

/**
 * The project's config - with a module's own file over it, when one is named - or nothing of it when there is no file or it does
 * not parse.
 */
export function readProjectConfig(root: string, module?: string): ProjectConfig {
  return withSessionOverrides(root, readLayeredConfig(root, module));
}

function readLayeredConfig(root: string, module?: string): ProjectConfig {
  // A key turri has renamed, renamed in the files as they are first read.
  renameOldKeys(root);
  // The person's global config under the project's: the project's file overrides any key of it.
  const project = overGlobal(readConfigFile(join(root, projectConfigFile(root))));
  if (module === undefined) return project;
  const own = readConfigFile(join(root, moduleConfigFileIn(root, module)));
  // The project's alone: one conversation, one module built when none is named.
  const merged: ProjectConfig = { ...project };
  for (const key of Object.keys(CONFIG_KEYS) as Array<keyof ProjectConfig>) {
    if (key === "module" || key === "buildInto" || key === "captureFrom" || key === "harnessModel" || key === "parallelJobs" || key === "rulesOff" || key === "compactAt" || key === "ledgerKeep" || key === "debug" || key === "cacheKeep" || key === "toolchains" || key === "agentEnv" || own[key] === undefined) continue;
    (merged as Record<string, unknown>)[key] = own[key];
  }
  merged.agentEnv = joinAgentEnv(project.agentEnv, own.agentEnv);
  merged.toolchains = project.toolchains !== undefined && own.toolchains !== undefined ? [...new Set([...project.toolchains, ...own.toolchains])] : (own.toolchains ?? project.toolchains);
  merged.codingModel = inheritModel(own.codingModel, project.codingModel);
  merged.judgeModel = inheritModel(own.judgeModel, project.judgeModel);
  merged.models = joinModels(project.models, own.models);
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
  merged.toolchains = global.toolchains !== undefined && project.toolchains !== undefined ? [...new Set([...global.toolchains, ...project.toolchains])] : (project.toolchains ?? global.toolchains);
  merged.codingModel = inheritModel(project.codingModel, global.codingModel);
  merged.judgeModel = inheritModel(project.judgeModel, global.judgeModel);
  merged.models = joinModels(global.models, project.models, { chat: true });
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
export type ConfigOverrides = Partial<Pick<ProjectConfig, "harnessModel" | "codingModel" | "judgeModel" | "review" | "mutationTesting" | "debug" | "captureConformance" | "pulseMode">>;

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
export function dropConfigOverride(folder: string, key: keyof ConfigOverrides): void {
  const project = sessionProjectOf(folder);
  if (project === undefined) return;
  const { [key]: _dropped, ...rest } = sessionOverrides.get(project)!;
  setConfigOverrides(project, rest);
}

/** `--review <value>`, `--mutation-testing <value>`: the config's own, true or false. Undefined for anything else. */
export function booleanOption(value: string): boolean | undefined {
  const word = value.trim().toLowerCase();
  return word === "true" ? true : word === "false" ? false : undefined;
}

/** The config with the session's overrides in place of the keys they name. */
function withSessionOverrides(root: string, config: ProjectConfig): ProjectConfig {
  const given = Object.entries(configOverrides(root));
  return given.length === 0 ? config : { ...config, ...Object.fromEntries(given) };
}

/** A module's `models:` over the project's, role by role - each entry taking what it leaves out from the project's; the chat's the project's alone. */
function joinModels(project: ProjectConfig["models"], own: ProjectConfig["models"], options: { chat?: boolean } = {}): ProjectConfig["models"] {
  if (own === undefined) return project;
  const joined: NonNullable<ProjectConfig["models"]> = { ...(project ?? {}) };
  for (const [role, entry] of Object.entries(own) as Array<[AgentRole | "default", RoleChoice]>) {
    // A module's file never sets the conversation's model; a project's, over the global config, does.
    if (role === "chat" && options.chat !== true) continue;
    const base = project?.[role];
    const choice = inheritModel(choiceOf(entry), choiceOf(base));
    const turnLimit = entry.turnLimit ?? base?.turnLimit;
    joined[role] = { ...(choice ?? {}), ...(turnLimit !== undefined ? { turnLimit } : {}) };
  }
  return joined;
}

/** A module's `agent-env:` added to the project's. */
function joinAgentEnv(project: ProjectConfig["agentEnv"], own: ProjectConfig["agentEnv"]): ProjectConfig["agentEnv"] {
  if (project === undefined || own === undefined) return own ?? project;
  return { files: [...new Set([...project.files, ...own.files])], vars: [...new Set([...project.vars, ...own.vars])] };
}

/** An `agent-env:` as the config gives it: dotenv files and variable names, or nothing when it names neither. */
function agentEnvSetting(value: unknown): ProjectConfig["agentEnv"] {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return undefined;
  const list = (items: unknown) =>
    (Array.isArray(items) ? items : typeof items === "string" ? [items] : []).filter((item): item is string => typeof item === "string" && item.trim() !== "").map((item) => item.trim());
  const raw = value as { files?: unknown; vars?: unknown };
  const setting = { files: list(raw.files), vars: list(raw.vars) };
  return setting.files.length > 0 || setting.vars.length > 0 ? setting : undefined;
}

function withoutUndefined(config: ProjectConfig): ProjectConfig {
  return Object.fromEntries(Object.entries(config).filter(([, value]) => value !== undefined)) as ProjectConfig;
}

/** Where the test plain files are when `test-dir:` does not say. */
export const DEFAULT_TEST_DIR = "tests";

/** The folder of a module's project's test plain files: `test-dir:` - its own file's over the project's - from the project's folder. */
export function testDirOf(plainFile: string): string {
  return resolve(projectDirOf(resolve(plainFile)), configForSpec(plainFile).testDir ?? DEFAULT_TEST_DIR);
}

/** The config a spec is built with: its project's, with its module's own file over it - or a required module's (`configModuleFor`). */
export function configForSpec(plainFile: string): ProjectConfig {
  const root = projectDirOf(resolve(plainFile));
  // Two module files among the modules it requires: the project's alone, read as anything reads it - the parse, and
  // every call that would build the module, refuse it with why (`configModuleFor`).
  let module: string | undefined;
  try {
    module = configModuleFor(plainFile);
  } catch {
    module = undefined;
  }
  return readProjectConfig(root, module);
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

/** How long before it was read a config file must have last changed for its stamp to be trusted. */
const RACY_MS = 1_000;

const keptConfigs = new Map<string, { stamp: string; config: ProjectConfig; readAt: number }>();

function readConfigFileNow(path: string): ProjectConfig {
  let parsed: unknown;
  try {
    parsed = loadYaml(readFileSync(path, "utf8"));
  } catch {
    return {};
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return {};
  const raw = Object.fromEntries(Object.entries(parsed).map(([key, value]) => [key.replace(/_/g, "-"), value]));
  return {
    module: text(raw[CONFIG_KEYS.module]),
    harnessModel: modelChoice(raw[CONFIG_KEYS.harnessModel]),
    codingModel: modelChoice(raw[CONFIG_KEYS.codingModel]) ?? modelChoice(raw.model),
    judgeModel: modelChoice(raw[CONFIG_KEYS.judgeModel]),
    review: typeof raw[CONFIG_KEYS.review] === "boolean" ? (raw[CONFIG_KEYS.review] as boolean) : undefined,
    mutationTesting: typeof raw[CONFIG_KEYS.mutationTesting] === "boolean" ? (raw[CONFIG_KEYS.mutationTesting] as boolean) : undefined,
    allowToStopJobs: typeof raw[CONFIG_KEYS.allowToStopJobs] === "boolean" ? (raw[CONFIG_KEYS.allowToStopJobs] as boolean) : undefined,
    launchAfterPulse: typeof raw[CONFIG_KEYS.launchAfterPulse] === "boolean" ? (raw[CONFIG_KEYS.launchAfterPulse] as boolean) : undefined,
    sentinel: typeof raw[CONFIG_KEYS.sentinel] === "boolean" || raw[CONFIG_KEYS.sentinel] === "ask" ? (raw[CONFIG_KEYS.sentinel] as SentinelSetting) : undefined,
    testDir: text(raw[CONFIG_KEYS.testDir]),
    conformanceTests: typeof raw[CONFIG_KEYS.conformanceTests] === "boolean" ? (raw[CONFIG_KEYS.conformanceTests] as boolean) : undefined,
    captureConformance: typeof raw[CONFIG_KEYS.captureConformance] === "boolean" ? (raw[CONFIG_KEYS.captureConformance] as boolean) : undefined,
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
    rulesOff: Array.isArray(raw[CONFIG_KEYS.rulesOff]) ? (raw[CONFIG_KEYS.rulesOff] as unknown[]).filter((name): name is string => typeof name === "string") : undefined,
    compactAt:
      typeof raw[CONFIG_KEYS.compactAt] === "number" && Number.isInteger(raw[CONFIG_KEYS.compactAt]) && (raw[CONFIG_KEYS.compactAt] as number) >= 1000
        ? (raw[CONFIG_KEYS.compactAt] as number)
        : undefined,
    parallelJobs:
      typeof raw[CONFIG_KEYS.parallelJobs] === "number" && Number.isInteger(raw[CONFIG_KEYS.parallelJobs]) && (raw[CONFIG_KEYS.parallelJobs] as number) >= 1
        ? (raw[CONFIG_KEYS.parallelJobs] as number)
        : undefined,
    pulseMode: raw[CONFIG_KEYS.pulseMode] === "auto" || raw[CONFIG_KEYS.pulseMode] === "module" ? (raw[CONFIG_KEYS.pulseMode] as PulseMode) : undefined,
    maxSpecsPerPulse: positiveInteger(raw[CONFIG_KEYS.maxSpecsPerPulse]),
    maxLinesPerPulse: positiveInteger(raw[CONFIG_KEYS.maxLinesPerPulse]),
    ledgerKeep:
      typeof raw[CONFIG_KEYS.ledgerKeep] === "number" && Number.isInteger(raw[CONFIG_KEYS.ledgerKeep]) && (raw[CONFIG_KEYS.ledgerKeep] as number) >= 0
        ? (raw[CONFIG_KEYS.ledgerKeep] as number)
        : undefined,
    debug: typeof raw[CONFIG_KEYS.debug] === "boolean" ? (raw[CONFIG_KEYS.debug] as boolean) : undefined,
    cacheKeep:
      typeof raw[CONFIG_KEYS.cacheKeep] === "number" && Number.isInteger(raw[CONFIG_KEYS.cacheKeep]) && (raw[CONFIG_KEYS.cacheKeep] as number) >= 0
        ? (raw[CONFIG_KEYS.cacheKeep] as number)
        : undefined,
    models: modelsSetting(raw[CONFIG_KEYS.models]),
    commandTimeout: typeof raw[CONFIG_KEYS.commandTimeout] === "number" && Number.isFinite(raw[CONFIG_KEYS.commandTimeout]) && (raw[CONFIG_KEYS.commandTimeout] as number) > 0 ? (raw[CONFIG_KEYS.commandTimeout] as number) : undefined,
    turnLimit: turnLimitSetting(raw[CONFIG_KEYS.turnLimit]),
  };
}

/** Keys a config file is read for besides CONFIG_KEYS: the older spellings turri still takes. */
const OLDER_KEYS = ["model", "turn_limit"];

/** Whether turri reads a top-level key of a config file: one of its settings, or an older spelling it still takes. */
export function readsConfigKey(key: string): boolean {
  return (Object.values(CONFIG_KEYS) as string[]).includes(key) || OLDER_KEYS.includes(key);
}

/**
 * The keys of the project's own config files - config.turri.yaml and each module's - that turri reads nothing of: a setting
 * turri no longer has (`test-advisor`), or one misspelt. Said as turri starts, so a setting the person thinks is on is
 * not silently ignored. config.yaml is left out: it may be another tool's, with keys of its own.
 */
export function unknownConfigKeys(root: string): Array<{ file: string; keys: string[] }> {
  // An old name of a renamed key is said on a line of its own (configLines), not as a key turri does not read.
  const known = (key: string) => readsConfigKey(key) || key in RENAMED_KEYS;
  const found: Array<{ file: string; keys: string[] }> = [];
  for (const file of namesIn(root).filter((name) => /^config\.turri(\.[^.]+)?\.yaml$/.test(name)).sort()) {
    let parsed: unknown;
    try {
      parsed = loadYaml(readFileSync(join(root, file), "utf8"));
    } catch {
      continue;
    }
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) continue;
    const keys = Object.keys(parsed).filter((key) => !known(key));
    if (keys.length > 0) found.push({ file, keys });
  }
  return found;
}

/**
 * What a line under the banner about a config file is, for a host that draws them without reading their text: `renamed`,
 * a key turri renamed in the file - information, nothing to do; `old-beside-new`, an old name left beside its new one,
 * doing nothing - take it out; `unknown`, keys turri does not read - take them out, or fix their spelling.
 */
export type ConfigLineKind = "broken" | "renamed" | "old-beside-new" | "unknown";

export interface ConfigLine {
  kind: ConfigLineKind;
  /** The file, from the project: `config.turri.yaml`, `config.turri.<module>.yaml`. */
  file: string;
  /** The line, as the terminal shows it. */
  text: string;
}

/**
 * The banner's lines for the project's config files: each key turri renamed in them this process, each old name left
 * beside its new one - doing nothing - and each file with keys turri does not read.
 */
export function configLines(root: string): ConfigLine[] {
  const projectFile = projectConfigFile(root);
  const broken = configProblems(root).map((problem): ConfigLine => {
    const module = /^config\.turri\.(.+)\.yaml$/.exec(problem.file)?.[1];
    let then: string;
    if (problem.file !== projectFile && module !== undefined) {
      then = `nothing is regenerated, and module ${module} is read with ${projectFile}'s settings alone`;
    } else {
      // The chat never falls to pi's own choice of model: it runs on the one the file still names for certain, or on none.
      const spec = chatHarnessModel(root).spec;
      then =
        "nothing is regenerated, every other setting is at its default, and the chat " +
        (spec !== undefined ? `talks to ${spec}, the harness-model the file still names for certain, so it can put the file right` : "sends nothing, as the file names no harness-model for certain - put it right by hand");
    }
    return { kind: "broken", file: problem.file, text: `${problem.text} - so none of ${problem.file} applies: ${then}. Set each key once.` };
  });
  const renamed = renameOldKeys(root).map(({ file, from, to }): ConfigLine => ({ kind: "renamed", file, text: `${file}: ${from} is called ${to} now - turri renamed it there, its value kept.` }));
  const left: ConfigLine[] = [];
  for (const file of namesIn(root).filter((name) => /^config\.turri(\.[^.]+)?\.yaml$/.test(name)).sort()) {
    let parsed: unknown;
    try {
      parsed = loadYaml(readFileSync(join(root, file), "utf8"));
    } catch {
      continue;
    }
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) continue;
    for (const [from, to] of Object.entries(RENAMED_KEYS)) {
      if (from in parsed && to in parsed) left.push({ kind: "old-beside-new", file, text: `${file} has ${from}, the old name of ${to}, which it sets too: ${from} does nothing - take it out.` });
    }
  }
  const unknown = unknownConfigKeys(root).map(
    ({ file, keys }): ConfigLine => ({
      kind: "unknown",
      file,
      text: `${file} has ${keys.length === 1 ? "a key" : "keys"} turri does not read - ${keys.join(", ")}: no setting turri has, so ${keys.length === 1 ? "it does" : "they do"} nothing. Take ${keys.length === 1 ? "it" : "them"} out, or see docs/config.md for the spelling.`,
    }),
  );
  return [...broken, ...renamed, ...left, ...unknown];
}

/** The model a person's chat runs on, as the project names it - see `chatHarnessModel`. */
export interface ChatModelNamed {
  /** provider/model-id[:thinking] - none when the project names none, and the chat is on pi's own choice. */
  spec?: string;
  /** Why config.turri.yaml does not parse, while it does not: the chat runs only on a model the file still names for certain. */
  problem?: string;
}

/**
 * The harness-model a person's chat runs on: config.turri.yaml's, with the session's own over it. While the file does not
 * parse it is read as empty - every other setting at its default - but the chat never falls to pi's own choice of model,
 * the first provider with credentials, billed unseen: it runs on the model the file still names for certain, its
 * `harness-model:` line and its `models:` block read alone, else on none (`problem` alone).
 */
export function chatHarnessModel(root: string): ChatModelNamed {
  const file = join(root, projectConfigFile(root));
  const problem = configFileProblem(file);
  if (problem === undefined) {
    const spec = modelSpec(projectModels(readProjectConfig(root)).harness);
    return spec !== undefined ? { spec } : {};
  }
  const spec = harnessNamedIn(root, file);
  return { ...(spec !== undefined ? { spec } : {}), problem };
}

/** The top-level keys that name the chat's model. */
const CHAT_MODEL_KEYS = new Set<string>([CONFIG_KEYS.harnessModel, CONFIG_KEYS.models]);

/**
 * The harness-model a config file that does not parse still names for certain: its top-level `harness-model:` line and
 * `models:` block, read alone - each there at most once, and parsing on their own - with the session's own over them.
 * None when they do not say for certain.
 */
function harnessNamedIn(root: string, path: string): string | undefined {
  let lines: string[];
  try {
    lines = readFileSync(path, "utf8").split(/\r?\n/);
  } catch {
    return undefined;
  }
  const kept: string[] = [];
  const seen = new Map<string, number>();
  let keeping = false;
  for (const line of lines) {
    const key = /^([A-Za-z_][\w.-]*)\s*:/.exec(line)?.[1]?.replace(/_/g, "-");
    if (key !== undefined) {
      keeping = CHAT_MODEL_KEYS.has(key);
      if (keeping) seen.set(key, (seen.get(key) ?? 0) + 1);
    } else if (/^[^\s#]/.test(line)) {
      keeping = false;
    }
    if (keeping) kept.push(line);
  }
  if ([...seen.values()].some((count) => count > 1)) return undefined;
  let raw: Record<string, unknown> = {};
  if (kept.length > 0) {
    let parsed: unknown;
    try {
      parsed = loadYaml(kept.join("\n"));
    } catch {
      return undefined;
    }
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return undefined;
    raw = Object.fromEntries(Object.entries(parsed).map(([key, value]) => [key.replace(/_/g, "-"), value]));
  }
  const named: ProjectConfig = { harnessModel: modelChoice(raw[CONFIG_KEYS.harnessModel]), models: modelsSetting(raw[CONFIG_KEYS.models]) };
  return modelSpec(projectModels(withSessionOverrides(root, withoutUndefined(named))).harness);
}

/**
 * Why a config file does not parse - its line and what YAML says, a key set twice among them - or undefined when it
 * parses or is not there. turri reads a config that does not parse as empty, every setting at its default - but a
 * person's chat never on pi's own choice of model (`chatHarnessModel`) - and regenerates nothing with it: said, never
 * silently.
 */
export function configFileProblem(path: string): string | undefined {
  let text: string;
  try {
    if (!statSync(path).isFile()) return undefined;
    text = readFileSync(path, "utf8");
  } catch {
    return undefined;
  }
  return configTextProblem(basename(path), text);
}

/** A config.turri.yaml or a module's own config.turri.<module>.yaml, by its name. */
const TURRI_CONFIG_NAME = /^config\.turri(\.[^/\\]+)?\.yaml$/;

/**
 * Why an agent may not write `text` to `path`, when it is a config.turri*.yaml and the text would not parse - an edit
 * that cut a comment line in two, a key indented under another - or undefined. A config that does not parse is read as
 * empty, so one that parses - `before`, the file as it is - is never written so: the agent is told what is wrong and
 * puts it right, the file as it was. One that does not parse already may be, while it is put right.
 */
export function configWriteRefusal(path: string, text: string, before: string | undefined = textIfThere(path)): string | undefined {
  const file = basename(path);
  if (!TURRI_CONFIG_NAME.test(file)) return undefined;
  if (before !== undefined && configTextProblem(file, before) !== undefined) return undefined;
  const problem = configTextProblem(file, text);
  if (problem === undefined) return undefined;
  return (
    `${problem} - so nothing was written, and ${file} is as it was. A config that does not parse is read as empty: ` +
    "none of it would apply. Set each key once, in a line of its own, and keep every comment line whole."
  );
}

/**
 * A config.turri*.yaml about to be changed by a tool that writes it itself - pi's edit: what it is now, and the check
 * made once the tool has run, which puts the file back when the tool left it not parsing and says why
 * (`configWriteRefusal`), or is undefined.
 */
export function configEditGuard(path: string): () => string | undefined {
  if (!TURRI_CONFIG_NAME.test(basename(path))) return () => undefined;
  const before = textIfThere(path);
  return () => {
    const after = textIfThere(path);
    if (after === undefined || after === before) return undefined;
    const refusal = configWriteRefusal(path, after, before);
    if (refusal === undefined) return undefined;
    if (before === undefined) rmSync(path, { force: true });
    else writeFileSync(path, before);
    return refusal;
  };
}

function textIfThere(path: string): string | undefined {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return undefined;
  }
}

/** Why a config file's text - `file` by name - does not parse, as `configFileProblem` says it, or undefined when it does. */
export function configTextProblem(file: string, text: string): string | undefined {
  try {
    const parsed = loadYaml(text);
    if (parsed !== null && parsed !== undefined && (typeof parsed !== "object" || Array.isArray(parsed))) return `${file} is not a list of settings, a key and its value a line`;
    return undefined;
  } catch (error) {
    const reason = (error as { reason?: unknown }).reason;
    const line = (error as { mark?: { line?: unknown } }).mark?.line;
    const at = typeof line === "number" ? `, line ${line + 1}` : "";
    const key = typeof line === "number" ? /^\s*([\w.-]+)\s*:/.exec(text.split("\n")[line] ?? "")?.[1] : undefined;
    if (reason === "duplicated mapping key") return `${file}${at}: ${key !== undefined ? `${key} is` : "a key is"} set twice`;
    return `${file}${at} does not parse: ${typeof reason === "string" ? reason : error instanceof Error ? error.message.split("\n")[0] : String(error)}`;
  }
}

/** The config files of a project folder that do not parse - config.turri.yaml and each module's own - each with why. */
export function configProblems(root: string): Array<{ file: string; text: string }> {
  // The person's global config is read under every project's: one that does not parse is said with the project's.
  const global = existsSync(globalConfigFile()) ? configFileProblem(globalConfigFile()) : undefined;
  const shown = shownGlobalConfigFile();
  return [
    ...(global !== undefined ? [{ file: shown, text: global.replace(CONFIG_FILE, `the global ${shown}`) }] : []),
    ...namesIn(root)
      // config.yaml only while turri reads it: until it writes config.turri.yaml, it may be another tool's.
      .filter((name) => /^config\.turri(\.[^.]+)?\.yaml$/.test(name) || (name === LEGACY_CONFIG_FILE && usesLegacyConfig(root)))
      .sort()
      .flatMap((file) => {
        const text = configFileProblem(join(root, file));
        return text === undefined ? [] : [{ file, text }];
      }),
  ];
}

/** Why a project's config does not parse, in a sentence for a refusal - undefined when every file of it parses. */
export function brokenConfig(root: string): string | undefined {
  const problems = configProblems(root);
  if (problems.length === 0) return undefined;
  return (
    `${problems.map((problem) => problem.text).join("; ")}. A config that does not parse is read as empty: none of it would apply - ` +
    `not the models, not conformance tests, no other setting - and turri would run on its defaults and pi's. Fix it - each key set once - then ask again.`
  );
}
