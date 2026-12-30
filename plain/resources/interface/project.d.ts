// src/project/base-folder-config.ts
// SDK: all exported declarations
declare module "src/project/base-folder-config.ts" {
// :Project:
// func-id: [resolve-seed-folder, list-seed-files]
/**
 * Project configuration and discovery for `base-folder:` - kept free of `.plaingit` lineage so `checkModule` and `doctor`
 * inspect a project's base folders on disk without loading codebase build records.
 */
/** Raised before a pulse starts when the base folder its codebase is to start from is not there. */
export class MissingBaseFolderError extends Error {
    readonly moduleName: string;
    constructor(moduleName: string, named: string, path: string);
}
// :Project:
// func-id: [resolve-seed-folder, list-seed-files]
/**
 * The base folder a module's codebase starts from - its own file's over the project's - as named and as a path; none when
 * the config names none, or when the project builds into the codebase it is captured from (`buildsIntoCapturedCodebase`):
 * the code is regenerated there, on the files the base folder holds copies of, so it is ignored.
 */
export function baseFolderOf(plainFile: string): {
    named: string;
    path: string;
} | undefined;
// :Project:
// func-id: [resolve-seed-folder, list-seed-files]
/** A base folder named for a module and not there: what `parse` and `doctor` say of it. None when it is there, or none is named. */
export function missingBaseFolder(plainFile: string): string | undefined;
// :Project:
// func-id: [resolve-seed-folder, list-seed-files]
/**
 * The files of a base folder, by path in it, sorted: in a git work tree what git sees - tracked, and untracked that it
 * does not ignore - so no dependencies or build output; otherwise every file but those of the folders never copied.
 */
export function baseFiles(folder: string): string[];
// :Project:
// func-id: [resolve-seed-folder, list-seed-files]
/** `baseFiles`, its git runs not holding the thread up - for doctor, on a host's thread. */
export function baseFilesAsync(folder: string): Promise<string[]>;
}

// src/project/chat-records.ts
// SDK: all exported declarations
declare module "src/project/chat-records.ts" {
// :Project:
// func-id: [save-chat-runs, resume-chat-run, forget-chats]
/**
 * Which chats a turri session has open, so `turri --continue` opens them all again, in their order: `.turri/chats.json`
 * in the project, a run a turri process. A chat is pi's session file - its conversation - with the title turri shows
 * it by; one with nothing said in it has no file, and is not recorded.
 *
 * Nothing piles up: a chat closed is gone from it, its session file deleted; a run's chats are kept until five newer
 * runs have been recorded, then deleted with it. In debug mode nothing is deleted.
 */
export interface ChatRecord {
    id: string;
    title: string;
    /** pi's session file: the chat's conversation. */
    sessionFile: string;
    /** `sentinel` for the session's sentinel. */
    role?: "sentinel";
}
// :Project:
// func-id: [save-chat-runs, resume-chat-run, forget-chats]
export interface RunRecord {
    run: string;
    /** The turri process: a run whose process still runs is that turri's, and is never reopened by another. */
    pid: number;
    started: string;
    chats: ChatRecord[];
}
// :Project:
// func-id: [save-chat-runs, resume-chat-run, forget-chats]
/** How many runs' chats are kept: the most recent, the one `--continue` reopens, among them. */
export const RUNS_KEPT = 5;
// :Project:
// func-id: [save-chat-runs, resume-chat-run, forget-chats]
export function chatsFile(project: string): string;
// defaults: options={}
// :Project:
// func-id: [save-chat-runs, resume-chat-run, forget-chats]
/** A chat's saved conversation it no longer has - the sentinel's, before a pulse's fresh one - deleted, unless kept. */
export function forgetSessionFile(file: string, options?: {
    keep?: boolean;
}): void;
// :Project:
// func-id: [save-chat-runs, resume-chat-run, forget-chats]
/** The runs recorded here, the most recent first. */
export function recordedRuns(project: string): RunRecord[];
// :Project:
// func-id: [save-chat-runs, resume-chat-run, forget-chats]
/**
 * The run `--continue` reopens: the most recent whose turri has ended and that has a chat whose conversation is still
 * there. Its chats, in their order, those still there alone.
 */
export function lastRun(project: string): RunRecord | undefined;
// defaults: options={}
// :Project:
// func-id: [save-chat-runs, resume-chat-run, forget-chats]
/**
 * This run's record: its chats written as they are now, in their order, and the runs past the newest RUNS_KEPT dropped
 * with their conversations - unless `keep`, in debug mode.
 */
export function recordRun(project: string, run: RunRecord, options?: {
    keep?: boolean;
}): void;
// :Project:
// func-id: [save-chat-runs, resume-chat-run, forget-chats]
/** A run's record taken over by this one: its chats are this run's now, and it is gone. */
export function adoptRun(project: string, adopted: string): void;
// defaults: options={}
// :Project:
// func-id: [save-chat-runs, resume-chat-run, forget-chats]
/** A chat closed: out of its run's record, and its conversation deleted - unless `keep`, in debug mode. */
export function forgetChat(project: string, run: string, chat: ChatRecord | undefined, options?: {
    keep?: boolean;
}): void;
}

// src/project/config-diagnostics.ts
// SDK: all exported declarations
declare module "src/project/config-diagnostics.ts" {
// :Project:
// func-id: [diagnose-settings, guard-settings-edit, recover-chat-model, settings-banner]
/** Whether turri reads a top-level key of a config file: one of its settings, or an older spelling it still takes. */
export function readsConfigKey(key: string): boolean;
// :Project:
// func-id: [diagnose-settings, guard-settings-edit, recover-chat-model, settings-banner]
/**
 * The keys of the project's own config files - config.turri.yaml and each module's - that turri reads nothing of: a setting
 * turri no longer has (`test-advisor`), or one misspelt. Said as turri starts, so a setting the person thinks is on is
 * not silently ignored. config.yaml is left out: it may be another tool's, with keys of its own.
 */
export function unknownConfigKeys(root: string): Array<{
    file: string;
    keys: string[];
}>;
// :Project:
// func-id: [diagnose-settings, guard-settings-edit, recover-chat-model, settings-banner]
/**
 * What a line under the banner about a config file is, for a host that draws them without reading their text: `renamed`,
 * a key turri renamed in the file - information, nothing to do; `old-beside-new`, an old name left beside its new one,
 * doing nothing - take it out; `unknown`, keys turri does not read - take them out, or fix their spelling.
 */
export type ConfigLineKind = "broken" | "renamed" | "old-beside-new" | "unknown";
// :Project:
// func-id: [diagnose-settings, guard-settings-edit, recover-chat-model, settings-banner]
export interface ConfigLine {
    kind: ConfigLineKind;
    /** The file, from the project: `config.turri.yaml`, `config.turri.<module>.yaml`. */
    file: string;
    /** The line, as the terminal shows it. */
    text: string;
}
// :Project:
// func-id: [diagnose-settings, guard-settings-edit, recover-chat-model, settings-banner]
/**
 * The banner's lines for the project's config files: each key turri renamed in them this process, each old name left
 * beside its new one - doing nothing - and each file with keys turri does not read.
 */
export function configLines(root: string): ConfigLine[];
// :Project:
// func-id: [diagnose-settings, guard-settings-edit, recover-chat-model, settings-banner]
/** The model a person's chat runs on, as the project names it - see `chatHarnessModel`. */
export interface ChatModelNamed {
    /** provider/model-id[:thinking] - none when the project names none, and the chat is on pi's own choice. */
    modelId?: string;
    /** Why config.turri.yaml does not parse, while it does not: the chat runs only on a model the file still names for certain. */
    problem?: string;
}
// :Project:
// func-id: [diagnose-settings, guard-settings-edit, recover-chat-model, settings-banner]
/**
 * The harness-model a person's chat runs on: config.turri.yaml's, with the session's own over it. While the file does not
 * parse it is read as empty - every other setting at its default - but the chat never falls to pi's own choice of model,
 * the first provider with credentials, billed unseen: it runs on the model the file still names for certain, its
 * `harness-model:` line and its `models:` block read alone, else on none (`problem` alone).
 */
export function chatHarnessModel(root: string): ChatModelNamed;
// :Project:
// func-id: [diagnose-settings, guard-settings-edit, recover-chat-model, settings-banner]
/**
 * Why a config file does not parse - its line and what YAML says, a key set twice among them - or undefined when it
 * parses or is not there. turri reads a config that does not parse as empty, every setting at its default - but a
 * person's chat never on pi's own choice of model (`chatHarnessModel`) - and regenerates nothing with it: said, never
 * silently.
 */
export function configFileProblem(path: string): string | undefined;
// defaults: before=textIfThere(path)
// :Project:
// func-id: [diagnose-settings, guard-settings-edit, recover-chat-model, settings-banner]
/**
 * Why an agent may not write `text` to `path`, when it is a config.turri*.yaml and the text would not parse - an edit
 * that cut a comment line in two, a key indented under another - or undefined. A config that does not parse is read as
 * empty, so one that parses - `before`, the file as it is - is never written so: the agent is told what is wrong and
 * puts it right, the file as it was. One that does not parse already may be, while it is put right.
 */
export function configWriteRefusal(path: string, text: string, before?: string | undefined): string | undefined;
// :Project:
// func-id: [diagnose-settings, guard-settings-edit, recover-chat-model, settings-banner]
/**
 * A config.turri*.yaml about to be changed by a tool that writes it itself - pi's edit: what it is now, and the check
 * made once the tool has run, which puts the file back when the tool left it not parsing and says why
 * (`configWriteRefusal`), or is undefined.
 */
export function configEditGuard(path: string): () => string | undefined;
// :Project:
// func-id: [diagnose-settings, guard-settings-edit, recover-chat-model, settings-banner]
/** Why a config file's text - `file` by name - does not parse, as `configFileProblem` says it, or undefined when it does. */
export function configTextProblem(file: string, text: string): string | undefined;
// :Project:
// func-id: [diagnose-settings, guard-settings-edit, recover-chat-model, settings-banner]
/** The config files of a project folder that do not parse - config.turri.yaml and each module's own - each with why. */
export function configProblems(root: string): Array<{
    file: string;
    text: string;
}>;
// :Project:
// func-id: [diagnose-settings, guard-settings-edit, recover-chat-model, settings-banner]
/** Why a project's config does not parse, in a sentence for a refusal - undefined when every file of it parses. */
export function brokenConfig(root: string): string | undefined;
}

