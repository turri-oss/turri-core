import { defineTool, type ExtensionAPI, type ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { basename, isAbsolute, join, relative, resolve } from "node:path";
import { applyBedrockRegion, describeResolution, resolveModel } from "../models/index.ts";
import {
  CONFIG_FILE,
  configOverrides,
  currentValue,
  dotenvFiles,
  dropConfigOverride,
  EFFECT_TEXT,
  globalConfigDir,
  LEGACY_CONFIG_FILE,
  formatModelChoice,
  moduleConfigFile,
  moduleConfigsOf,
  overriddenBy,
  parseValue,
  pathOptions,
  readConfigText,
  readGlobalConfigText,
  readModuleConfigText,
  settingOf,
  settings,
  settingTakes,
  shownGlobalConfigFile,
  shownValue,
  parseModelChoice,
  THINKING_LEVELS,
  TurriError,
  usesLegacyConfig,
  writeGlobalSetting,
  writeSetting,
  type Setting,
} from "../project/index.ts";
import { PACKAGE_ROOT } from "../system/index.ts";
import { loadRules } from "../prompts/index.ts";

/**
 * `/settings`: every setting of the project's config.turri.yaml from the chat - `/settings` alone lists them,
 * `/settings review` asks for review's value, `/settings review false` sets it. Each is written into the file
 * and takes effect as it says - now, at your next message, at the next pulse - never only once turri starts again:
 * what turri fixes at its start is changed live here (live). It takes pi's own /settings over (pi-settings.ts), whose
 * menu is its last entry.
 *
 * The chat's `settings` tool reads them and changes them as the person asks - into config.turri.yaml, or a module's
 * own config.turri.<module>.yaml - a model checked as it is written, by the name the person said. What is the person's
 * alone (`personOnly`) it refuses, and points to /settings.
 */

/** What a change does to turri as it runs, beside the file: each says what it did, or nothing. */
export interface LiveHooks {
  /** The chat's model is now this - provider/id:thinking - or, undefined, no longer set in the file. */
  chatModel(modelId: string | undefined, ctx: ExtensionContext): Promise<string | undefined>;
  /** How many pulses run at once: the number, or the machine's default. */
  parallelJobs(count: number | undefined): string | undefined;
  /** harness-model changed: every chat of the person's put on it. */
  harnessChanged?(): Promise<void>;
}

/** What a written setting changes as turri runs, outside any chat: the session's. */
export interface WriteHooks {
  /** The chat that changed it switches to its model - provider/id:thinking - or, undefined, no longer set in the file. */
  chatModel?(modelId: string | undefined): Promise<string | undefined>;
  /** harness-model changed: every chat of the person's put on it, not only the one that changed it. */
  harnessChanged?(): Promise<void>;
  /** How many pulses run at once: the number, or the machine's default. */
  parallelJobs(count: number | undefined): string | undefined;
}

const globalRefusal = (setting: Setting): string | undefined =>
  setting.key === "module"
    ? `module is a project's alone: a global one in ${shownGlobalConfigFile()} is never read. Set it for a project with /settings module.`
    : undefined;

/**
 * Write a setting - or unset it, `value` undefined - into config.turri.yaml, `module`'s own file, or (`options.global`)
 * the person's ~/.turri/config.turri.yaml, and change live what turri fixed at its start: the AWS region a Bedrock model
 * needs, a model the session was opened with giving way to the file's, the chat's model, how many pulses run at once.
 * Says what it did and when it takes effect. `chatModelChoice`: the chat's model as the file has it now.
 */
export async function changeSetting(
  cwd: string,
  setting: Setting,
  value: unknown,
  module: string | undefined,
  hooks: WriteHooks & { chatModelChoice?: () => string | undefined },
  options: { global?: boolean } = {},
): Promise<{ file: string; said: string }> {
  const global = options.global === true;
  if (global && module !== undefined) throw new TurriError("refused", "module and global cannot be given together: a module's config file is a project's.");
  const refused = global ? globalRefusal(setting) : undefined;
  if (refused !== undefined) throw new TurriError("refused", refused);
  // The first setting written where the project is still read from config.yaml: copied to config.turri.yaml first.
  const adopting = !global && usesLegacyConfig(cwd);
  const sameAsGlobal = resolve(cwd) === resolve(globalConfigDir());
  const projectText = global && !sameAsGlobal ? readConfigText(cwd) : "";
  const projectWins: Record<string, string> = { "harness-model": "models.chat", "coding-model": "models.coding" };
  const projectOverrides =
    global &&
    !sameAsGlobal &&
    (currentValue(projectText, setting.key) !== undefined ||
      (projectWins[setting.key] !== undefined && currentValue(projectText, projectWins[setting.key]!) !== undefined));
  const text = global ? writeGlobalSetting(setting.key, value) : writeSetting(cwd, setting.key, value, module);
  const file = global ? shownGlobalConfigFile() : module !== undefined ? moduleConfigFile(module) : CONFIG_FILE;
  const notes: string[] = [];
  // A model changed: the AWS region its Bedrock models need is worked out again - set, moved or taken back by turri.
  if (setting.key.endsWith("-model") || setting.key.startsWith("models.")) applyBedrockRegion(cwd);
  // What turri fixed at its start, changed now: a model the session was opened with gives way to the file's.
  if ((setting.key === "harness-model" || setting.key === "models.chat") && !projectOverrides) {
    const gave = givenWay(cwd, "harnessModel", "the harness model");
    if (gave !== undefined) notes.push(gave);
    const said = await hooks.chatModel?.(hooks.chatModelChoice?.());
    if (said !== undefined) notes.push(said);
    await hooks.harnessChanged?.();
  }
  if ((setting.key === "coding-model" || setting.key === "models.coding" || setting.key === "models.default") && !projectOverrides) {
    const gave = givenWay(cwd, "codingModel", "the coding model");
    if (gave !== undefined) notes.push(gave);
  }
  if (!projectOverrides) releaseOverride(cwd, setting.key, module);
  if (setting.key === "parallel-jobs" && !projectOverrides) {
    const said = hooks.parallelJobs(typeof value === "number" ? value : undefined);
    if (said !== undefined) notes.push(said);
  }
  if (adopting)
    notes.push(`${LEGACY_CONFIG_FILE} was copied to ${CONFIG_FILE} first - turri reads its own file from now on, and leaves ${LEGACY_CONFIG_FILE} as it is.`);
  if (module !== undefined) notes.push(`It holds for ${module}.plain and every module built on it that has no file of its own, over ${CONFIG_FILE}.`);
  notes.push(...overriddenBy(cwd, text, setting, module, { global }));
  const what =
    value === undefined ? `${setting.key} unset - ${module !== undefined ? `${CONFIG_FILE}'s holds` : setting.unset}` : `${setting.key}: ${shownValue(value)}`;
  return { file, said: [`${what} - written to ${file}, ${EFFECT_TEXT[setting.effect]}.`, ...notes].join("\n") };
}

function releaseOverride(cwd: string, key: string, module?: string): void {
  if (key === "capture-conformance") dropConfigOverride(cwd, "captureConformance");
  if (key === "pulse-mode") dropConfigOverride(cwd, "pulseMode");
  // A module edit must not change the profile or review policy of every other module.
  if (key === "experimental.minimal" && module === undefined) dropConfigOverride(cwd, "experimental", "minimal");
  if (key === "experimental.agent-testing" && module === undefined) dropConfigOverride(cwd, "experimental", "agentTesting");
  if (key === "experimental.memento-search" && module === undefined) dropConfigOverride(cwd, "experimental", "mementoSearch");
  if (key === "review" && module === undefined) dropConfigOverride(cwd, "review");
}

/** A model this session was opened with, given way to the file's: said, or nothing when there was none. */
export function givenWay(cwd: string, which: "codingModel" | "harnessModel", what: string): string | undefined {
  const given = formatModelChoice(configOverrides(cwd)[which]);
  if (given === undefined) return undefined;
  dropConfigOverride(cwd, which);
  return `Chosen this session, and given way to the config: ${what} this session was opened with, ${given}.`;
}

/**
 * A setting's value as a front end gives it - typed, not typed in - checked as /settings checks what is typed: what to
 * write, undefined to unset it. `known`: whether a model can be reached here. One it cannot take throws `refused`.
 */
export function givenValue(cwd: string, setting: Setting, value: unknown, known?: (model: string) => boolean): unknown {
  if (value === undefined || value === null) return undefined;
  if (setting.kind === "list") {
    if (!Array.isArray(value) || !value.every((item) => typeof item === "string"))
      throw new TurriError("refused", `${setting.key} takes ${settingTakes(setting)}.`);
    const unknown = setting.options !== undefined && setting.options.length > 0 ? value.filter((item) => !setting.options!.includes(item)) : [];
    if (unknown.length > 0) throw new TurriError("refused", `Not one of ${setting.key}'s: ${unknown.join(", ")}. It takes ${setting.options!.join(", ")}.`);
    return [...value];
  }
  const typed = String(value);
  const outside = outsideProject(cwd, setting, typed);
  if (outside !== undefined) throw new TurriError("refused", outside);
  const parsed = parseValue(setting, typed, known);
  if ("error" in parsed) throw new TurriError("refused", parsed.error);
  return "unset" in parsed ? undefined : parsed.value;
}

/** Why a path setting's value is refused: it is outside the project. Undefined for one inside, or another kind. */
function outsideProject(cwd: string, setting: Setting, typed: string): string | undefined {
  if (setting.kind !== "path" || /^(unset|default|none|-)$/i.test(typed.trim())) return undefined;
  const inside = relative(cwd, resolve(cwd, typed.trim()));
  return inside.startsWith("..") || isAbsolute(inside)
    ? `${setting.key} takes a path inside the project, from its root - ${typed.trim()} is outside it.`
    : undefined;
}

export interface SettingsOptions {
  /** The folder whose config.turri.yaml the chat reads. */
  cwd: string;
  /** The ***plain rules there are, by name - what rules-off takes. */
  rules: () => string[];
  /** The chat's model, provider/id:thinking, after a change - read as the file has it now. */
  chatModelChoice: () => string | undefined;
  live: LiveHooks;
  /** pi's own settings menu opened, where the screen has one: true once opened - absent, there is none. */
  openPiMenu?: () => boolean;
}

/** A completion of a command's argument, as pi's autocomplete takes it. */
interface AutocompleteItem {
  value: string;
  label: string;
  description?: string;
}

/** The option that unsets a setting, for a setting. */
const unsetOption = (setting: Setting) => `unset - ${setting.unset}`;
const TYPE_ANOTHER = "type another…";
const DONE = "done";
const ROLES_ENTRY = "models.<role> - each agent role's own model, thinking and turn limit…";
const PI_ENTRY = "pi's own settings - the theme, the editor, how the chat is shown…";

/** The models pi can reach here, signed in: provider/id - from a chat's context, the model registry the chats use. */
export function reachable(ctx: ExtensionContext | undefined): string[] {
  try {
    return (ctx?.modelRegistry.getAvailable() ?? []).map((model) => `${model.provider}/${model.id}`).sort();
  } catch {
    return [];
  }
}

/** How many values the terminal's autocomplete shows for a setting: a host reads them whole (`settingCandidates`). */
const COMPLETIONS_SHOWN = 40;

/**
 * Every value /settings offers for a setting after what is typed, in its order - "unset" left out, and uncapped: what
 * its completions show, the first of them, and what a host's settings list shows (host-session.ts `settingChoices`).
 * A model setting's are every model pi can reach, signed in - `models` - and after a colon, that model's thinking levels.
 */
export function settingCandidates(setting: Setting, typed: string, where: { cwd: string; models: () => string[] }): string[] {
  if (setting.kind === "model") {
    const models = where.models();
    const matching = models.filter((model) => model.startsWith(typed));
    const colon = typed.lastIndexOf(":");
    if (colon === -1 || (matching.length > 0 && !models.includes(typed.slice(0, colon)))) return matching;
    const levels = THINKING_LEVELS.map((level) => `${typed.slice(0, colon)}:${level}`).filter((candidate) => candidate.startsWith(typed));
    return [...new Set([...matching, ...levels])];
  }
  const candidates =
    setting.kind === "boolean"
      ? ["true", "false"]
      : setting.kind === "path"
        ? pathOptions(where.cwd, setting.key)
        : setting.key === "agent-env.files"
          ? dotenvFiles(where.cwd)
          : (setting.options ?? []);
  return candidates.filter((candidate) => candidate.startsWith(typed));
}

/** `/settings` arguments: whether `--global` was given (first or last), the setting's key, and the value typed after it. */
function parseSettingsArgs(args: string): { global: boolean; key: string; value: string } {
  let rest = args.trim();
  let global = false;
  if (/^--global(?:\s+|$)/i.test(rest)) {
    global = true;
    rest = rest.replace(/^--global(?:\s+|$)/i, "").trim();
  } else if (/(?:^|\s+)--global$/i.test(rest)) {
    global = true;
    rest = rest.replace(/(?:^|\s+)--global$/i, "").trim();
  }
  const space = rest.indexOf(" ");
  const key = space === -1 ? rest : rest.slice(0, space);
  const value = space === -1 ? "" : rest.slice(space + 1).trim();
  return { global, key, value };
}

/** The ***plain rules there are, by name - what rules-off takes, and its values. */
export function ruleNames(): string[] {
  return loadRules(join(PACKAGE_ROOT, "genome", "rules")).map((rule) => rule.name);
}

/** A setting's line in the list: its key, what it is now - or what it is unset - and what it does. */
function listLine(setting: Setting, text: string): string {
  const value = currentValue(text, setting.key);
  return `${setting.key}: ${value === undefined ? `(unset - ${setting.unset})` : shownValue(value)}`;
}

function settingsWriter(options: SettingsOptions) {
  const { cwd } = options;
  /** Write a setting - or unset it - and say what it did and when it takes effect. */
  const change = async (setting: Setting, value: unknown, ctx: ExtensionContext, module?: string, global = false): Promise<string> =>
    (
      await changeSetting(
        cwd,
        setting,
        value,
        module,
        {
          chatModel: (modelId) => options.live.chatModel(modelId, ctx),
          chatModelChoice: options.chatModelChoice,
          parallelJobs: options.live.parallelJobs,
          ...(options.live.harnessChanged !== undefined ? { harnessChanged: options.live.harnessChanged } : {}),
        },
        { global },
      )
    ).said;
  return change;
}

/** A tick marks a chosen item. Only done or unset commits the selection. */
async function askList(setting: Setting, choices: string[], now: unknown, title: string, ctx: ExtensionContext): Promise<string | undefined> {
  if (choices.length === 0) {
    const typed = await ctx.ui.input(`${title}\nType them, separated by commas - or unset.`, Array.isArray(now) ? now.join(", ") : "");
    return typed;
  }
  const chosen = new Set(Array.isArray(now) ? (now as unknown[]).map(String) : []);
  for (;;) {
    const offered = [DONE, ...choices.map((choice) => `${chosen.has(choice) ? "✓" : " "} ${choice}`), unsetOption(setting)];
    const picked = await ctx.ui.select(`${title}\nPick to turn one on or off, then done.`, offered);
    if (picked === undefined) return undefined;
    if (picked === unsetOption(setting)) return "unset";
    if (picked === DONE) break;
    const name = picked.slice(2);
    if (chosen.has(name)) chosen.delete(name);
    else chosen.add(name);
  }
  return chosen.size === 0 ? "unset" : [...chosen].join(", ");
}

async function askThinking(model: string | undefined, ctx: ExtensionContext): Promise<string | undefined> {
  // Typed with its level - provider/id:low - it is whole already.
  if (model === undefined || model === "unset" || parseModelChoice(model).thinking !== undefined) return model;
  const level = await ctx.ui.select(`${model} - how hard it thinks`, [...THINKING_LEVELS, "the role's own level"]);
  if (level === undefined) return undefined;
  return level === "the role's own level" ? model : `${model}:${level}`;
}

/** Ask for a setting's value, as its kind takes it: what is typed comes back, or nothing when the dialog is left. */
async function askValue(setting: Setting, ctx: ExtensionContext, cwd: string, global: boolean): Promise<string | undefined> {
  const text = global ? readGlobalConfigText() : readConfigText(cwd);
  const now = currentValue(text, setting.key);
  const title = `${setting.key}${global ? ` (${shownGlobalConfigFile()})` : ""} - ${setting.about}\nNow: ${now === undefined ? `unset - ${setting.unset}` : shownValue(now)}`;
  const pick = async (choices: string[], typed = true): Promise<string | undefined> => {
    const offered = [...choices, ...(typed ? [TYPE_ANOTHER] : []), unsetOption(setting)];
    const chosen = await ctx.ui.select(title, offered);
    if (chosen === undefined) return undefined;
    if (chosen === unsetOption(setting)) return "unset";
    if (chosen === TYPE_ANOTHER) return ctx.ui.input(title, setting.kind === "path" ? "path from the project root" : "value");
    return chosen;
  };
  switch (setting.kind) {
    case "boolean":
      return pick(["true", "false"], false);
    case "choice":
      return pick(setting.options ?? [], false);
    case "number":
      return pick(setting.options ?? []);
    case "path":
      return pick(pathOptions(cwd, setting.key));
    case "model":
      return askThinking(await pick(reachable(ctx)), ctx);
    case "list": {
      const choices = setting.key === "agent-env.files" ? dotenvFiles(cwd) : (setting.options ?? []);
      return askList(setting, choices, now, title, ctx);
    }
  }
}

/** Pick a setting from the list - the models of each role behind one entry, and pi's own settings last. */
async function askSetting(options: SettingsOptions, ctx: ExtensionContext, global: boolean): Promise<Setting | undefined> {
  const text = global ? readGlobalConfigText() : readConfigText(options.cwd);
  const all = settings(options.rules()).filter((setting) => !global || setting.key !== "module");
  const top = all.filter((setting) => !setting.key.startsWith("models."));
  const lines = [...top.map((setting) => listLine(setting, text)), ROLES_ENTRY, PI_ENTRY];
  const heading = global
    ? `/settings --global - your global ${shownGlobalConfigFile()}. Pick a setting to change:`
    : `/settings - the project's ${CONFIG_FILE}. Pick a setting to change:`;
  const chosen = await ctx.ui.select(heading, lines);
  if (chosen === undefined) return undefined;
  if (chosen === PI_ENTRY) {
    if (!(options.openPiMenu?.() ?? false)) ctx.ui.notify("pi's own settings open only where the app you use has them.", "info");
    return undefined;
  }
  if (chosen === ROLES_ENTRY) {
    const roles = all.filter((setting) => setting.key.startsWith("models."));
    const role = await ctx.ui.select(
      "Which role's model or turn limit?",
      roles.map((setting) => listLine(setting, text)),
    );
    return role === undefined ? undefined : roles.find((setting) => role.startsWith(`${setting.key}:`));
  }
  return top.find((setting) => chosen.startsWith(`${setting.key}:`));
}

function registerSentinel(pi: ExtensionAPI, cwd: string, apply: (setting: Setting, typed: string, ctx: ExtensionContext) => Promise<void>): void {
  // /sentinel: its one setting by its own name - asked before it first opens in a session, on without asking, or off.
  const sentinelChoices: Array<[word: string, value: string, about: string]> = [
    ["ask", "ask", "you are asked, with what it does, before it first opens in a session"],
    ["on", "true", "it opens with the first pulse that finishes, without asking"],
    ["off", "false", "no sentinel: each pulse is told to the chat that asked for it"],
  ];
  pi.registerCommand("sentinel", {
    description: "Whether the sentinel checks every finished pulse: ask first, on, or off",
    getArgumentCompletions: (prefix: string): AutocompleteItem[] | null => {
      const items = sentinelChoices.filter(([word]) => word.startsWith(prefix.trim().toLowerCase()));
      return items.length === 0 ? null : items.map(([word, , about]) => ({ value: word, label: word, description: about }));
    },
    handler: async (args, ctx) => {
      const setting = settingOf("sentinel")!;
      const typed = args.trim().toLowerCase();
      let word = typed;
      if (word === "") {
        if (!ctx.hasUI) return;
        const now = currentValue(readConfigText(cwd), setting.key);
        const lines = sentinelChoices.map(([choice, , about]) => `${choice} - ${about}`);
        const chosen = await ctx.ui.select(`/sentinel - now: ${now === undefined ? `unset - ${setting.unset}` : shownValue(now)}`, lines);
        if (chosen === undefined) return;
        word = chosen.slice(0, chosen.indexOf(" "));
      }
      const value = sentinelChoices.find(([choice]) => choice === word)?.[1] ?? word;
      await apply(setting, value, ctx);
    },
  });
}

function settingsCompletions(prefix: string, options: SettingsOptions, seen: ExtensionContext | undefined): AutocompleteItem[] | null {
  const all = settings(options.rules());
  const globalPrefix = /^--global\s+/i.exec(prefix);
  const rest = prefix.slice(globalPrefix?.[0].length ?? 0);
  const global = globalPrefix !== null;
  const flag = global ? "--global " : "";
  const space = rest.indexOf(" ");
  if (space === -1) {
    const word = rest.trim().toLowerCase();
    const items: AutocompleteItem[] = all
      .filter((setting) => (!global || setting.key !== "module") && setting.key.startsWith(word))
      .map((setting) => ({ value: `${flag}${setting.key} `, label: setting.key, description: setting.about }));
    if (!global && "--global".startsWith(word))
      items.push({ value: "--global ", label: "--global", description: `your global ${shownGlobalConfigFile()}, read under every project's` });
    return items.length === 0 ? null : items;
  }
  const setting = settingOf(rest.slice(0, space), options.rules());
  if (setting === undefined || (global && setting.key === "module")) return null;
  const typed = rest.slice(space + 1).trimStart();
  const candidates = settingCandidates(setting, typed, { cwd: options.cwd, models: () => reachable(seen) });
  if ("unset".startsWith(typed)) candidates.push("unset");
  return candidates.length === 0
    ? null
    : candidates.slice(0, COMPLETIONS_SHOWN).map((candidate) => ({ value: `${flag}${setting.key} ${candidate}`, label: candidate }));
}

function settingHint(key: string, all: Setting[], fallback: string): string {
  const word = key.toLowerCase();
  const near = all
    .filter((entry) => entry.key.includes(word))
    .slice(0, 5)
    .map((entry) => entry.key);
  return near.length > 0 ? `Did you mean ${near.join(", ")}?` : fallback;
}

export function registerSettings(pi: ExtensionAPI, options: SettingsOptions): void {
  const { cwd } = options;
  // The models for completions, which are given no context: the last one seen.
  let seen: ExtensionContext | undefined;
  pi.on("session_start", (_event, ctx) => {
    seen = ctx;
  });

  const change = settingsWriter(options);
  /** Set a setting to what was typed - or unset it - and say what it did and when it takes effect. */
  const apply = async (setting: Setting, typed: string, ctx: ExtensionContext, global = false): Promise<void> => {
    const models = reachable(ctx);
    const parsed = parseValue(setting, typed, models.length > 0 ? (model) => models.includes(model) : undefined);
    if ("error" in parsed) {
      ctx.ui.notify(parsed.error, "error");
      return;
    }
    ctx.ui.notify(await change(setting, "unset" in parsed ? undefined : parsed.value, ctx, undefined, global), "info");
  };

  registerSentinel(pi, cwd, apply);
  pi.registerCommand("settings", {
    description: `Change a setting of the project's ${CONFIG_FILE} (--global for your global ${shownGlobalConfigFile()}) - or pi's own, last in the list`,
    getArgumentCompletions: (prefix: string) => settingsCompletions(prefix, options, seen),
    handler: async (args, ctx) => {
      seen = ctx;
      const { global, key, value } = parseSettingsArgs(args);
      if (!ctx.hasUI && (key === "" || value === "")) return;
      const setting = key === "" ? await askSetting(options, ctx, global) : settingOf(key, options.rules());
      if (setting === undefined) {
        if (key !== "") {
          const all = settings(options.rules()).filter((entry) => !global || entry.key !== "module");
          const hint = settingHint(key, all, `/settings${global ? " --global" : ""} alone lists them.`);
          ctx.ui.notify(`No setting ${key}. ${hint}`, "error");
        }
        return;
      }
      const refused = global ? globalRefusal(setting) : undefined;
      if (refused !== undefined) {
        ctx.ui.notify(refused, "error");
        return;
      }
      const given = value !== "" ? value : await askValue(setting, ctx, cwd, global);
      if (given === undefined) return;
      await apply(setting, given, ctx, global);
    },
  });
  registerSettingsTool(pi, options, change);
}

function registerSettingsTool(pi: ExtensionAPI, options: SettingsOptions, change: ReturnType<typeof settingsWriter>): void {
  const { cwd } = options;
  pi.registerTool(
    defineTool({
      name: "settings",
      label: "Settings",
      description:
        `Read or change the project's settings: ${CONFIG_FILE}, and a module's own config.turri.<module>.yaml laid over it for ` +
        "that module and every module built on it that has no file of its own. With no key: every setting, what it is " +
        "and where it is set. With a key and no value: that setting, what it takes and what it is unset. With a value: " +
        "written, taking effect as it says - the coding model at the next pulse. A model may be given by its name as the " +
        "user said it; one that fits several, or none with credentials, comes back as a list - ask the user which. " +
        "Some settings are the user's alone and are refused: they change them with /settings. For one pulse on another " +
        "model, pass model to regenerate or conform instead.",
      promptSnippet: "read the project's settings, or change one when the user asks - the coding model among them",
      promptGuidelines: [
        'Change a setting only when the user asks for it - "regenerate with gpt 5.5 from now on" is coding-model - and say what it is now and when it takes effect.',
        "If settings returns several candidate models, ask the user which one, then call it again with the exact provider/model-id.",
        "A setting settings refuses is the user's to change: tell them why it matters and that /settings changes it - never edit the config files to get round it.",
      ],
      executionMode: "sequential",
      parameters: Type.Object({
        key: Type.Optional(
          Type.String({
            description: "The setting as the config file writes it - coding-model, models.coding, review, unittests-script. Omitted: every setting",
          }),
        ),
        value: Type.Optional(
          Type.String({
            description:
              "What to set it to: true or false, a number, one of its words, a path from the project root, a model as " +
              "provider/model-id - :thinking after it - or its name as the user said it, a list separated by commas; " +
              "unset to take it out. Omitted: what it is now",
          }),
        ),
        module: Type.Optional(
          Type.String({
            description: `The module - its .plain file, e.g. backend.plain - whose own config.turri.<module>.yaml to write. Omitted: ${CONFIG_FILE}, the whole project's`,
          }),
        ),
      }),
      async execute(_id, params, _signal, _onUpdate, ctx) {
        const reply = (text: string) => ({ content: [{ type: "text" as const, text }], details: {} });
        const module = params.module !== undefined && params.module.trim() !== "" ? basename(params.module.trim(), ".plain") : undefined;
        if (params.key === undefined || params.key.trim() === "") return reply(describeSettings(cwd, options.rules));
        const setting = settingOf(params.key, options.rules());
        if (setting === undefined) {
          const hint = settingHint(params.key.trim(), settings(options.rules()), "Call settings with no key for every one.");
          throw new Error(`No setting ${params.key}. ${hint}`);
        }
        if (params.value === undefined) return reply(describeSetting(cwd, setting));
        if (setting.personOnly === true) {
          throw new Error(
            `${setting.key} is the user's to change, not yours: ${setting.about}. Nothing was written. Tell them what it would change, ` +
              `and that /settings ${setting.key} changes it.`,
          );
        }
        if (module !== undefined && setting.projectOnly === true)
          throw new Error(`${setting.key} is the whole project's: it is set in ${CONFIG_FILE} alone, never in a module's file. Nothing was written.`);
        const value = writtenValue(setting, params.value, cwd, ctx);
        return reply(await change(setting, value, ctx, module));
      },
    }),
  );
}

/** What a setting is set to, read from what the chat gave: a model's name resolved, a path kept inside the project - or why not. */
function writtenValue(setting: Setting, given: string, cwd: string, ctx: ExtensionContext): unknown {
  let typed = given.trim();
  let resolvedModel: string | undefined;
  if (setting.kind === "model" && !/^(unset|default|none|-)$/i.test(typed)) {
    const colon = typed.lastIndexOf(":");
    const level = colon !== -1 && (THINKING_LEVELS as readonly string[]).includes(typed.slice(colon + 1)) ? typed.slice(colon + 1) : undefined;
    const name = level !== undefined ? typed.slice(0, colon) : typed;
    const resolved = resolveModel(name, ctx.modelRegistry);
    if (!resolved.ok) throw new Error(`Nothing was written.\n${describeResolution(resolved)}`);
    // The registry has resolved the whole id, including any provider-specific tag.
    resolvedModel = resolved.model;
    typed = `${resolvedModel}${level !== undefined ? `:${level}` : ""}`;
  }
  const outside = outsideProject(cwd, setting, typed);
  if (outside !== undefined) throw new Error(`${outside} Nothing was written.`);
  const parsed = parseValue(setting, typed, resolvedModel === undefined ? undefined : (model) => model === resolvedModel);
  if ("error" in parsed) throw new Error(`${parsed.error} Nothing was written.`);
  return "unset" in parsed ? undefined : parsed.value;
}

/** Every setting, as the chat is told them: what each is in config.turri.yaml, what each module's file sets over it. */
function describeSettings(cwd: string, rules: () => string[]): string {
  const text = readConfigText(cwd);
  const all = settings(rules());
  const lines = all
    .filter((setting) => !setting.key.startsWith("models.") || currentValue(text, setting.key) !== undefined)
    .map((setting) => `- ${listLine(setting, text)}${setting.personOnly === true ? " - the user's to change" : ""}`);
  const modules = moduleConfigsOf(cwd).map((module) => {
    const own = readModuleConfigText(cwd, module);
    const set = all
      .filter((setting) => currentValue(own, setting.key) !== undefined)
      .map((setting) => `${setting.key}: ${shownValue(currentValue(own, setting.key))}`);
    return `${moduleConfigFile(module)}, over it for ${module}.plain and the modules built on it: ${set.length > 0 ? set.join(", ") : "nothing"}`;
  });
  return [
    `${CONFIG_FILE}:`,
    ...lines,
    ...(modules.length > 0 ? ["", ...modules] : []),
    "",
    "models.<role> not listed are unset: each role takes default's, then coding-model's.",
  ].join("\n");
}

/** One setting, as the chat is told it: what it does, what it takes, what it is in each file. */
function describeSetting(cwd: string, setting: Setting): string {
  const now = currentValue(readConfigText(cwd), setting.key);
  const takes = settingTakes(setting);
  const modules =
    setting.projectOnly === true
      ? []
      : moduleConfigsOf(cwd).flatMap((module) => {
          const own = currentValue(readModuleConfigText(cwd, module), setting.key);
          return own !== undefined ? [`${moduleConfigFile(module)}: ${shownValue(own)}`] : [];
        });
  return [
    `${setting.key} - ${setting.about}.`,
    `Takes ${takes}; unset: ${setting.unset}.`,
    `${CONFIG_FILE}: ${now === undefined ? "unset" : shownValue(now)}${modules.length > 0 ? `; ${modules.join("; ")}` : ""}.`,
    ...(setting.personOnly === true ? ["The user's to change, with /settings - not yours."] : []),
    ...(setting.projectOnly === true ? [`The whole project's: set in ${CONFIG_FILE} alone.`] : []),
  ].join("\n");
}