// src/project/config-edit.ts
// SDK: all exported declarations
declare module "src/project/config-edit.ts" {
import { type AgentRole } from "src/project/config-schema.ts";
// :Project:
// func-id: [settings-catalogue, parse-setting-input, inspect-setting, edit-settings-text, clean-settings-text, persist-settings, setting-overrides, setting-options]
/**
 * `/settings`' and the chat's settings tool's side of config.turri.yaml: every setting turri reads, what it takes - a yes or no, one of a few words, a
 * number, a model, a list - and when a change to it takes effect, so the person knows whether to wait for the next
 * pulse or not at all. A change is written into the file line by line, its comments and the commented-out examples
 * kept; `models:` and `agent-env:`, which nest, are written again whole, their own comments lost.
 */
/** When a change takes effect. Nothing turri reads needs a restart: what is fixed at its start is changed live. */
export type Effect = "now" | "next-message" | "next-pulse" | "next-plan" | "next-test-run" | "next-landing" | "next-regenerate" | "next-start";
// :Project:
// func-id: [settings-catalogue, parse-setting-input, inspect-setting, edit-settings-text, clean-settings-text, persist-settings, setting-overrides, setting-options]
export type SettingKind = "boolean" | "choice" | "number" | "model" | "list" | "path";
// :Project:
// func-id: [settings-catalogue, parse-setting-input, inspect-setting, edit-settings-text, clean-settings-text, persist-settings, setting-overrides, setting-options]
/** A role with an entry of its own under `models:` - each agent role, and `default`, which the others take. */
export type ModelRole = "default" | AgentRole;
// :Project:
// func-id: [settings-catalogue, parse-setting-input, inspect-setting, edit-settings-text, clean-settings-text, persist-settings, setting-overrides, setting-options]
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
// :Project:
// func-id: [settings-catalogue, parse-setting-input, inspect-setting, edit-settings-text, clean-settings-text, persist-settings, setting-overrides, setting-options]
/** A setting, by its key as config.turri.yaml writes it. */
export type SettingKey = keyof SettingValues;
// :Project:
// func-id: [settings-catalogue, parse-setting-input, inspect-setting, edit-settings-text, clean-settings-text, persist-settings, setting-overrides, setting-options]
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
// :Project:
// func-id: [settings-catalogue, parse-setting-input, inspect-setting, edit-settings-text, clean-settings-text, persist-settings, setting-overrides, setting-options]
/** What each effect is, said to the person. */
export const EFFECT_TEXT: Record<Effect, string>;
// defaults: rules=[]
// :Project:
// func-id: [settings-catalogue, parse-setting-input, inspect-setting, edit-settings-text, clean-settings-text, persist-settings, setting-overrides, setting-options]
/** Every setting, in the order the list shows them. */
export function settings(rules?: string[]): Setting[];
// :Project:
// func-id: [settings-catalogue, parse-setting-input, inspect-setting, edit-settings-text, clean-settings-text, persist-settings, setting-overrides, setting-options]
/** Every setting, as a host is given them: rules-off offering turri's own rules, as /settings offers them. */
export function configSettings(): Setting[];
// defaults: rules=[]
// :Project:
// func-id: [settings-catalogue, parse-setting-input, inspect-setting, edit-settings-text, clean-settings-text, persist-settings, setting-overrides, setting-options]
/** A setting by its key - `review`, `models.coding` - or nothing. */
export function settingOf(key: string, rules?: string[]): Setting | undefined;
// :Project:
// func-id: [settings-catalogue, parse-setting-input, inspect-setting, edit-settings-text, clean-settings-text, persist-settings, setting-overrides, setting-options]
/** A value read from what was typed: what to write, or that it is to be unset, or why it cannot be. */
export type Parsed = {
    value: unknown;
} | {
    unset: true;
} | {
    error: string;
};
// :Project:
// func-id: [settings-catalogue, parse-setting-input, inspect-setting, edit-settings-text, clean-settings-text, persist-settings, setting-overrides, setting-options]
/**
 * What was typed for a setting, read as the file takes it: `true`/`false`, one of its words, a number at least its least,
 * a model `provider/id` with an optional `:thinking`, a list by commas. `known`: whether a model can be reached here -
 * when it is given, one that cannot is refused.
 */
export function parseValue(setting: Setting, typed: string, known?: (model: string) => boolean): Parsed;
// :Project:
// func-id: [settings-catalogue, parse-setting-input, inspect-setting, edit-settings-text, clean-settings-text, persist-settings, setting-overrides, setting-options]
/** The file with a top-level key set to a value as it is - a block, such as `models:`, written whole - in its line, or under its commented-out example. */
export function withTopLevelValue(text: string, key: string, value: unknown): string;
// :Project:
// func-id: [settings-catalogue, parse-setting-input, inspect-setting, edit-settings-text, clean-settings-text, persist-settings, setting-overrides, setting-options]
/**
 * The file with a setting set to a value, or unset (`undefined`). A top-level one is changed in its line; one under
 * `models:` or `agent-env:` has that block written again whole.
 */
export function withSetting(text: string, key: string, value: unknown): string;
// :Project:
// func-id: [settings-catalogue, parse-setting-input, inspect-setting, edit-settings-text, clean-settings-text, persist-settings, setting-overrides, setting-options]
/**
 * A config file's text with only what turri reads: an old name of a renamed key under its new one - its line and comment
 * kept - or taken out where the new one is set too, and every key turri does not read taken out, with the comment written
 * for it. A text that does not parse is given back as it is.
 */
export function withKeysTurriReads(text: string): string;
// :Project:
// func-id: [settings-catalogue, parse-setting-input, inspect-setting, edit-settings-text, clean-settings-text, persist-settings, setting-overrides, setting-options]
/** A setting's value as the file has it - the raw value, before turri reads it - or undefined when it is not set. */
export function currentValue(text: string, key: string): unknown;
// :Project:
// func-id: [settings-catalogue, parse-setting-input, inspect-setting, edit-settings-text, clean-settings-text, persist-settings, setting-overrides, setting-options]
/** A value for showing: `true`, `anthropic/claude-opus-5-5:low`, `[.env, .env.local]`. */
export function shownValue(value: unknown): string;
// :Project:
// func-id: [settings-catalogue, parse-setting-input, inspect-setting, edit-settings-text, clean-settings-text, persist-settings, setting-overrides, setting-options]
/** What a setting takes, in words: `true or false`, `a model, provider/model-id[:thinking]`, `one of in-place, copy`. */
export function settingTakes(setting: Setting): string;
// defaults: options={}
// :Project:
// func-id: [settings-catalogue, parse-setting-input, inspect-setting, edit-settings-text, clean-settings-text, persist-settings, setting-overrides, setting-options]
/**
 * A setting's value in config.turri.yaml - `module`'s own config.turri.<module>.yaml, or `global` for the person's
 * ~/.turri/config.turri.yaml - as its kind takes it; undefined when it is unset there. A model is read as
 * provider/model-id[:thinking], its turn limit apart. A value its kind cannot take throws `config-invalid`, naming the
 * file and what it takes; a key there is no setting of, `not-found`.
 * A present compact-at must be numeric zero or an integer of at least 1000; other numbers need only be finite.
 */
export function readSetting<K extends SettingKey>(projectDir: string, key: K, options?: {
    module?: string;
    global?: boolean;
}): SettingValues[K] | undefined;
// :Project:
// func-id: [settings-catalogue, parse-setting-input, inspect-setting, edit-settings-text, clean-settings-text, persist-settings, setting-overrides, setting-options]
/** The project's config.turri.yaml - or the config.yaml it is read from until it has one - its text, empty when there is neither. */
export function readConfigText(dir: string): string;
// :Project:
// func-id: [settings-catalogue, parse-setting-input, inspect-setting, edit-settings-text, clean-settings-text, persist-settings, setting-overrides, setting-options]
/** The person's global ~/.turri/config.turri.yaml - its text, empty when there is none. */
export function readGlobalConfigText(): string;
// defaults: options={}
// :Project:
// func-id: [settings-catalogue, parse-setting-input, inspect-setting, edit-settings-text, clean-settings-text, persist-settings, setting-overrides, setting-options]
/**
 * What a change does beside setting the value: the files and settings that win over it, said to the person. `module`:
 * written into that module's own file - the project's file is the one it wins over, and nothing over it is said.
 * `options.global`: written into ~/.turri/config.turri.yaml - what this project's own files set over it is said too.
 * Experimental notices identify the same individual flag, including false, never just its parent block.
 */
export function overriddenBy(dir: string, text: string, setting: Setting, module?: string, options?: {
    global?: boolean;
}): string[];
// :Project:
// func-id: [settings-catalogue, parse-setting-input, inspect-setting, edit-settings-text, clean-settings-text, persist-settings, setting-overrides, setting-options]
/**
 * Write a setting into the project's config.turri.yaml - or, with `module`, that module's config.turri.<module>.yaml -
 * made when it is not there, from config.yaml and each module's file in the old naming when they are what the project
 * is read from - and give back the file as written.
 */
export function writeSetting(dir: string, key: string, value: unknown, module?: string): string;
// :Project:
// func-id: [settings-catalogue, parse-setting-input, inspect-setting, edit-settings-text, clean-settings-text, persist-settings, setting-overrides, setting-options]
/** Write a setting into the person's global ~/.turri/config.turri.yaml - its folder made when missing - and give back the file as written. */
export function writeGlobalSetting(key: string, value: unknown): string;
// :Project:
// func-id: [settings-catalogue, parse-setting-input, inspect-setting, edit-settings-text, clean-settings-text, persist-settings, setting-overrides, setting-options]
/** A module's own config.turri.<module>.yaml - or the config.<module>.yaml it is read from until the project has turri's files - its text, empty when there is none. */
export function readModuleConfigText(dir: string, module: string): string;
// :Project:
// func-id: [settings-catalogue, parse-setting-input, inspect-setting, edit-settings-text, clean-settings-text, persist-settings, setting-overrides, setting-options]
/** The files a path setting is offered: the testing scripts in the root and test_scripts/, the .plain files of the folder, or - the test folder - its folders. */
export function pathOptions(dir: string, key: string): string[];
// :Project:
// func-id: [settings-catalogue, parse-setting-input, inspect-setting, edit-settings-text, clean-settings-text, persist-settings, setting-overrides, setting-options]
/** The dotenv files of the project root, for agent-env.files. */
export function dotenvFiles(dir: string): string[];
}

// src/project/config-files.ts
// SDK: all exported declarations
declare module "src/project/config-files.ts" {
// :Project:
// func-id: [locate-settings, migrate-settings]
/** turri's settings for a project, in a file of its own: a `config.yaml` beside it may be another tool's. */
export const CONFIG_FILE = "config.turri.yaml";
// :Project:
// func-id: [locate-settings, migrate-settings]
/**
 * The folder of the person's global config, `~/.turri`: its config.turri.yaml holds what every project of theirs
 * starts from - the models, the time limit of a command, the caches - and a project's own config.turri.yaml overrides
 * any key of it. `TURRI_HOME` names another folder, as the tests do.
 */
export function globalConfigDir(): string;
// :Project:
// func-id: [locate-settings, migrate-settings]
/**
 * The person's own guidance for turri's chats, `~/.turri/AGENTS.md`: put in the system prompt of every chat - the
 * sentinel's too - each turn, first among the context files, as pi puts its own `~/.pi/agent/AGENTS.md`. The agents of a
 * pulse are never given it, nor any context file (pi.ts).
 */
export function globalAgentsFile(): string;
// :Project:
// func-id: [locate-settings, migrate-settings]
/** The person's global config file, `~/.turri/config.turri.yaml`: read under every project's, written by `turri login --global`. */
export function globalConfigFile(): string;
// :Project:
// func-id: [locate-settings, migrate-settings]
/** The global config file as a person reads it: under their home folder, `~/.turri/config.turri.yaml`. */
export function shownGlobalConfigFile(): string;
// :Project:
// func-id: [locate-settings, migrate-settings]
/**
 * Where turri's settings were before they had a file of their own. A project with no `config.turri*.yaml` yet is read
 * from it - and a `config.<name>.yaml` beside it as the module `<name>`'s - and turri never writes it: the first setting
 * turri writes copies them to the new names (`adoptLegacyConfig`), and from then on the old files are not read.
 */
export const LEGACY_CONFIG_FILE = "config.yaml";
// :Project:
// func-id: [locate-settings, migrate-settings]
/** A module's config file's name: `config.turri.backend.yaml` for `backend.plain`. */
export function moduleConfigFile(module: string): string;
// :Project:
// func-id: [locate-settings, migrate-settings]
/**
 * The names in a folder - read again only once the folder itself has changed: a name added, removed or renamed in it
 * moves its modification time. Asked many times a look, for every module of every chain. A folder changed less than a
 * second before it was read is read again each time: a name added within the same tick of the file system's clock
 * would not move it (readConfigFile).
 */
export function namesIn(root: string): string[];
// :Project:
// func-id: [locate-settings, migrate-settings]
/** Whether a folder's settings are still in the old files: a config.yaml or a config.<module>.yaml, and no config.turri*.yaml. */
export function usesLegacyConfig(root: string): boolean;
// :Project:
// func-id: [locate-settings, migrate-settings]
/** The file the project's settings are read from, by name: config.turri.yaml, or config.yaml while the folder has only the old files. */
export function projectConfigFile(root: string): string;
// :Project:
// func-id: [locate-settings, migrate-settings]
/** The file a module's own settings are read from, by name - the old name while the folder has only the old files. */
export function moduleConfigFileIn(root: string, module: string): string;
// :Project:
// func-id: [locate-settings, migrate-settings]
/** Whether a folder holds a project's settings: a config.turri.yaml, a module's file, or the old files. */
export function hasProjectConfig(root: string): boolean;
// :Project:
// func-id: [locate-settings, migrate-settings]
/**
 * The config files turri reads in a project folder now, as absolute paths, sorted: config.turri.yaml and each module's
 * config.turri.<module>.yaml - or, while the folder has only the old files, config.yaml and each config.<module>.yaml.
 */
export function configFilesOf(root: string): string[];
// :Project:
// func-id: [locate-settings, migrate-settings]
/** The modules a project folder has config files for, by name. */
export function moduleConfigsOf(root: string): string[];
// :Project:
// func-id: [locate-settings, migrate-settings]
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
export const RENAMED_KEYS: Readonly<Record<string, string>>;
// :Project:
// func-id: [locate-settings, migrate-settings]
/** A key renamed in a config file. */
export interface RenamedKey {
    file: string;
    from: string;
    to: string;
}
// defaults: options={}
// :Project:
// func-id: [locate-settings, migrate-settings]
/**
 * Rename the old keys of `RENAMED_KEYS` in the project's config.turri*.yaml files - once a process, or again with `again`
 * (a file just copied from its old name). A top-level key alone, its line kept but for the key's name; a file that also
 * sets the new key, one that does not parse, or one that cannot be written is left as it is. Returns every key renamed
 * in the project this process.
 */
export function renameOldKeys(root: string, options?: {
    again?: boolean;
}): RenamedKey[];
// defaults: options={}
// :Project:
// func-id: [locate-settings, migrate-settings]
export function adoptLegacyConfig(root: string, options?: {
    projectFile?: boolean;
}): string[];
// :Project:
// func-id: [locate-settings, migrate-settings]
/** How long before it was read a config file must have last changed for its stamp to be trusted. */
export const RACY_MS = 1000;
}

// src/project/config-mapping.ts
// SDK: all exported declarations
declare module "src/project/config-mapping.ts" {
type ConfigDocument = {
    kind: "mapping";
    values: Record<string, unknown>;
} | {
    kind: "empty" | "non-mapping";
} | {
    kind: "invalid";
    error: unknown;
};
// :Project:
// func-id: [read-settings-file, diagnose-settings]
/** Keep YAML errors available to diagnostics; settings readers use only mappings. */
export function parseConfigDocument(text: string): ConfigDocument;
// :Project:
// func-id: [read-settings-file, diagnose-settings]
/** Retain the exact text alongside its keys for comment-preserving edits. */
export function readConfigMapping(path: string): {
    text: string;
    values: Record<string, unknown>;
} | undefined;
// :Project:
// func-id: [read-settings-file, diagnose-settings]
export {};
}

// src/project/config-models.ts
// SDK: all exported declarations
declare module "src/project/config-models.ts" {
import { type AgentRole, type ThinkingLevel, type ModelChoice, type ProjectConfig } from "src/project/config-schema.ts";
// :Project:
// func-id: [model-choices, resolve-models, read-settings-file, layer-settings]
/**
 * How hard each role thinks when nothing names a level - not the config's `models:`, nor a `:level` on the model it is
 * given. The agents that do the work - write the code and the tests, launch - think little: they work from a
 * memento that leaves little to guess, and every turn of theirs is many. The ones that judge - review, weigh, plan, find a
 * cause - think more: a wrong call there costs pulses. The conversation keeps its own level, pi's.
 */
export const ROLE_THINKING: Partial<Record<AgentRole, ThinkingLevel>>;
// :Project:
// func-id: [model-choices, resolve-models, read-settings-file, layer-settings]
/**
 * A model choice as the one string every agent is given, in pi's own form: "provider/id", with
 * ":level" when it names how hard to think - ":level" alone for the default model thinking so.
 */
export function formatModelChoice(choice: ModelChoice | undefined): string | undefined;
// :Project:
// func-id: [model-choices, resolve-models, read-settings-file, layer-settings]
/** A model choice back into its model and thinking level - "provider/id:high", "provider/id", ":high". */
export function parseModelChoice(modelId: string | undefined): ModelChoice;
// :Project:
// func-id: [model-choices, resolve-models, read-settings-file, layer-settings]
/**
 * A model choice's model alone, its thinking left behind: what a judging role falls back on when it runs on the coding
 * model - the model, not how hard the coding agent was told to think. Its role's level (ROLE_THINKING) applies instead.
 */
export function modelOnly(modelId: string | undefined): ModelChoice;
// :Project:
// func-id: [model-choices, resolve-models, read-settings-file, layer-settings]
/** A choice with what it leaves out taken from the one it inherits from - or that one, when it is not given at all. */
export function inheritModel(own: ModelChoice | undefined, from: ModelChoice | undefined): ModelChoice | undefined;
// :Project:
// func-id: [model-choices, resolve-models, read-settings-file, layer-settings]
/**
 * The three models as they hold: judge-model inherits from the coding model, the coding model from the harness model -
 * `models:` over them: `chat` over harness-model, `coding` over coding-model, and `default` between the harness model
 * and the rest.
 */
export function projectModels(config: Pick<ProjectConfig, "harnessModel" | "codingModel" | "judgeModel" | "models">): {
    harness?: ModelChoice;
    coding?: ModelChoice;
    judge?: ModelChoice;
};
// :Project:
// func-id: [model-choices, resolve-models, read-settings-file, layer-settings]
/** What this model setting itself says, by its /settings key. Nothing inherited, and no role's turn limit. */
export function configuredModel(config: ProjectConfig, key: string): ModelChoice | undefined;
// :Project:
// func-id: [model-choices, resolve-models, read-settings-file, layer-settings]
/**
 * What the config itself says a role runs on - its own entry, the key that names it (judge-model, for the test
 * review), then `default` (the chat's side: the chat's model instead) - or nothing when it says nothing
 * of it, and the role runs on what it is given: the job's model, which the command line and the conversation choose.
 * The coding role always runs on what it is given: its config is already in it (projectModels).
 */
export function roleModel(config: Pick<ProjectConfig, "harnessModel" | "judgeModel" | "models">, role: AgentRole): ModelChoice | undefined;
// :Project:
// func-id: [model-choices, resolve-models, read-settings-file, layer-settings]
/** How long each turn of a role's agents may take, in milliseconds: its own, `default`'s, `turn-limit:`'s - or undefined, the harness's default. */
export function roleTurnLimitMs(config: Pick<ProjectConfig, "models" | "turnLimit">, role: AgentRole | undefined): number | undefined;
// :Project:
// func-id: [model-choices, resolve-models, read-settings-file, layer-settings]
/** A model as the config gives it: a string, or `model:` and `thinking:`. */
export function modelChoice(value: unknown): ModelChoice | undefined;
// :Project:
// func-id: [model-choices, resolve-models, read-settings-file, layer-settings]
/** A turn limit in seconds: a whole number, 0 for none. */
export function turnLimitSetting(value: unknown): number | undefined;
// :Project:
// func-id: [model-choices, resolve-models, read-settings-file, layer-settings]
/** `models:` - each role's entry, by its name; `default` for every role not named. */
export function modelsSetting(value: unknown): ProjectConfig["models"];
// defaults: options={}
// :Project:
// func-id: [model-choices, resolve-models, read-settings-file, layer-settings]
/** A module's `models:` over the project's, role by role - each entry taking what it leaves out from the project's; the chat's the project's alone. */
export function joinModels(project: ProjectConfig["models"], own: ProjectConfig["models"], options?: {
    chat?: boolean;
}): ProjectConfig["models"];
}

// src/project/config-module.ts
// SDK: all exported declarations
declare module "src/project/config-module.ts" {
// :Project:
// func-id: select-settings-module
/** Inside a pulse - or work pinned like one - the module whose config file it runs with; none outside. */
export function pinnedConfigModule(): string | undefined;
// :Project:
// func-id: select-settings-module
/** Run `work` with `module`'s config file over the project's, whatever the files say meanwhile: a pulse keeps the one it started with. */
export function withConfigModule<T>(module: string | undefined, work: () => T): T;
// :Project:
// func-id: select-settings-module
/** Whether a module's config file is pinned here - by the pulse it runs in, or the work that plans it. */
export function configModulePinned(): boolean;
// :Project:
// func-id: select-settings-module
/**
 * The module whose config file builds a module - its `config.turri.<module>.yaml` laid over `config.turri.yaml` - or
 * none, `config.turri.yaml` alone. The one pinned, inside a pulse; else the module's own file; else the one file among
 * its base modules, all the way down - a module is built on their code, in one codebase, with their testing
 * scripts. Two among them is an error: which one builds it cannot be told. Only `base` counts, not `imports`.
 */
export function configModuleFor(plainFile: string): string | undefined;
// :Project:
// func-id: select-settings-module
/** Why a module's config cannot be told: two or more of its base modules have a config file of their own. */
export function moduleConfigClash(module: string, below: string[], root: string): string;
// :Project:
// func-id: select-settings-module
/**
 * Every base module of a module, all the way down, by name - read from each file's frontmatter alone, found as the
 * parser finds them (the module's folder, its template/ folder, PLAIN_TEMPLATE_DIRS). One that is not there, or does
 * not read, ends its branch: the parse says what is wrong with it.
 */
export function baseModulesOf(plainFile: string): string[];
// :Project:
// func-id: select-settings-module
/** The module whose config file is pinned here, when the project folder has that file. */
export function configModuleOf(root: string): string | undefined;
}

// src/project/config-read.ts
// SDK: all exported declarations
declare module "src/project/config-read.ts" {
import { type ProjectConfig } from "src/project/config-schema.ts";
// :Project:
// func-id: read-settings-file
/**
 * One config file, read, or nothing of it when it is not there or does not parse. Parsed again only once the file has
 * changed - its size or its modification time - and each caller given its own copy. A file modified less than a second
 * before it was read is read again each time, as git treats a racily clean file: written again within the same tick of
 * the file system's clock - milliseconds on Linux - and to the same size, its stamp would not change.
 */
export function readConfigFile(path: string): ProjectConfig;
}

// src/project/config-schema.ts
// SDK: all exported declarations
declare module "src/project/config-schema.ts" {
// :Project:
// func-id: [model-choices, read-settings-file]
export const THINKING_LEVELS: readonly ["off", "minimal", "low", "medium", "high", "xhigh", "max"];
// :Project:
// func-id: [model-choices, read-settings-file]
export type ThinkingLevel = (typeof THINKING_LEVELS)[number];
// :Project:
// func-id: [model-choices, read-settings-file]
/** A model, and how hard it thinks - either may be left to the one it inherits from. */
export interface ModelChoice {
    /** "provider/model-id". */
    model?: string;
    thinking?: ThinkingLevel;
}
// :Project:
// func-id: [model-choices, read-settings-file]
/**
 * The agents turri starts, by what they do - each can be given its own model, thinking and turn limit (`models:`).
 * The conformance agent writes the conformance tests and fixes the code they find wrong; the unit-test and conformance
 * arbiters are both `arbiter`. No agent judges a conformance run any more: a `models: judge` entry, as an `explorer`
 * one, is an earlier turri's and is ignored - as are the capture tiers (`capture`, `capture-analysis`,
 * `capture-exploration`): capture's sub-agents are coding agents.
 */
export const AGENT_ROLES: readonly ["chat", "sentinel", "planner", "diagnosis", "launch", "coding", "conformance", "reviewer", "test-reviewer", "arbiter", "debugger"];
// :Project:
// func-id: [model-choices, read-settings-file]
export type AgentRole = (typeof AGENT_ROLES)[number];
// :Project:
// func-id: [model-choices, read-settings-file]
/** `sentinel:` - on, off, or `ask`: on once the person says so, asked before it first opens in a session. */
export type SentinelSetting = boolean | "ask";
// :Project:
// func-id: [model-choices, read-settings-file]
/** How work is cut into pulses: `auto` (planner groups up to max-specs-per-pulse) or `module` (one whole pulse per module). */
export type PulseMode = "auto" | "module";
// :Project:
// func-id: [model-choices, read-settings-file]
/** A role's model and thinking, and how long each of its turns may take, in seconds - each may be left out. */
export interface RoleChoice extends ModelChoice {
    turnLimit?: number;
}
// :Project:
// func-id: [model-choices, read-settings-file]
export interface ProjectConfig {
    /** The .plain file the module command builds when it is given none. */
    module?: string;
    /** The model `turri` starts with: the one the person talks to. */
    harnessModel?: ModelChoice;
    /** The model the regeneration agents run on - every regeneration, conformance, repair and memento change. Unset: the harness model. */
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
    /** Experimental features, off unless explicitly enabled. */
    experimental?: { minimal?: boolean; agentTesting?: boolean; mementoSearch?: boolean };
    /**
     * Whether the coding agent and the reviewer have can_it_fail: a bug put in the code for one run of the unit tests,
     * to see that a test catches it - on a copy, or in place and put back after. Unset: true.
     */
    mutationTesting?: boolean;
    /**
     * Whether turri stops a running job the memento has moved on from - a memento change, or a file it links edited - and
     * regenerates the memento as it now is instead. false: the job runs to its end and lands what it was regenerating, and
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
     * A folder, from the project's folder, that a codebase with no base module starts from - a copy of it, once,
     * before its first pulse: code to build on, files to use (src/regenerate/base-folder.ts). Unset: it starts empty.
     */
    baseFolder?: string;
    /**
     * A folder, from the project's folder, that every base chain of the project is built in - one codebase, whichever
     * module is asked for, its code built on what is there already: an application to work on, the project's folder inside
     * it (`build-into: ..`). The records, notes and history are turri's, kept in `.turri/build-into/` (src/regenerate/place.ts).
     * The project's alone. Unset: each module is built in `plain_modules/<module>/code`, on a copy of its base module's code.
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
     * The ***plain authoring rules (genome/rules/<name>.md) left out of the conversation's prompt and every memento-writing
     * agent's, by name: a rule a project's own skills or AGENTS.md replace. The project's alone.
     */
    rulesOff?: string[];
    /**
     * Project-wide extra between-turn threshold in tokens (integer at least 1000).
     * Zero (default) leaves compaction to pi's native policy alone.
     */
    compactAt?: number;
    // The most functional specs the planner puts in one pulse. Unset: 3. A module's own file wins.
    /** How work is cut into pulses: `auto` (default) or `module` (one whole pulse per module, skipping the planner). */
    pulseMode?: PulseMode;
    // SDK member intentionally undocumented.
    maxSpecsPerPulse?: number;
    /** The most lines of memento - its functional specs and the definitions they bring - in one pulse; past it, split. Unset: 120. */
    maxLinesPerPulse?: number;
    /**
     * What passes through to the agents' commands beside the scrubbed environment: every variable of the dotenv `files`
     * (paths from the project root), and the `vars` named, from the environment turri was started in. A module's own are
     * added to the project's.
     */
    agentEnv?: {
        files: string[];
        vars: string[];
    };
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
    /** Seconds each turn of an agent a pulse starts has, for every role without its own. Unset: 120. 0: none. */
    turnLimit?: number;
    /**
     * Seconds a command may run before it is stopped - an agent's own, and each run of a testing script, which counts as
     * failed when stopped. `TURRI_COMMAND_TIMEOUT` in turri's environment wins over it. Unset: 120.
     */
    commandTimeout?: number;
}
// :Project:
// func-id: [model-choices, read-settings-file]
/** The config keys, as written in the file. */
export const CONFIG_KEYS: {
    readonly module: "module";
    readonly harnessModel: "harness-model";
    readonly codingModel: "coding-model";
    readonly judgeModel: "judge-model";
    readonly review: "review";
    readonly experimental: "experimental";
    readonly mutationTesting: "mutation-testing";
    readonly allowToStopJobs: "allow-to-stop-jobs";
    readonly launchAfterPulse: "launch-after-pulse";
    readonly sentinel: "sentinel";
    readonly testDir: "test-dir";
    readonly conformanceTests: "conformance-tests";
    readonly captureConformance: "capture-conformance";
    readonly baseFolder: "base-folder";
    readonly buildInto: "build-into";
    readonly captureFrom: "capture-from";
    readonly unittestsScript: "unittests-script";
    readonly conformanceTestsScript: "conformance-tests-script";
    readonly prepareEnvironmentScript: "prepare-environment-script";
    readonly testingScriptsRunOn: "testing-scripts-run-on";
    readonly parallelJobs: "parallel-jobs";
    readonly rulesOff: "rules-off";
    readonly compactAt: "compact-at";
    readonly pulseMode: "pulse-mode";
    readonly maxSpecsPerPulse: "max-specs-per-pulse";
    readonly maxLinesPerPulse: "max-lines-per-pulse";
    readonly agentEnv: "agent-env";
    readonly toolchains: "toolchains";
    readonly ledgerKeep: "ledger-keep";
    readonly debug: "debug";
    readonly cacheKeep: "cache-keep";
    readonly models: "models";
    readonly turnLimit: "turn-limit";
    readonly commandTimeout: "command-timeout";
};
// :Project:
// func-id: [model-choices, read-settings-file]
export function text(value: unknown): string | undefined;
}

// src/project/config-template.ts
// SDK: all exported declarations
declare module "src/project/config-template.ts" {
// :Project:
// func-id: [render-starter-settings, write-starter-settings]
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
// :Project:
// func-id: [render-starter-settings, write-starter-settings]
/** The two models given in place of a vendor's - the strong one, the judging examples', the harness model unless named. */
export type ModelPair = Omit<ModelSet, "strong"> & {
    strong?: string;
};
// :Project:
// func-id: [render-starter-settings, write-starter-settings]
/** The default mix of models used in unconfigured templates. */
export const DEFAULT_MODEL_SET: ModelSet;
// :Project:
// func-id: [render-starter-settings, write-starter-settings]
/** How hard the model you talk to thinks, as written: the conversation, the planner and the rest of its side. */
export const HARNESS_THINKING = "medium";
// :Project:
// func-id: [render-starter-settings, write-starter-settings]
/**
 * What turri does with each setting the config leaves out, written into the quick start config so it says so. They
 * must stay what the code falls back to - tests/models/init-config.test.ts holds them to the constants they mirror.
 */
export const DEFAULTS: {
    readonly review: false;
    readonly mutationTesting: true;
    readonly allowToStopJobs: true;
    readonly launchAfterPulse: true;
    readonly sentinel: "ask";
    readonly testingScriptsRunOn: "in-place";
    readonly turnLimit: 120;
    readonly commandTimeout: 120;
    readonly compactAt: 0;
    readonly maxSpecsPerPulse: 3;
    readonly maxLinesPerPulse: 120;
    readonly ledgerKeep: 100;
    readonly debug: false;
    readonly cacheKeep: 4096;
};
// defaults: cores=availableParallelism()
// :Project:
// func-id: [render-starter-settings, write-starter-settings]
/** How many pulses run at once without a setting: half this machine's cores, one to four. */
export function defaultParallelJobs(cores?: number): number;
// :Project:
// func-id: [render-starter-settings, write-starter-settings]
/**
 * A config.turri.yaml with its two models set to these lines, and nothing else changed: each key's line - and the lines
 * indented under it, when it is written as a block - replaced where it is, or put at the top when it is not there.
 */
export function withModels(text: string, lines: [string, string]): string;
// :Project:
// func-id: [render-starter-settings, write-starter-settings]
/** Render a full quick-start `config.turri.yaml` for a resolved `ModelSet`. */
export function formatQuickStartConfig(models: ModelSet): string;
// :Project:
// func-id: [render-starter-settings, write-starter-settings]
/** The two models the person's global config names, `~/.turri/config.turri.yaml` - none unless it names both. */
export function globalModels(): ModelPair | undefined;
// :Project:
// func-id: [render-starter-settings, write-starter-settings]
/** Write the project or global config once the models are chosen. Login reports what was written and carried over. */
export function writeQuickStartConfig(dir: string, models: ModelSet, options: {
    global?: boolean;
    force?: boolean;
    buildInto?: string;
    captureFrom?: string;
    modelsFromGlobal?: boolean;
}): {
    global: boolean;
    folder: string;
    path: string;
    existing: boolean;
    shared: {
        carried: Array<[string, unknown]>;
        left: string[];
    };
    captureFrom: string | undefined;
    buildInto: string | undefined;
    fromGlobal: boolean;
};
}

// src/project/config.ts
// SDK: all exported declarations
declare module "src/project/config.ts" {
import { type ProjectConfig } from "src/project/config-schema.ts";
// defaults: role="harness"
// :Project:
// func-id: [session-settings, layer-settings, runtime-settings]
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
export function skillModel(root: string, role?: "harness" | "coding"): string | undefined;
// :Project:
// func-id: [session-settings, layer-settings, runtime-settings]
/**
 * The project's config - with a module's own file over it, when one is named - or nothing of it when there is no file or it does
 * not parse.
 */
export function readProjectConfig(root: string, module?: string): ProjectConfig;
// :Project:
// func-id: [session-settings, layer-settings, runtime-settings]
/** Seconds a command may run when no setting says. */
export const DEFAULT_COMMAND_TIMEOUT_S = 120;
// :Project:
// func-id: [session-settings, layer-settings, runtime-settings]
/**
 * How long a command may run in a project before it is stopped, in milliseconds: `TURRI_COMMAND_TIMEOUT` in turri's
 * environment, else `command-timeout` - the module's own file, the project's, the person's global config - else 120
 * seconds. With no project, the environment's or the global config's.
 */
export function commandTimeoutMs(root?: string): number;
// :Project:
// func-id: [session-settings, layer-settings, runtime-settings]
/**
 * A session's own values for config keys - a front end's `--harness-model`, `--coding-model`, `--judge-model`,
 * `--review`, `--mutation-testing` - read in its project as if config.turri.yaml had them: each takes its key's value and
 * keeps its place in the order, so a `models:` entry still wins over `harness-model`, `coding-model` or `judge-model`.
 * No config file is edited. Set by the session as it opens and cleared as it closes; a key the person sets with
 * /settings drops the session's value for it.
 */
export type ConfigOverrides = Partial<Pick<ProjectConfig, "harnessModel" | "codingModel" | "judgeModel" | "review" | "mutationTesting" | "debug" | "captureConformance" | "pulseMode" | "experimental">>;
// :Project:
// func-id: [session-settings, layer-settings, runtime-settings]
/** Megabytes of package caches a project keeps when `cache-keep:` does not say. */
export const DEFAULT_CACHE_KEEP_MB = 4096;
// :Project:
// func-id: [session-settings, layer-settings, runtime-settings]
/**
 * Whether turri keeps what it writes for a person debugging it, in this project: TURRI_DEBUG - `--debug` sets it, and
 * `0` or `false` turns it off - else the project's `debug:`. Off by default.
 */
export function debugMode(project: string): boolean;
// :Project:
// func-id: [session-settings, layer-settings, runtime-settings]
/** The session's overrides in `project` - undefined to clear them. */
export function setConfigOverrides(project: string, overrides: ConfigOverrides | undefined): void;
// :Project:
// func-id: [session-settings, layer-settings, runtime-settings]
/** The overrides that hold in `folder`: its project's session's, when one is open there or above it. */
export function configOverrides(folder: string): ConfigOverrides;
// :Project:
// func-id: [session-settings, layer-settings, runtime-settings]
/** The session's value for one key dropped, in the project holding `folder` - the person set the key itself. */
export function dropConfigOverride(folder: string, key: keyof ConfigOverrides, experiment?: keyof NonNullable<ProjectConfig["experimental"]>): void;
// :Project:
// func-id: [layer-settings, require-testing-scripts, plan-scenarios, diagnose-testing-gaps]
export function agentTestingFor(plainFile: string): boolean;
// :Project:
// func-id: [session-settings, layer-settings, runtime-settings]
/** `--review <value>`, `--mutation-testing <value>`: the config's own, true or false. Undefined for anything else. */
export function booleanOption(value: string): boolean | undefined;
// :Project:
// func-id: [session-settings, layer-settings, runtime-settings]
/** The config with the session's overrides in place of the keys they name. */
export function withSessionOverrides(root: string, config: ProjectConfig): ProjectConfig;
// :Project:
// func-id: [session-settings, layer-settings, runtime-settings]
export function withoutUndefined(config: ProjectConfig): ProjectConfig;
// :Project:
// func-id: [session-settings, layer-settings, runtime-settings]
/** Where the test plain files are when `test-dir:` does not say. */
export const DEFAULT_TEST_DIR = "tests";
// :Project:
// func-id: [session-settings, layer-settings, runtime-settings]
/** The folder of a module's project's test plain files: `test-dir:` - its own file's over the project's - from the project's folder. */
export function testDirOf(plainFile: string): string;
// :Project:
// func-id: [session-settings, layer-settings, runtime-settings]
/** The config a memento is built with: its project's, with its module's own file over it - or a base module's (`configModuleFor`). */
export function configForPlainFile(plainFile: string): ProjectConfig;
}

// src/project/conformance-switch.ts
// SDK: all exported declarations
declare module "src/project/conformance-switch.ts" {
// :Project:
// func-id: switch-conformance
/**
 * Whether a project's functional specs are conformance tested: `conformance-tests:` in its config, a module's own file's
 * over the project's, false when unset. Conformance testing is a validation step that makes each change take about twice as long,
 * so it is off until the person turns it on - with /conform, or the setting - and they keep it off to iterate fast. Off,
 * nothing of conformance testing runs - no conformance pulse, no conformance testing script, the
 * chat's conform refused; the test plain files there are kept, and not tested. The chat never turns them on: it says why
 * it wants them, and the person decides.
 */
/** Why the chat's conform, or a skill that writes the conformance testing script, is refused while they are off. */
export const CONFORMANCE_OFF_REFUSAL: string;
// :Project:
// func-id: switch-conformance
/** Whether a module's functional specs are conformance tested: its own file's `conformance-tests:` over the project's. */
export function conformanceTestsOn(plainFile: string): boolean;
// :Project:
// func-id: switch-conformance
/** Whether the project conformance tests anything: its own config, or a module's own file - for the chat's tools, which are the project's. */
export function conformanceTestsOnIn(project: string): boolean;
// :Project:
// func-id: switch-conformance
/**
 * Turn conformance testing on: `conformance-tests: true` written where the module's value comes from - its config
 * file, its own or one of a module it requires, when that names the key, else config.turri.yaml - and in effect at once.
 * Says which file.
 */
export function turnOnConformanceTests(project: string, plainFile?: string): string;
// :Project:
// func-id: switch-conformance
/**
 * What the chat is told of conformance testing, every turn: what it is, whether it is on here, and - off - how it is
 * turned on, and that it may offer it.
 */
export function conformanceBlock(on: boolean, agentTesting?: boolean): string; // agentTesting defaults to false
}

// src/project/errors.ts
// SDK: all exported declarations
declare module "src/project/errors.ts" {
import type { TestingStep } from "src/project/testing-steps.ts";
// :Project:
// func-id: recognize-project-errors
/**
 * What turri throws when a call cannot be made as asked - a broken precondition, never an expected outcome (those are
 * returned). A front end tells them apart by `code`, and recognises one with `isTurriError` rather than `instanceof`:
 * a front end and a package it depends on can each have their own copy of turri installed.
 */
export type TurriErrorCode = 
/** A config.turri.yaml that does not parse: nothing is started on it. */
"config-invalid"
/** Asked of turri but refused: a module that cannot be built as it is, conformance tests turned off, two options that exclude each other. */
 | "refused"
/** No room for another chat. */
 | "chat-limit"
/** A chat asked of a session with no front end, which has none. */
 | "no-chat"
/** A handle to a chat that has been closed. */
 | "chat-closed"
/** A chat, a job, a notice, a module or a functional spec named that is not there. */
 | "not-found"
/**
 * Conformance tests asked for while a step of adding them is still to take - the test reqs, the conformance testing
 * script, the scenarios: the steps, in `testingSteps`, for the chat to take, as /conform has it take them.
 */
 | "testing-steps"
/** A front end's session made without turri's extension built into it. */
 | "extension-not-built"
/** A second session opened in a process that has one open. */
 | "session-open"
/** Stopped through its signal before it was done. */
 | "aborted";
// :Project:
// func-id: recognize-project-errors
export class TurriError extends Error {
    readonly code: TurriErrorCode;
    /** For `testing-steps`: the module, and the steps of adding tests it still has to take, in their order. */
    readonly testingSteps?: MissingTestingSteps;
    constructor(code: TurriErrorCode, message: string, options?: {
        cause?: unknown;
        testingSteps?: MissingTestingSteps;
    });
}
// :Project:
// func-id: recognize-project-errors
/** The steps of adding tests a module still has to take before its conformance tests can be written. */
export interface MissingTestingSteps {
    module: string;
    /** In the order they are taken: the test reqs, the conformance testing script, the scenarios - those still to take. */
    steps: TestingStep[];
}
// :Project:
// func-id: recognize-project-errors
/** Whether `error` is a TurriError - from this copy of turri or another - and, given `code`, one with that code. */
export function isTurriError(error: unknown, code?: TurriErrorCode): error is TurriError;
}

// src/project/index.ts
// SDK: all exported declarations
declare module "src/project/index.ts" {
// :Project:
// func-id: [resolve-seed-folder, list-seed-files]
export { baseFiles, baseFilesAsync, baseFolderOf, MissingBaseFolderError } from "src/project/base-folder-config.ts";
// :Project:
// func-id: [save-chat-runs, resume-chat-run, forget-chats]
export { adoptRun, forgetChat, forgetSessionFile, lastRun, recordRun, type ChatRecord, type RunRecord } from "src/project/chat-records.ts";
// :Project:
// func-id: [settings-catalogue, parse-setting-input, inspect-setting, edit-settings-text, clean-settings-text, persist-settings, setting-overrides, setting-options]
export { configSettings, currentValue, dotenvFiles, EFFECT_TEXT, overriddenBy, parseValue, pathOptions, readConfigText, readGlobalConfigText, readModuleConfigText, readSetting, settingOf, settings, settingTakes, shownValue, withKeysTurriReads, withSetting, writeGlobalSetting, writeSetting, type Effect, type ModelRole, type Setting, type SettingKey, type SettingKind, type SettingValues, } from "src/project/config-edit.ts";
// :Project:
// func-id: [render-starter-settings, write-starter-settings]
export { defaultParallelJobs, DEFAULT_MODEL_SET, formatQuickStartConfig, globalModels, HARNESS_THINKING, writeQuickStartConfig, type ModelPair, type ModelSet, } from "src/project/config-template.ts";
// :Project:
// func-id: [model-choices, read-settings-file]
export { AGENT_ROLES, CONFIG_KEYS, THINKING_LEVELS, type AgentRole, type ModelChoice, type ProjectConfig, type PulseMode, type RoleChoice, type SentinelSetting, type ThinkingLevel, } from "src/project/config-schema.ts";
// :Project:
// func-id: select-settings-module
export { baseModulesOf, configModuleFor, configModuleOf, pinnedConfigModule, withConfigModule } from "src/project/config-module.ts";
// :Project:
// func-id: [diagnose-settings, guard-settings-edit, recover-chat-model, settings-banner]
export { brokenConfig, chatHarnessModel, configEditGuard, configFileProblem, configLines, configProblems, configWriteRefusal, type ChatModelNamed, type ConfigLine, type ConfigLineKind, } from "src/project/config-diagnostics.ts";
// :Project:
// func-id: [session-settings, layer-settings, runtime-settings]
export { commandTimeoutMs, configForPlainFile, agentTestingFor, configOverrides, debugMode, DEFAULT_CACHE_KEEP_MB, DEFAULT_COMMAND_TIMEOUT_S, DEFAULT_TEST_DIR, dropConfigOverride, readProjectConfig, setConfigOverrides, skillModel, testDirOf, type ConfigOverrides, } from "src/project/config.ts";
// :Project:
// func-id: [locate-settings, migrate-settings]
export { CONFIG_FILE, configFilesOf, globalAgentsFile, globalConfigDir, globalConfigFile, hasProjectConfig, LEGACY_CONFIG_FILE, moduleConfigFile, moduleConfigFileIn, moduleConfigsOf, projectConfigFile, shownGlobalConfigFile, usesLegacyConfig, } from "src/project/config-files.ts";
// :Project:
// func-id: [model-choices, resolve-models, read-settings-file, layer-settings]
export { configuredModel, inheritModel, modelOnly, formatModelChoice, projectModels, ROLE_THINKING, roleModel, roleTurnLimitMs, parseModelChoice, } from "src/project/config-models.ts";
// :Project:
// func-id: read-settings-file
export { readConfigFile } from "src/project/config-read.ts";
// :Project:
// func-id: switch-conformance
export { CONFORMANCE_OFF_REFUSAL, conformanceBlock, conformanceTestsOn, conformanceTestsOnIn, turnOnConformanceTests } from "src/project/conformance-switch.ts";
// :Project:
// func-id: recognize-project-errors
export { isTurriError, TurriError, type MissingTestingSteps, type TurriErrorCode } from "src/project/errors.ts";
// :Project:
// func-id: check-project-modules
export { checkModule, checkModules } from "src/project/module-check.ts";
// :Project:
// func-id: [discover-project, open-project, switch-in-place]
export { openProject, PROJECT_FOLDER, projectPlaceFor, type OpenedProject, type OpenProjectOptions, type ProjectFound, type ProjectPlace, } from "src/project/open-project.ts";
// :Project:
// func-id: [project-paths, locate-state, prepare-scratch]
export { BASE_RECORD_FILE, buildDirUnder, CODE_MAP_FILE, defaultBuildDir, DIST_DIR, distDirFor, ensureInModulesScratch, ensureInScratch, HISTORY_DIR, isProjectDir, isWithin, MODULES_DIR, modulesRoot, modulesScratchDir, NOTES_FILE, projectDirOf, projectRootOf, RECORD_FILE, scratchDir, sessionsDir, skillRunDir, slashed, TAKE_OUT_FILE, testsDirUnder, turriDirOf, } from "src/project/paths.ts";
// :Project:
// func-id: [register-build-place, remember-build-place, check-build-place, locate-histories, mark-history-work, isolate-build-place]
export { buildIntoOf, buildIntoProblem, buildsIntoCapturedCodebase, chooseTests, codebaseDirOf, codebaseHistoryOf, codebaseLabelOf, hasHistory, historiesOf, HISTORY_GIT_CONFIG, historyOf, inHistory, markUnderWay, notCodeIn, pathspecOf, placeContaining, placeOfCode, placeOfHistory, recordDirOf, recordedTop, recordTop, sealOldCode, testsDirOf, treeAt, walledOff, workUnderWay, type BuildInto, type History, } from "src/project/place.ts";
// :Project:
// func-id: [check-plain-source, check-plain-targets, format-plain-checks]
export { checkPlainFile, checkPlainTargets, formatCheckResults, type CheckedFunctionalSpec, type CheckResult } from "src/project/plain-check.ts";
// :Project:
// func-id: [graph-module-links, graph-source-items, graph-scenario-bindings]
export { plainGraph, type PlainConceptNode, type PlainGraph, type PlainItemNode, type PlainLink, type PlainModuleNode, type PlainScenario, type PlainSection, type PlainTestPlainFileNode, } from "src/project/plain-graph.ts";
// :Project:
// func-id: [collect-agent-guidance, render-agent-guidance]
export { agentsFileIn, projectAgentsBlock, projectAgentsFiles, subagentAgentsFiles, type AgentsFile } from "src/project/project-agents.ts";
// :Project:
// func-id: inventory-project-files
export { filesStamp, projectFiles, projectFilesStamp, type ProjectFiles, type ProjectTestPlainFile } from "src/project/project-files.ts";
// :Project:
// func-id: inspect-project-stack
export { projectImplementationReqs, stackOnMachine, stackOnMachineAsync } from "src/project/project-toolchains.ts";
// :Project:
// func-id: [resolve-build-chain, discover-project-sources, order-project-modules, trace-importers]
export { baseOrder, importingModules, isImportModule, projectPlainFiles, projectSources, resolveBaseChain, type ChainEntry } from "src/project/requires-chain.ts";
// :Project:
// func-id: [locate-scenario-files, guard-module-inputs]
export { moduleOfTestPlainFile, refuseTestPlainFile, testPlainFileRefusal, testPlainFilesOf } from "src/project/test-plain-files.ts";
// :Project:
// func-id: [classify-testing-scripts, discover-testing-scripts, require-testing-scripts]
export { findTestScripts, isTestingScriptName, PREPARE_NAME, projectRootFor, requireTestScripts, scriptKind, scriptKindOfSkill, SCRIPTS_DIR, STATIC_CHECKS_FAILED, staticChecksOnly, testingScriptSkill, withoutConformance, type ScriptKind, type TestScripts, } from "src/project/test-script-files.ts";
// :Project:
// func-id: [plan-scenarios, diagnose-testing-gaps]
export { stepsToScenarios, testingGap, type TestingStep } from "src/project/testing-steps.ts";
}

// src/project/module-check.ts
// SDK: all exported declarations
declare module "src/project/module-check.ts" {
import { type CheckResult } from "src/project/plain-check.ts";
// defaults: templateDirs=[]
// :Project:
// func-id: check-project-modules
/**
 * A module checked in its project - `turri parse`, the chat's `parse`, and the check `regenerate` runs on the module it
 * is given: the ***plain language's check (`checkPlainFile`), then what the project says of the module. Two config
 * files among its base modules fail it, as a syntax error does. A step of adding tests it skipped - scenarios
 * with no test reqs, or no conformance testing script - and a base folder that is not there pass it with a warning.
 */
export function checkModule(file: string, templateDirs?: string[]): CheckResult;
// defaults: templateDirs=[]
// :Project:
// func-id: check-project-modules
/**
 * Check a file, or every .plain file directly in a folder, in its project - never a test folder, which holds no module -
 * and then the project's test folder, once, at the end.
 */
export function checkModules(target: string, templateDirs?: string[]): CheckResult[];
}

// src/project/open-project.ts
// SDK: all exported declarations
declare module "src/project/open-project.ts" {
import { type PulseMode } from "src/project/config-schema.ts";
// :Project:
// func-id: [discover-project, open-project, switch-in-place]
/**
 * Where turri opens, from the folder it is started in - the one rule every front end follows before it opens a session
 * (docs/core.md#where-turri-opens), so a person starts turri anywhere and never moves it by hand:
 *
 * - the folder's `plain/` is a project - its config is there - so turri opens in it: a codebase's own project;
 * - the folder is a project, or is inside one, so turri opens in that project;
 * - the folder is inside the codebase of a project in a `plain/` above it - the one it builds into (`build-into:`), or is
 *   captured from (`capture-from:`) - so turri opens in that project;
 * - the folder's `plain/` holds ***plain, or the folder does - a project with no config yet;
 * - none of these, and the folder holds files: it is a codebase of the person's, and turri sets its project up in its
 *   `plain/` - one new or empty, never a `plain/` holding files of the person's - captured from it (`capture-from: ..`) and regenerated in `plain_modules/` - building into the codebase
 *   (`build-into: ..`) only when asked (`OpenProjectOptions.buildInto`) - the models the person's global config's;
 * - none of these, and the folder is empty - a project started from nothing - or is the home folder or the disk's root:
 *   turri opens where it is, setting nothing up.
 */
/** The folder a codebase's own project is in. */
export const PROJECT_FOLDER = "plain";
// :Project:
// func-id: [discover-project, open-project, switch-in-place]
/** How the folder turri opens in was found. */
export type ProjectFound = 
/** The folder started in is a project, or is inside one. */
"project"
/** The folder's `plain/` is its project. */
 | "plain-folder"
/** The folder is inside the codebase of a project above it - the one it builds into, or is captured from: that project. */
 | "built-into"
/** No project: the folder is a codebase, and its project is set up in its `plain/`, captured from it. */
 | "set-up"
/** No project, and none set up: an empty folder, the home folder or the disk's root - turri opens where it is. */
 | "none";
// :Project:
// func-id: [discover-project, open-project, switch-in-place]
/** Where turri opens, and how that was found. */
export interface ProjectPlace {
    /** The folder to open turri in: the project's - for `set-up`, the `plain/` it is set up in. */
    dir: string;
    /** How it was found. */
    found: ProjectFound;
    /** The project's codebase: the folder it builds into (`build-into:`), else the one it is captured from (`capture-from:`). */
    codebase?: string;
    /** Whether the project builds into `codebase` (`build-into:`): its code is regenerated there, in place. */
    buildsInto?: boolean;
}
// :Project:
// func-id: [discover-project, open-project, switch-in-place]
/** How turri opens a project. */
export interface OpenProjectOptions {
    /**
     * Build into the codebase: a project set up in a codebase's `plain/` says `build-into: ..` as well as `capture-from: ..`,
     * and one set up before that is captured from a codebase and builds into none is made to build into it - unless modules
     * are built in `plain_modules/` already. Unset, a codebase's project is regenerated in `plain_modules/`, the codebase
     * never written.
     */
    buildInto?: boolean;
    /** Write `capture-conformance:` into the opened or newly set-up project's `config.turri.yaml` (`--skip-capture-conformance`). */
    captureConformance?: boolean;
    /** Write `pulse-mode:` into the opened or newly set-up project's `config.turri.yaml` (`--pulse-per-module`). */
    pulseMode?: PulseMode;
}
// :Project:
// func-id: [discover-project, open-project, switch-in-place]
/** Where turri opened, once a project was set up where one is wanted: with what to tell the person, a line or two. */
export interface OpenedProject extends ProjectPlace {
    /** What was found or done, for the person - none when turri opens in the folder it was started in, as it found it. */
    note?: string;
}
// :Project:
// func-id: [discover-project, open-project, switch-in-place]
/**
 * Where turri opens from `dir`, writing nothing: for `set-up`, the `plain/` a project would be set up in - what
 * `openProject` does. A host that asks the person before setting a project up asks this first.
 */
export function projectPlaceFor(dir: string): ProjectPlace;
// defaults: options={}
// :Project:
// func-id: [discover-project, open-project, switch-in-place]
/**
 * Where turri opens from `dir` (`projectPlaceFor`), the project set up first when the folder is a codebase with none: its
 * `plain/` made, its config.turri.yaml saying `capture-from: ..` - and `build-into: ..` too when `options.buildInto` asks -
 * and naming no models - the person's global config's. Asked to build into the codebase, a project captured from one
 * and building into none is made to (`buildIntoCodebase`). One that cannot be written leaves turri where it is, and says why.
 */
export function openProject(dir: string, options?: OpenProjectOptions): Promise<OpenedProject>;
}

// src/project/paths.ts
// SDK: all exported declarations
declare module "src/project/paths.ts" {
// :Project:
// func-id: [project-paths, locate-state, prepare-scratch]
/** A module's code record and its tests' - `code/.turri.json`, `tests/.turri.json` (records.ts). */
export const RECORD_FILE = ".turri.json";
// :Project:
// func-id: [project-paths, locate-state, prepare-scratch]
/** Working notes: `code/.turri-notes.md`, `tests/.turri-notes.md` (notes.ts). */
export const NOTES_FILE = ".turri-notes.md";
// :Project:
// func-id: [project-paths, locate-state, prepare-scratch]
/** What a codebase started from, when it started from a base folder (base-folder.ts): beside the code record, never code. */
export const BASE_RECORD_FILE = ".turri-base.json";
// :Project:
// func-id: [project-paths, locate-state, prepare-scratch]
/** Where each functional spec's code is - the files its pulses changed, what each added (code-map.ts): beside the code record, never code. */
export const CODE_MAP_FILE = ".turri-codemap.json";
// :Project:
// func-id: [project-paths, locate-state, prepare-scratch]
/** A `build-into:` folder's functional specs to take out before they are built again from scratch (code-map.ts): beside the code record. */
export const TAKE_OUT_FILE = ".turri-take-out.json";
// :Project:
// func-id: [project-paths, locate-state, prepare-scratch]
/** A module's history, beside its `code/` and `tests/` (lineage.ts): a git directory not named `.git`, so the project's own repo does not take it for an embedded one. */
export const HISTORY_DIR = ".plaingit";
// :Project:
// func-id: [project-paths, locate-state, prepare-scratch]
/**
 * Where a module's generated code and tests live.
 *
 * Everything a module produces sits under `plain_modules/<module>/`, next to the mementos it
 * came from and inside the project's own repository: `code/` holds the implementation and
 * its unit tests, `tests/` the black-box conformance tests - of every functionality built so
 * far, the required modules' included, organised however suits them.
 * The build state is written into `code/`, so what a codebase contains travels with that
 * codebase instead of living in a scratch directory that can be cleared without anyone
 * noticing the mementos and the code have drifted apart.
 */
/**
 * Whether `path` is `root` or inside it, in this machine's paths: on Windows a path is not under `C:\x` by starting
 * with `C:\x/`, and one on another drive is outside whatever its text.
 */
export function isWithin(path: string, root: string): boolean;
// :Project:
// func-id: [project-paths, locate-state, prepare-scratch]
/**
 * A path written with `/` on every machine. A relative one is a name, as git and ***plain write one: shown, compared or
 * put in a diff - a file of a codebase, a .plain file from the project. An absolute one is a path handed to bash, which
 * on Windows is Git Bash, whose tools may read a backslash as an escape: Windows and Git Bash both take `C:/Users`.
 * Opening a file in turri still goes through `join`.
 */
export function slashed(path: string): string;
// :Project:
// func-id: [project-paths, locate-state, prepare-scratch]
/** A file name as shown to the person, relative to the project. */
export function projectFileName(path: string, projectDir: string): string;
// :Project:
// func-id: [project-paths, locate-state, prepare-scratch]
export const MODULES_DIR = "plain_modules";
// :Project:
// func-id: [project-paths, locate-state, prepare-scratch]
/** Say a `build-into:` folder is built for `project` (place.ts, as a project's config is read). */
export function registerBuildInto(code: string, project: string): void;
// :Project:
// func-id: [project-paths, locate-state, prepare-scratch]
/** turri's own folder in a project - or in the codebase a project builds into (`turriDirOf`). */
export const TURRI_DIR = ".turri";
// :Project:
// func-id: [project-paths, locate-state, prepare-scratch]
/**
 * A project's own `.turri`: what turri keeps of it - the ledger, the chats, the pulses' reports, the records of a
 * `build-into:` folder, the agents' homes and caches, the project's own skills. In the project; for a project inside the
 * folder it builds into - `plain/` in a codebase - at that folder's root instead, beside the person's `.git`. One an
 * earlier turri left in such a project is moved there as it is first asked for.
 */
export function turriDirOf(project: string): string;
// defaults: cwd=process.cwd()
// :Project:
// func-id: [project-paths, locate-state, prepare-scratch]
export function moduleDir(moduleName: string, cwd?: string): string;
// defaults: cwd=process.cwd()
// :Project:
// func-id: [project-paths, locate-state, prepare-scratch]
/** Implementation and unit tests: `plain_modules/<module>/code`. */
export function defaultBuildDir(moduleName: string, cwd?: string): string;
// :Project:
// func-id: [project-paths, locate-state, prepare-scratch]
/**
 * The directory every module's output hangs off, `plain_modules` by default.
 *
 * Callers override this to build somewhere else - a sandbox, a test fixture - and the
 * layout underneath it stays the same.
 */
/**
 * The project a memento belongs to: the nearest folder, from the memento's own up, that holds a
 * `config.turri.yaml`, a module's `config.turri.<module>.yaml`, the `config.yaml` turri read before it had a file of
 * its own, or a `plain_modules` - where its code is built, its config read, its testing scripts found. Without any, the
 * memento's own folder. So `plain/hubspot.plain`, beside `plain/config.turri.yaml` and `plain/plain_modules`, is built there,
 * wherever turri was started;
 * mementos at the root of their project are built where they always were.
 */
export function projectDirOf(plainFile: string): string;
// :Project:
// func-id: [project-paths, locate-state, prepare-scratch]
/** Whether a folder says it is a project: it holds a config file or `plain_modules/`. */
export function isProjectDir(dir: string): boolean;
// defaults: cwd=process.cwd()
// :Project:
// func-id: [project-paths, locate-state, prepare-scratch]
export function modulesRoot(cwd?: string): string;
// :Project:
// func-id: [project-paths, locate-state, prepare-scratch]
export function buildDirUnder(root: string, moduleName: string): string;
// :Project:
// func-id: [project-paths, locate-state, prepare-scratch]
export function testsDirUnder(root: string, moduleName: string): string;
// :Project:
// func-id: [project-paths, locate-state, prepare-scratch]
/**
 * The `plain_modules` a directory sits in: what holds every module's code and tests. A
 * directory outside one - a sandbox, an explicit `--build-dir` - is its own root, so this
 * never silently widens to a whole disk.
 */
export function modulesRootOf(dir: string): string;
// :Project:
// func-id: [project-paths, locate-state, prepare-scratch]
/**
 * `.turri` inside the modules root: what turri keeps beside the code - the package
 * caches, the modules' homes and temporary folders, the copies test runs happen in, the
 * outputs kept for read_output. Ignored by the project's history.
 */
export function modulesScratchDir(dir: string): string;
// :Project:
// func-id: [project-paths, locate-state, prepare-scratch]
/** Make `path` inside the modules' scratch, which ignores itself. Returns `path`. */
export function ensureInModulesScratch(dir: string, path: string): string;
// :Project:
// func-id: [project-paths, locate-state, prepare-scratch]
/** Where the project keeps what a launch puts out: `dist/`, beside `plain_modules`. */
export const DIST_DIR = "dist";
// :Project:
// func-id: [project-paths, locate-state, prepare-scratch]
/**
 * Where a person tries a module: `<project>/dist/<module>`, the module's code as its last commit has
 * it. Outside `plain_modules`, so no agent can reach it, and replaced whole by every launch.
 */
export function distDirFor(projectDir: string, moduleName: string): string;
// :Project:
// func-id: [project-paths, locate-state, prepare-scratch]
/**
 * The project a directory belongs to: the one `plain_modules` sits in, when the directory is
 * inside it; otherwise the directory's parent for a build folder, or the directory itself.
 */
export function projectRootOf(dir: string): string;
// :Project:
// func-id: [project-paths, locate-state, prepare-scratch]
/**
 * The project's `.turri` (`turriDirOf`): the harness's own scratch space - copies to try things in,
 * saved agent sessions. Never part of the project's history, so it ignores itself - but for `skills/`, the
 * project's own skills.
 */
export function scratchDir(dir: string): string;
// :Project:
// func-id: [project-paths, locate-state, prepare-scratch]
/**
 * Where a skill run keeps its state - the manifest an interrupted run resumes from, the evidence
 * each phase's gate is judged on: `.turri/runs/<skill>` in the project, beside the rest of
 * turri's scratch, ignored by the project's history like it.
 */
export function skillRunDir(cwd: string, skillName: string): string;
// :Project:
// func-id: [project-paths, locate-state, prepare-scratch]
/**
 * What the scratch dir's .gitignore says. What turri keeps for this machine alone - the ledger, sessions, caches, logs,
 * its own histories, a unit of work under way - is ignored. What is the project's work is not, so a clone of the
 * repository goes on where the work left off, on any machine: the project's own skills (skills.ts), written by hand,
 * and what turri knows of the code a `build-into:` folder holds - its records and working notes, `build-into/code` and
 * `build-into/tests`, and `build-into/place.json` (place.ts). The file itself is committed too, so every clone ignores
 * the same.
 */
export const SCRATCH_IGNORE: string;
// :Project:
// func-id: [project-paths, locate-state, prepare-scratch]
/** Make `path`, inside a scratch dir, and see that the scratch dir ignores what is this machine's alone. Returns `path`. */
export function ensureInScratch(scratch: string, path: string): string;
// :Project:
// func-id: [project-paths, locate-state, prepare-scratch]
/** Where agent sessions are saved, so what an agent did can be read - and resumed - later. */
export function sessionsDir(project: string): string;
}

// src/project/place.ts
// SDK: all exported declarations
declare module "src/project/place.ts" {
// :Project:
// func-id: [register-build-place, remember-build-place, check-build-place, locate-histories, mark-history-work, isolate-build-place]
/**
 * Where a codebase's parts are: its code, its conformance tests, the records and working notes of each, and the history
 * that keeps them.
 *
 * By default a module is `plain_modules/<module>/`: `code/` and `tests/`, each holding its own record and notes, and
 * `.plaingit` beside them, whose work tree is the module's folder. Everything here derives that from a folder's own
 * path, as turri always has.
 *
 * With `build-into:` (docs/regenerating.md), the project's chains are built in one folder the person names - an
 * application, maybe, with the project's folder inside it. That folder is the code and nothing else: what turri keeps of
 * it is in the project's own `.turri` (`turriDirOf` - the folder's root, when the project is inside it), `build-into/`
 * there - the records and notes in `code/` and `tests/`, under a history of their own (`.plaingit`, as a module's), and
 * the code's own history in `history/`, a git directory whose work tree is the folder, never its `.git`. Such a folder is known once its project's config has been read (`buildIntoOf`), which
 * every chain resolved in the project does first (requires-chain.ts).
 */
/** A project's `build-into:` folder, and where turri keeps what it knows of it. */
export interface BuildInto {
    /** The folder the code is built in. */
    code: string;
    /** The project: the folder its config is in. */
    project: string;
    /** turri's own: `build-into/` in the project's own `.turri` (`turriDirOf`). */
    state: string;
    /** The conformance tests' folder in `code`, once chosen; until then, where their record is (`state/tests`). */
    tests: string;
    /** Whether the conformance tests' folder has been chosen. */
    testsChosen: boolean;
}
// :Project:
// func-id: [register-build-place, remember-build-place, check-build-place, locate-histories, mark-history-work, isolate-build-place]
/** Where turri keeps what it knows of a `build-into:` folder: `build-into/` in the project's own `.turri`. */
export function buildIntoStateOf(projectDir: string): string;
// :Project:
// func-id: [register-build-place, remember-build-place, check-build-place, locate-histories, mark-history-work, isolate-build-place]
/**
 * Whether a project builds into the codebase its ***plain is captured from - `build-into:` and `capture-from:` naming the
 * same folder: its code is regenerated there, on the files a base folder of its capture was copied from, so its
 * `base-folder:` is ignored (base-folder.ts). A config that does not read is no such project.
 */
export function buildsIntoCapturedCodebase(projectDir: string): boolean;
// :Project:
// func-id: [register-build-place, remember-build-place, check-build-place, locate-histories, mark-history-work, isolate-build-place]
/** The `build-into:` folder of a project, as its config names it, and remembered as such; none when it names none. */
export function buildIntoOf(projectDir: string): BuildInto | undefined;
// :Project:
// func-id: [register-build-place, remember-build-place, check-build-place, locate-histories, mark-history-work, isolate-build-place]
/** The module a place's code record was written under - the last of the chain then - when it is known. */
export function recordedTop(place: BuildInto): string | undefined;
// :Project:
// func-id: [register-build-place, remember-build-place, check-build-place, locate-histories, mark-history-work, isolate-build-place]
/** Say which module a place's code record is written under now. */
export function recordTop(place: BuildInto, module: string): void;
// :Project:
// func-id: [register-build-place, remember-build-place, check-build-place, locate-histories, mark-history-work, isolate-build-place]
/** The `build-into:` place whose code folder `dir` is. */
export function placeOfCode(dir: string): BuildInto | undefined;
// :Project:
// func-id: [register-build-place, remember-build-place, check-build-place, locate-histories, mark-history-work, isolate-build-place]
/** The `build-into:` place `dir` is the code or the conformance tests of. */
export function placeOf(dir: string): BuildInto | undefined;
// :Project:
// func-id: [register-build-place, remember-build-place, check-build-place, locate-histories, mark-history-work, isolate-build-place]
/**
 * Where the record and working notes of a code or tests folder are: in the folder itself, by default; a `build-into:`
 * folder's in turri's state - `code/`, `tests/` there.
 */
export function recordDirOf(dir: string): string;
// :Project:
// func-id: [register-build-place, remember-build-place, check-build-place, locate-histories, mark-history-work, isolate-build-place]
/** The conformance tests' folder of a codebase, by its code folder: `tests/` beside `code/`, by default. */
export function testsDirOf(codeDir: string): string;
// :Project:
// func-id: [register-build-place, remember-build-place, check-build-place, locate-histories, mark-history-work, isolate-build-place]
/**
 * git's settings for a history, before its command: it keeps the code's bytes as they are. Git for Windows sets
 * `core.autocrlf=true` for every repository, which would commit a file written CRLF as LF and write every file it checks
 * out, resets or archives CRLF - code that is not what its agent wrote, and its tests with it.
 */
export const HISTORY_GIT_CONFIG: string[];
// :Project:
// func-id: [register-build-place, remember-build-place, check-build-place, locate-histories, mark-history-work, isolate-build-place]
/** A history: a git directory, the work tree it keeps, and the folder in it the work is in (`""`: all of it). */
export interface History {
    gitDir: string;
    workTree: string;
    /** The folder in the work tree, `/`-separated, a git pathspec; `""` for the whole work tree. */
    path: string;
    /** Kept out of it beyond what every history leaves out - a `build-into:` folder's project and `.git`, by pathspec. */
    excludes: string[];
}
// :Project:
// func-id: [register-build-place, remember-build-place, check-build-place, locate-histories, mark-history-work, isolate-build-place]
/**
 * The history a code or tests folder is kept in. By default its module's, `.plaingit` beside it, the module's folder its
 * work tree. A `build-into:` folder's code and tests are in turri's own git directory there, the folder its work tree,
 * with the project's folder and the folder's own `.git` kept out.
 */
export function historyOf(dir: string): History;
// :Project:
// func-id: [register-build-place, remember-build-place, check-build-place, locate-histories, mark-history-work, isolate-build-place]
/** The histories a unit of work on `dir` writes: the folder's own, and its record's when that is kept apart. */
export function historiesOf(dir: string): History[];
// :Project:
// func-id: [register-build-place, remember-build-place, check-build-place, locate-histories, mark-history-work, isolate-build-place]
/** A file of the folder a history keeps, as a path in its work tree. */
export function inHistory(history: History, file: string): string;
// :Project:
// func-id: [register-build-place, remember-build-place, check-build-place, locate-histories, mark-history-work, isolate-build-place]
/** The folder a history keeps, as a pathspec: `.` for the whole work tree. */
export function pathspecOf(history: History): string;
// :Project:
// func-id: [register-build-place, remember-build-place, check-build-place, locate-histories, mark-history-work, isolate-build-place]
/** Whether a history has been made. */
export function hasHistory(history: History): boolean;
// :Project:
// func-id: [register-build-place, remember-build-place, check-build-place, locate-histories, mark-history-work, isolate-build-place]
/**
 * What a codebase is called where its folders are shown - the module's folder, by default; a `build-into:` folder's
 * own name.
 */
export function codebaseLabelOf(dir: string): string;
// :Project:
// func-id: [register-build-place, remember-build-place, check-build-place, locate-histories, mark-history-work, isolate-build-place]
/** The place whose code history this is, when it is one. */
export function placeOfHistory(history: History): BuildInto | undefined;
// :Project:
// func-id: [register-build-place, remember-build-place, check-build-place, locate-histories, mark-history-work, isolate-build-place]
/** Whether a unit of work was under way in a history - started, and neither landed nor undone. */
export function workUnderWay(history: History): boolean;
// :Project:
// func-id: [register-build-place, remember-build-place, check-build-place, locate-histories, mark-history-work, isolate-build-place]
/** Say a unit of work is under way in a history, or that none is. */
export function markUnderWay(history: History, underWay: boolean): void;
// :Project:
// func-id: [register-build-place, remember-build-place, check-build-place, locate-histories, mark-history-work, isolate-build-place]
/**
 * The folder a codebase's history keeps, from its code folder: the module's folder by default (`code/` and `tests/` in
 * it); a `build-into:` folder itself. What a launch names a codebase by.
 */
export function codebaseDirOf(codeDir: string): string;
// :Project:
// func-id: [register-build-place, remember-build-place, check-build-place, locate-histories, mark-history-work, isolate-build-place]
/** The history of a codebase, by `codebaseDirOf`, and its code's folder in it as a pathspec (`""`: the whole work tree). */
export function codebaseHistoryOf(codebaseDir: string): History;
// :Project:
// func-id: [register-build-place, remember-build-place, check-build-place, locate-histories, mark-history-work, isolate-build-place]
/** A commit's tree of a history's folder, as git names it: `<commit>:code`, or the commit's whole tree. */
export function treeAt(history: History, commit: string): string;
// :Project:
// func-id: [register-build-place, remember-build-place, check-build-place, locate-histories, mark-history-work, isolate-build-place]
/** The `build-into:` place a path is in - its code folder or anything inside it, its tests and project included. */
export function placeContaining(dir: string): BuildInto | undefined;
// :Project:
// func-id: [register-build-place, remember-build-place, check-build-place, locate-histories, mark-history-work, isolate-build-place]
/**
 * Seal a `build-into:` folder's old code for a from-scratch pulse: its `.git` and `ignored` (absolute paths) closed to
 * every agent working in it until the returned function is called.
 */
export function sealOldCode(codeDir: string, ignored: string[]): () => void;
// :Project:
// func-id: [register-build-place, remember-build-place, check-build-place, locate-histories, mark-history-work, isolate-build-place]
/** Whether a `build-into:` folder's old code is sealed now: a from-scratch pulse runs there. */
export function isSealed(codeDir: string): boolean;
// :Project:
// func-id: [register-build-place, remember-build-place, check-build-place, locate-histories, mark-history-work, isolate-build-place]
/**
 * What an agent working in these roots may not reach inside them: a `build-into:` folder's project - the mementos, the
 * config - and turri's own `.turri`, the records among it, each when it is inside the folder (`closed`), and the
 * folder's own `.git`, which it reads but never writes (`readOnly`): the person's repository is theirs. While the folder
 * is built again from scratch, its `.git` and its ignored build outputs are closed too (`sealed`): they hold the code
 * the pulse replaces.
 */
export function walledOff(roots: string[]): {
    closed: string[];
    readOnly: string[];
    sealed: string[];
};
// :Project:
// func-id: [register-build-place, remember-build-place, check-build-place, locate-histories, mark-history-work, isolate-build-place]
/** What in a `build-into:` folder is not its code: the ***plain project in it, and the conformance tests' folder once chosen. */
export function notCodeIn(root: string): string[];
// :Project:
// func-id: [register-build-place, remember-build-place, check-build-place, locate-histories, mark-history-work, isolate-build-place]
/** Record where a place's conformance tests go, by path from its code folder: the place says so from now on. */
export function chooseTests(place: BuildInto, folder: string): string;
// :Project:
// func-id: [register-build-place, remember-build-place, check-build-place, locate-histories, mark-history-work, isolate-build-place]
/**
 * Why a project's `build-into:` cannot be built - what `parse` and `doctor` say, and what refuses its pulses: a folder
 * named and not there, a base folder too (the folder built into is what the code starts from), or modules already built
 * in `plain_modules` (they start over first, never moved unasked). None when it can, or none is named.
 */
export function buildIntoProblem(projectDir: string): string | undefined;
}

// src/project/plain-check.ts
// SDK: all exported declarations
declare module "src/project/plain-check.ts" {
import { type MarshalledPlainSource } from "src/plain/index.ts";
// :Project:
// func-id: [check-plain-source, check-plain-targets, format-plain-checks]
/**
 * The ***plain language's check of a module, with turri's own parser: it parses the module with its test plain files,
 * resolves its imports and required modules, and reports every error the parser can see without generating anything.
 * The parser's errors come one at a time, the first it meets, as the reference gives them. turri's own checks list
 * everything they find at once: every functional spec without a test plain file, and every test plain file that is not
 * where it belongs.
 *
 * What the project adds - its config files, its testing scripts, its base folder - is `checkModule`'s
 * (src/module-check.ts): `turri parse`, the chat's `parse` and the check `regenerate` runs are that one.
 */
export interface CheckedFunctionalSpec {
    funcId: string;
    /** Its test plain files, from the project's folder. */
    testPlainFiles: string[];
    conformance: number;
    acceptance: number;
}
// :Project:
// func-id: [check-plain-source, check-plain-targets, format-plain-checks]
export interface CheckResult {
    /** The module's file - or, for the test folder's check, the test folder. */
    file: string;
    ok: boolean;
    moduleName?: string;
    /** The module's own functional specs, each with its test plain files and how many scenarios they have. */
    functionalSpecs?: CheckedFunctionalSpec[];
    baseModules?: string[];
    /** The parser's own message, verbatim - it names the line and the construct. */
    error?: string;
    errorType?: string;
    /** turri's next step for the error, when it has one: old syntax, say. */
    nextStep?: string;
    /** turri's own findings, all of them: what is wrong, and what to do about each. */
    problems?: string[];
    /** What does not fail it but leaves something undone: a step of adding tests skipped, and the next step. */
    warnings?: string[];
}
// :Project:
// func-id: [check-plain-source, check-plain-targets, format-plain-checks]
/** Whether a parser error is one the previous ***plain syntax makes. */
export function isPreviousSyntaxError(message: string): boolean;
// :Project:
// func-id: [check-plain-source, check-plain-targets, format-plain-checks]
/** turri's next step for a module in the previous ***plain syntax. */
export function previousSyntaxStep(file: string): string;
// :Project:
// func-id: [check-plain-source, check-plain-targets, format-plain-checks]
/** A module parsed and checked by the language: its result, and - when it parsed - its tree and template folders. */
export interface ParsedCheck {
    result: CheckResult;
    parsed?: {
        path: string;
        moduleName: string;
        tree: MarshalledPlainSource;
        baseModules: string[];
        dirs: string[];
    };
}
// defaults: templateDirs=[]
// :Project:
// func-id: [check-plain-source, check-plain-targets, format-plain-checks]
/** The language's check of a module, with what it parsed - for the project's check to go on from. */
export function checkParsed(file: string, templateDirs?: string[]): ParsedCheck;
// :Project:
// func-id: [check-plain-source, check-plain-targets, format-plain-checks]
/**
 * Every link text that names more than one file in a module - its sections and its scenarios, read together as a
 * pulse reads them (`collectLinkedResources`, which stops the pulse on the first). Parsed alone, each file is valid;
 * only together do they clash, so the parser lets them through and the check says so, all at once.
 */
export function sharedLinkTexts(tree: MarshalledPlainSource): string[];
// :Project:
// func-id: [check-plain-source, check-plain-targets, format-plain-checks]
/** A check that failed on an error: its message verbatim, and turri's next step when it has one. */
export function failedCheck(file: string, error: unknown): CheckResult;
// defaults: templateDirs=[]
// :Project:
// func-id: [check-plain-source, check-plain-targets, format-plain-checks]
/**
 * The ***plain language's check of one module: parsed with its test plain files, its imports and required modules
 * resolved. `checkModule` (`@turri-dev/core/project`) adds what the project says of it.
 */
export function checkPlainFile(file: string, templateDirs?: string[]): CheckResult;
// :Project:
// func-id: [check-plain-source, check-plain-targets, format-plain-checks]
/** The check of a project's test folder: every test plain file not where it belongs. Undefined when there is none. */
export function checkTestFolder(projectDir: string): CheckResult | undefined;
// :Project:
// func-id: [check-plain-source, check-plain-targets, format-plain-checks]
/** Every `.plain` file directly in a directory, or the single file given. */
export function resolvePlainTargets(target: string): string[];
// defaults: templateDirs=[]
// :Project:
// func-id: [check-plain-source, check-plain-targets, format-plain-checks]
/**
 * Check a file, or every .plain file directly in a folder - never a test folder, which holds no module - and then the
 * project's test folder, once, at the end.
 */
export function checkPlainTargets(target: string, templateDirs?: string[]): CheckResult[];
// :Project:
// func-id: [check-plain-source, check-plain-targets, format-plain-checks]
/** `checkPlainTargets` with each module checked by `check`. */
export function checkTargets(target: string, check: (file: string) => CheckResult): CheckResult[];
// :Project:
// func-id: [check-plain-source, check-plain-targets, format-plain-checks]
/**
 * One line per file, plus the parser's message under any that failed and turri's next step, or every problem turri
 * found; a module that passed, its functional specs under it, each with its test plain file and its scenarios - and
 * a WARN line for each warning, a step of adding tests it skipped.
 */
export function formatCheckResults(results: CheckResult[]): string;
}

// src/project/plain-graph.ts
// SDK: all exported declarations
declare module "src/project/plain-graph.ts" {
import { DEFINITIONS, FUNCTIONAL_REQUIREMENTS, NON_FUNCTIONAL_REQUIREMENTS, TEST_REQUIREMENTS } from "src/plain/index.ts";
// :Project:
// func-id: [graph-module-links, graph-source-items, graph-scenario-bindings]
/**
 * A project's ***plain as a graph, to go from one place in it to another: its modules, each item of their sections,
 * and the concepts - an item linked to its module, to the concepts it names and to where each is defined, a module to
 * what it imports and requires and to what imports and requires it.
 */
export interface PlainGraph {
    modules: PlainModuleNode[];
    items: PlainItemNode[];
    concepts: PlainConceptNode[];
    /** The test plain files under the project's configured roots, each linked to the functional spec it binds to. */
    testPlainFiles: PlainTestPlainFileNode[];
}
// :Project:
// func-id: [graph-module-links, graph-source-items, graph-scenario-bindings]
/** A scenario of a test plain file: its scenario-id, its text, and the line its `# <scenario-id>` heading is on. */
export interface PlainScenario {
    id: string;
    text: string;
    line: number;
}
// :Project:
// func-id: [graph-module-links, graph-source-items, graph-scenario-bindings]
/**
 * A test plain file: the functional spec it binds to - its `module:` and `func_id:`, and that functional spec's item -
 * and its scenarios. A file that does not parse, is outside its module's folder or binds to no functional spec has
 * `error`, and `item` null.
 */
export interface PlainTestPlainFileNode {
    file: string;
    module: string | null;
    funcId: string | null;
    /** The functional spec's item id, or null. */
    item: string | null;
    conformance: PlainScenario[];
    acceptance: PlainScenario[];
    error?: string;
}
// :Project:
// func-id: [graph-module-links, graph-source-items, graph-scenario-bindings]
/** A module one .plain file names, and the file it is - null when it is not found. */
export interface PlainLink {
    name: string;
    file: string | null;
}
// :Project:
// func-id: [graph-module-links, graph-source-items, graph-scenario-bindings]
/** A .plain file: what it imports and its base modules, what imports it and what builds on it, its items, and why it does not parse. */
export interface PlainModuleNode {
    file: string;
    module: string;
    /** Resolved as the parser reads an import: a standard library module from turri's `stdlib/`. */
    imports: PlainLink[];
    /** Resolved as the base chain finds a base module. */
    base: PlainLink[];
    importedBy: PlainLink[];
    baseOf: PlainLink[];
    /** Its own items, in the order they are written: their ids. */
    items: string[];
    /** The parser's message, when the file does not parse. Its links are then what its front matter says, its items what of its own text reads. */
    error?: string;
}
// :Project:
// func-id: [graph-module-links, graph-source-items, graph-scenario-bindings]
export type PlainSection = typeof DEFINITIONS | typeof NON_FUNCTIONAL_REQUIREMENTS | typeof TEST_REQUIREMENTS | typeof FUNCTIONAL_REQUIREMENTS;
// :Project:
// func-id: [graph-module-links, graph-source-items, graph-scenario-bindings]
/** An item of a section: a list item, or a functional spec - its heading's line, its body's text. */
export interface PlainItemNode {
    /** `<file>:<line>`. */
    id: string;
    file: string;
    module: string;
    section: PlainSection;
    /** The line it starts on, from 1. */
    line: number;
    text: string;
    /** A functional spec's func-id, its `# <func-id>` heading. */
    funcId?: string;
    /** A functional spec's test plain file, and its scenarios - none when it has no file. */
    testPlainFile?: string | null;
    scenarios?: {
        conformance: PlainScenario[];
        acceptance: PlainScenario[];
    };
    /** The concepts a definition defines. */
    defines: string[];
    /** The concepts it names, each with the definition it is - an item's id - or null for ***plain's own and one defined nowhere it can see. */
    uses: Array<{
        concept: string;
        definition: string | null;
    }>;
    /**
     * The linked resources it names - `[text](target)` as the parser reads
     * them - with the file each is read from when regenerating, null when it is not there, and the line the link is on.
     */
    resources: Array<{
        text: string;
        target: string;
        file: string | null;
        line: number;
    }>;
}
// :Project:
// func-id: [graph-module-links, graph-source-items, graph-scenario-bindings]
/** A concept as defined in one place - or ***plain's own - and every item that names it there. */
export interface PlainConceptNode {
    concept: string;
    /** The item that defines it; null for ***plain's own. */
    definition: string | null;
    module: string | null;
    /** The definition's text after its concepts. */
    text: string;
    usedBy: string[];
}
// :Project:
// func-id: [graph-module-links, graph-source-items, graph-scenario-bindings]
/**
 * A project's ***plain as a graph: every .plain file in its folder and its `template/` folder, and every module they
 * import or require, wherever the parser finds it, the standard library's too. Never throws: a file that does not
 * parse is given with what its front matter says, what of its own text reads, and the error.
 */
export function plainGraph(projectDir: string): PlainGraph;
}

// src/project/project-agents.ts
// SDK: all exported declarations
declare module "src/project/project-agents.ts" {
// :Project:
// func-id: [collect-agent-guidance, render-agent-guidance]
/**
 * A project's or codebase's own AGENTS.md files, given explicitly to the agents turri runs on it: a capture's sub-agents,
 * cultivate's skills (the testing-script skills among them) and a pulse's coding, conformance, review, debugger and
 * script-repair agents. Never walked all the way up to the home folder or the disk's root - only the project itself,
 * the codebase it builds into or is captured from, its base folder, and the folders a sub-agent is given.
 */
export interface AgentsFile {
    path: string;
    content: string;
}
// :Project:
// func-id: [collect-agent-guidance, render-agent-guidance]
/** The AGENTS.md file in `dir` itself (`AGENTS.override.md` replacing `AGENTS.md` there), or undefined when there is none. */
export function agentsFileIn(dir: string): AgentsFile | undefined;
// :Project:
// func-id: [collect-agent-guidance, render-agent-guidance]
/**
 * The AGENTS.md files of the turri project containing `cwd`: the project's own, the codebase it builds into
 * (`build-into:`) or was captured from (`capture-from:`), and its base folder (`base-folder:`), deduplicated so a copy
 * in `base/` is not read twice beside the codebase's own. Empty when `cwd` is in no turri project.
 */
export function projectAgentsFiles(cwd: string): AgentsFile[];
// :Project:
// func-id: [collect-agent-guidance, render-agent-guidance]
/**
 * The AGENTS.md files for a `subagent` run: those of the chat's project, of the project `writes` is in (a capture into
 * `--into`), and of each folder the sub-agent reads (the folder itself, its turri project if any, or its git root).
 */
export function subagentAgentsFiles(cwd: string, folders: string[], writes?: string): AgentsFile[];
// defaults: options={}
// :Project:
// func-id: [collect-agent-guidance, render-agent-guidance]
/** The AGENTS.md files rendered for an agent's system prompt, or `""` when there are none. */
export function projectAgentsBlock(files: readonly AgentsFile[], options?: {
    code?: boolean;
}): string;
}

// src/project/project-files.ts
// SDK: all exported declarations
declare module "src/project/project-files.ts" {
// :Project:
// func-id: inventory-project-files
/**
 * The files that make a project, as turri reads them - so a front end lists what turri works on, and knows when to read
 * the settings again, carrying none of turri's rules of where these files are.
 */
export interface ProjectFiles {
    /**
     * Its modules: the .plain files in its folder, the one `module:` in config.turri.yaml names, and every module their
     * requires chains reach - what standing, the build order and the sentinel read. Absolute paths, sorted.
     */
    modules: string[];
    /** Its import modules: those among its .plain files, in its `template/` folder, and every file of it a module imports. */
    imports: string[];
    /** Its test plain files, each with the module whose folder it is in and, when it is out of place, what to do. */
    testPlainFiles: ProjectTestPlainFile[];
    /** The config files turri reads now: config.turri.yaml and each module's - or the old config.yaml and its kin. */
    config: string[];
}
// :Project:
// func-id: inventory-project-files
/** A test plain file of a project. */
export interface ProjectTestPlainFile {
    path: string;
    /** The module whose folder in the test folder it is in, when the project has that module. */
    module?: string;
    /** Why it is out of place, and where it goes - `turri parse` says the same. */
    problem?: string;
}
// :Project:
// func-id: inventory-project-files
/** The files that make a project, as turri reads them - see `ProjectFiles`. */
export function projectFiles(projectDir: string): ProjectFiles;
// :Project:
// func-id: inventory-project-files
/** When each of these files was last written, in a line to compare: two that differ say one of them changed. */
export function filesStamp(paths: string[]): string;
// :Project:
// func-id: inventory-project-files
/** What a project's files are now, in a line to compare: which they are, and when each was last written. */
export function projectFilesStamp(files: ProjectFiles): string;
}

// src/project/project-toolchains.ts
// SDK: ModuleReqs, projectImplementationReqs, projectImplementationReqsAsync, stackOnMachine, stackOnMachineAsync
declare module "src/project/project-toolchains.ts" {
// Bundle reference only: import the shared MachineNeeds type from src/system/index.ts, not a project declaration.
type MachineNeeds = import("./system").MachineNeeds;
/**
 * What a project's `.plain` modules need of this machine: their implementation requirements matched against the
 * machine's installed toolchains and versions.
 */
type ModuleReqs = {
    module: string;
    reqs: string[];
};
// :Project:
// func-id: inspect-project-stack
/** The implementation reqs of every module in a project's folder, as the parser has them - imports in. */
export function projectImplementationReqs(project: string): ModuleReqs[];
// :Project:
// func-id: inspect-project-stack
/**
 * `projectImplementationReqs`, giving the host's thread back between modules: a host - doctor on its own thread - answers
 * meanwhile. Each module is parsed as `plainFileParser` keeps it, so the chain below one parsed already is not again.
 */
export function projectImplementationReqsAsync(project: string): Promise<ModuleReqs[]>;
// defaults: has=onMachinePath; jdk=jdkHere; version=versionHere
// :Project:
// func-id: inspect-project-stack
/**
 * What a project's modules need of this machine, which of it the machine lacks - `has` finding a command, and on macOS
 * a JDK behind `java` (`toolchainCheck`), asked at most once - and which it has older than their reqs pin: `version`
 * says the machine's, asked at most once a toolchain.
 */
export function stackOnMachine(project: string, has?: (command: string) => boolean, jdk?: () => boolean, version?: (toolchain: string) => string | undefined): MachineNeeds;
// defaults: has=onMachinePath; jdk=jdkHereAsync; version=versionHereAsync
// :Project:
// func-id: inspect-project-stack
/** `stackOnMachine`, never holding the host's thread up: the modules parsed one a turn, a JDK and versions asked without blocking. */
export function stackOnMachineAsync(project: string, has?: (command: string) => boolean, jdk?: () => boolean | Promise<boolean>, version?: (toolchain: string) => string | undefined | Promise<string | undefined>): Promise<MachineNeeds>;
// :Project:
// func-id: inspect-project-stack
export {};
}

// src/project/requires-chain.ts
// SDK: all exported declarations
declare module "src/project/requires-chain.ts" {
import { type ParseOptions } from "src/plain/index.ts";
// :Project:
// func-id: [resolve-build-chain, discover-project-sources, order-project-modules, trace-importers]
/**
 * A module's base chain and a project's build order, from its .plain files alone - kept apart from what builds the
 * chain's codebases, so what only reads ***plain (the parser's entry) loads none of the harness.
 */
export interface ChainEntry {
    moduleName: string;
    plainFile: string;
    buildDir: string;
    /** The base module whose code is copied in before this one is built. */
    base: string | null;
    funcIds: string[];
}
// :Project:
// func-id: [resolve-build-chain, discover-project-sources, order-project-modules, trace-importers]
/** A base module's file: the first template folder that has it. */
export function locateModule(moduleName: string, templateDirs: string[]): string;
// defaults: templateDirs=[]; options={}
// :Project:
// func-id: [resolve-build-chain, discover-project-sources, order-project-modules, trace-importers]
/**
 * The chain to build, bottom first.
 *
 * Depth-first, post-order: every base module is listed before the module
 * itself. The parser has already rejected circular base modules, and a module reached twice is
 * emitted once.
 */
export function resolveBaseChain(plainFile: string, templateDirs?: string[], buildRoot?: string, 
/** Accept the named module without functional specs yet. Its base modules must have them. */
options?: ParseOptions): ChainEntry[];
// :Project:
// func-id: [resolve-build-chain, discover-project-sources, order-project-modules, trace-importers]
/** The .plain files that make a project, as turri reads them - see `projectSources`. */
export interface ProjectSources {
    /** Its modules, sorted. */
    modules: string[];
    /** Its import modules, sorted. */
    imports: string[];
}
// :Project:
// func-id: [resolve-build-chain, discover-project-sources, order-project-modules, trace-importers]
/**
 * A project's modules and import modules, as every whole-project read of turri's takes them - standing, the build order,
 * the sentinel's checks, a front end's list. Its modules: the .plain files in its folder, the one `module:` in
 * config.turri.yaml names - wherever it is - and every module their base chains reach, found beside each or in a
 * `template/` folder there. Its import modules: those among its .plain files, those in its `template/` folder, and every
 * file of the project a module imports. A test plain file is neither, nor is a .plain file in a folder of the project
 * that none of these names: turri does not build it.
 */
export function projectSources(projectDir: string): ProjectSources;
// :Project:
// func-id: [resolve-build-chain, discover-project-sources, order-project-modules, trace-importers]
/** A project's modules, sorted - `projectSources`' - what standing, the build order and the sentinel read. */
export function projectPlainFiles(projectDir: string): string[];
// defaults: options={}
// :Project:
// func-id: [resolve-build-chain, discover-project-sources, order-project-modules, trace-importers]
/**
 * A project's .plain files in the order they are built: each after every base module of its chain, as its base chain has
 * them (`resolveBaseChain`) - taken in the order given, by name without `files`, each brought in after its base
 * modules. A module whose chain does not resolve - it does not parse, a base module is not there, a cycle - goes
 * after what its front matter names under `base:`, as far as those are found. `files`, absolute or from the project: the
 * ones to order, every other module of a chain left out; without it, the project's modules (`projectSources`).
 */
export function baseOrder(projectDir: string, options?: {
    files?: string[];
}): string[];
// :Project:
// func-id: [resolve-build-chain, discover-project-sources, order-project-modules, trace-importers]
/**
 * Whether a .plain file is an import module - one a .plain file imports, or one kept in a `template/` folder - rather than
 * a module of its own. It is no codebase: its reqs and definitions are built in the modules that import it.
 */
export function isImportModule(plainFile: string): boolean;
// :Project:
// func-id: [resolve-build-chain, discover-project-sources, order-project-modules, trace-importers]
/** The modules of their own that import an import module, through any import modules between. */
export function importingModules(plainFile: string): string[];
}

// src/project/test-plain-files.ts
// SDK: all exported declarations
declare module "src/project/test-plain-files.ts" {
// :Project:
// func-id: [locate-scenario-files, guard-module-inputs]
/** A module's test plain files: every .plain file under `<test-dir>/<module>/`, sorted, as absolute paths. */
export function testPlainFilesOf(plainFile: string): string[];
// :Project:
// func-id: [locate-scenario-files, guard-module-inputs]
/** The modules of a project, by name - its modules and its import modules (`projectSources`), a module's name winning. */
export function projectModules(projectDir: string): Map<string, string>;
// :Project:
// func-id: [locate-scenario-files, guard-module-inputs]
/** What a path under a project's test folder is: the test folder itself, or a module's folder or file in it. */
export interface TestPlace {
    projectDir: string;
    testDir: string;
    /** The module whose folder it is in - `tests/<module>/...` - when it is in one. */
    folderModule?: string;
    /** For a file: the `module:` and `func_id:` it names. */
    module?: string;
    funcId?: string;
    directory: boolean;
}
// :Project:
// func-id: [locate-scenario-files, guard-module-inputs]
/**
 * Where a path is, when it is a test plain file - under the project's test folder, or a .plain file whose frontmatter
 * binds it with `module:` and `func_id:` - or the test folder, or a folder in it. Undefined for anything else.
 */
export function testPlaceOf(path: string): TestPlace | undefined;
// :Project:
// func-id: [locate-scenario-files, guard-module-inputs]
/**
 * Why a tool refuses a path in place of a module: it is a test plain file - naming its module and the functional
 * spec it binds to - or a test folder. Undefined for a path that is not one.
 */
export function testPlainFileRefusal(path: string): string | undefined;
// :Project:
// func-id: [locate-scenario-files, guard-module-inputs]
/** Refuse a path that is a test plain file or a test folder, as every tool that takes a module does. */
export function refuseTestPlainFile(path: string): void;
// :Project:
// func-id: [locate-scenario-files, guard-module-inputs]
/** Every test plain file in the project's and its modules' configured roots, once, with any placement error. */
export function projectTestFiles(projectDir: string): Array<{
    path: string;
    file: string;
    testDir: string;
    module?: string;
    problem?: string;
}>;
// :Project:
// func-id: [locate-scenario-files, guard-module-inputs]
/** The module a test plain file belongs to, by its folder, and that module's .plain file when the project has one. */
export function moduleOfTestPlainFile(path: string): {
    module: string;
    plainFile: string | undefined;
} | undefined;
}

// src/project/test-script-files.ts
// SDK: all exported declarations
declare module "src/project/test-script-files.ts" {
// :Project:
// func-id: [classify-testing-scripts, discover-testing-scripts, require-testing-scripts]
/**
 * Finding a project's testing scripts (`run_unittests_*.sh`, `run_conformance_tests_*.sh`, `prepare_environment_*.sh`)
 * and checking toolchains on this machine's PATH - pure project and filesystem discovery, kept apart from running them.
 */
export type ScriptKind = "unit" | "conformance";
// :Project:
// func-id: [classify-testing-scripts, discover-testing-scripts, require-testing-scripts]
export interface TestScripts {
    /** `run_unittests_<lang>.sh <build>` */
    unit?: string;
    /** `run_conformance_tests_<lang>.sh <build> <conformance tests>` - the whole suite, at once. */
    conformance?: string;
    /**
     * `prepare_environment_<lang>.sh <build>` - optional: run on the build before every run of the
     * conformance testing script, which runs only once it passes. turri writes none; unattended, the script repair may fix one a pulse failed on (script-repair.ts).
     */
    prepare?: string;
    /** Why a script was not found where one was looked for: a name in config.turri.yaml, two in a folder. */
    notes?: Partial<Record<ScriptKind | "prepare", string>>;
    /** Conformance was turned off: the conformance testing script is not run, found or not. */
    conformanceOff?: boolean;
    /** What the config has them run on: the code in place (the default, unset), or a fresh copy of the code. */
    runOn?: "copy" | "in-place";
}
// :Project:
// func-id: [classify-testing-scripts, discover-testing-scripts, require-testing-scripts]
/**
 * The scripts, with the conformance testing script set aside because conformance was turned
 * off: no conformance tests are written or run - not even those already in the codebase - and
 * no agent is shown it.
 */
export function withoutConformance(scripts: TestScripts): TestScripts;
// :Project:
// func-id: [classify-testing-scripts, discover-testing-scripts, require-testing-scripts]
export function scriptKind(name: string): ScriptKind | undefined;
// :Project:
// func-id: [classify-testing-scripts, discover-testing-scripts, require-testing-scripts]
/** The name the prepare script has: `prepare_environment_<lang>.sh`. */
export const PREPARE_NAME: RegExp;
// :Project:
// func-id: [classify-testing-scripts, discover-testing-scripts, require-testing-scripts]
/** Whether a file is named as a testing script is - unit, conformance or prepare: none by another name is ever run. */
export function isTestingScriptName(path: string): boolean;
// :Project:
// func-id: [classify-testing-scripts, discover-testing-scripts, require-testing-scripts]
export const SCRIPTS_DIR = "test_scripts";
// :Project:
// func-id: [classify-testing-scripts, discover-testing-scripts, require-testing-scripts]
/**
 * The project a build belongs to: the folder that holds its plain_modules. A build folder
 * elsewhere belongs to the folder of its memento.
 */
export function projectRootFor(plainFile: string, buildDir: string): string;
// :Project:
// func-id: [classify-testing-scripts, discover-testing-scripts, require-testing-scripts]
export function findTestScripts(root: string, plainFile?: string, _buildDir?: string): TestScripts;
// :Project:
// func-id: [classify-testing-scripts, discover-testing-scripts, require-testing-scripts]
export const STATIC_CHECKS_FAILED = 80;
// :Project:
// func-id: [classify-testing-scripts, discover-testing-scripts, require-testing-scripts]
/** Whether a failed run of a testing script failed on its static checks alone: the tests passed. */
export function staticChecksOnly(run: {
    exitCode: number;
    timedOut?: boolean;
}): boolean;
// :Project:
// func-id: [classify-testing-scripts, discover-testing-scripts, require-testing-scripts]
/** The skill that writes a testing script of a kind, and what the script is called in words. */
export function testingScriptSkill(kind: ScriptKind): {
    skill: string;
    what: string;
};
// :Project:
// func-id: [classify-testing-scripts, discover-testing-scripts, require-testing-scripts]
/** The kind of testing script a skill writes, by its name - one that writes none, undefined. */
export function scriptKindOfSkill(skill: string): ScriptKind | undefined;
// :Project:
// func-id: [classify-testing-scripts, discover-testing-scripts, require-testing-scripts]
/** Raised before a build starts when the script that would decide it is done is missing. */
export class MissingTestScriptError extends Error {
    readonly moduleName: string;
    readonly kind: ScriptKind;
    constructor(moduleName: string, kind: ScriptKind, note?: string);
}
// :Project:
// func-id: [classify-testing-scripts, discover-testing-scripts, require-testing-scripts]
/** The scripts a build needs, or the error that stops it before it starts. */
export function requireTestScripts(moduleName: string, scripts: TestScripts, needs: {
    conformance: boolean;
}): asserts scripts is TestScripts & {
    unit: string;
};
}

// src/project/testing-steps.ts
// SDK: all exported declarations
declare module "src/project/testing-steps.ts" {
import { type MarshalledPlainSource } from "src/plain/index.ts";
// :Project:
// func-id: [plan-scenarios, diagnose-testing-gaps]
/**
 * The steps of adding tests to a module, and the one it skipped. Nothing about testing exists until the person asks
 * for it; then, in order: its test reqs - the stack's conformance template, or its own - the conformance testing script
 * for it, and the scenarios in its test plain files. A module whose functional specs have scenarios but which
 * skipped one of the first two has its conformance pulses refused - by the work loop and by `conform` alike - and
 * `parse` and the map say what is missing. A module with no scenarios skipped nothing: it is not tested.
 */
/** A step of adding tests to a module, in the order they are taken. */
export type TestingStep = "test reqs" | "conformance testing script" | "scenarios";
// :Project:
// func-id: [plan-scenarios, diagnose-testing-gaps]
export interface TestingGap {
    /** The first step skipped. */
    step: "test reqs" | "conformance testing script";
    /** Every step still to take, in their order: the first one skipped and those after it. */
    steps: TestingStep[];
    /** What is missing, and the next step - a refusal's, a warning's and the loop's why. */
    text: string;
    /** In a few words, for the map's row. */
    short: string;
}
// :Project:
// func-id: [plan-scenarios, diagnose-testing-gaps]
/**
 * The standard library's conformance template for a module's stack, `stdlib/<kind>/conformance/<stack>`, when the module
 * imports a stack template that has one - nothing otherwise.
 */
export function conformanceTemplateOf(plainFile: string): string | undefined;
// :Project:
// func-id: [plan-scenarios, diagnose-testing-gaps]
/**
 * The conformance testing script a module's tests would run with, looked for with its config - the one pinned, else the
 * one `configModuleFor` gives it - or nothing, with why when there is a why.
 */
export function conformanceScriptOf(plainFile: string, buildDir?: string): {
    script?: string;
    note?: string;
};
// :Project:
// func-id: [plan-scenarios, diagnose-testing-gaps]
/**
 * The step of adding tests a module skipped, when its functional specs have scenarios: no test reqs - its own or
 * imported - or no conformance testing script. `tree` is what its conformance tests would be written from:
 * the codebase's memento, the module's own sections with its imports in, and the functional specs it inherits. The script
 * is looked for with the module's config - the one pinned, else the one `configModuleFor` gives it.
 */
export function testingGap(input: {
    moduleName: string;
    plainFile: string;
    tree: MarshalledPlainSource;
    buildDir?: string;
}): TestingGap | undefined;
// :Project:
// func-id: [plan-scenarios, diagnose-testing-gaps]
/**
 * The steps of adding tests a module still has to take before it has anything to test - in their order: its test reqs,
 * its conformance testing script, the scenarios - from the first one missing. What is said when conform
 * finds no scenarios: the whole way there, not the last step alone.
 */
export function stepsToScenarios(input: {
    moduleName: string;
    plainFile: string;
    tree: MarshalledPlainSource;
    buildDir?: string;
}): {
    steps: TestingStep[];
    text: string;
};
}
