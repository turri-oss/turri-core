import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, posix, relative, resolve } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { appendChatEntry, BANNER_ENTRY } from "./chat-entries.ts";
import type { TurriCore, TurriHost } from "./chat-contracts.ts";
import { clientIdentity } from "../context/index.ts";
import { describeStdlib } from "../plain/index.ts";
import {
  AGENT_ROLES,
  CONFIG_FILE,
  configLines,
  defaultParallelJobs,
  findTestScripts,
  globalAgentsFile,
  hasProjectConfig,
  LEGACY_CONFIG_FILE,
  formatModelChoice,
  moduleConfigFileIn,
  moduleConfigsOf,
  projectConfigFile,
  projectModels,
  type ProjectConfig,
  type TestScripts,
  readConfigFile,
  readProjectConfig,
  roleModel,
  slashed,
  stackOnMachine,
  turnOnConformanceTests,
  withConfigModule,
} from "../project/index.ts";
import { loadRules, formatPrompt, formatRulesBlock, toolchainsBlock } from "../prompts/index.ts";
import { sandboxAvailable, sandboxSummary } from "../sandbox/index.ts";
import type { SkillCatalogue } from "../skills/index.ts";
import { PACKAGE_ROOT, readScript, scriptAgainstMachine } from "../system/index.ts";

export const ONE_FRAME_MS = 20;

/**
 * Who the conversation's agent is: turri, and what it does - first, so it speaks as turri, in the first person. Where
 * the person watches the work is the front end's surface, in its own words; without one, no view is named.
 */
export function conversationIdentity(surface?: string): string {
  const text = surface?.trim() ?? "";
  return formatPrompt("chat/identity", { hosted: text !== "", surface: text });
}

/** turri as the terminal runs it. */
export const TURRI_IDENTITY = conversationIdentity();

/** Starting a project from the conversation without a skill. */
export const NEW_PROJECT = formatPrompt("chat/new-project", { agentTesting: false });

/** Hint to use `/capture` for bringing an existing codebase under ***plain. */
export const CAPTURE_HINT = formatPrompt("chat/new-project-capture");

export function conversationSystemPrompt(base: string, host: TurriHost, blocks: string[], chat: string): string {
  const prompt = [base, ...blocks].filter((part) => part !== "").join("\n\n");
  return host.systemPrompt !== undefined ? host.systemPrompt(prompt, chat) : prompt;
}

export function withGlobalAgents(options: { contextFiles?: Array<{ path: string; content: string }> }): void {
  const path = globalAgentsFile();
  let content: string;
  try {
    content = readFileSync(path, "utf8").replace(/^\uFEFF/, "");
  } catch {
    return;
  }
  const files = options.contextFiles ?? [];
  if (files.some((file) => file.path === path)) return;
  options.contextFiles = [{ path, content }, ...files];
}

export function parallelJobs(cwd: string): number {
  return readProjectConfig(cwd).parallelJobs ?? defaultParallelJobs();
}

export function machineBlock(cwd: string, modules: ReturnType<typeof stackOnMachine> = stackOnMachine(cwd)): string {
  const wall = sandboxAvailable();
  const needing = modules.filter(({ needs }) => needs.length > 0);
  const scripts = readProjectConfig(cwd).experimental?.agentTesting ? {} : findTestScripts(cwd);
  const misfits = [scripts.unit, scripts.prepare, scripts.conformance].flatMap((script) => {
    if (script === undefined) return [];
    const text = readScript(script);
    const found = text !== undefined ? scriptAgainstMachine(text) : [];
    return found.length > 0 ? [`- ${slashed(relative(cwd, script))} does not fit this machine: it ${found.join("; ")} - the person's to fix.`] : [];
  });
  const needs = [
    ...needing.map(
      ({ module, needs, missing, older }) =>
        `- ${module}: its implementation reqs need ${needs.map((need) => `${need.toolchain}${need.version !== undefined ? ` ${need.version}` : ""} (${need.words.join(", ")})`).join(", ")}${
          missing.length > 0 || older.length > 0
            ? ` - this machine ${[
                ...(missing.length > 0 ? [`LACKS ${missing.map((need) => need.toolchain).join(", ")}`] : []),
                ...older.map((need) => `has ${need.toolchain} ${need.found}, OLDER than ${need.version}`),
              ].join(", and ")}`
            : " - this machine has them"
        }.`,
    ),
    ...misfits,
  ];
  return formatPrompt("chat/machine", {
    sandboxed: wall.kind !== "none",
    sandbox: wall.kind === "seatbelt" ? "Seatbelt" : "bubblewrap",
    why: wall.kind === "none" ? wall.why : "",
    hasFix: wall.kind === "none" && wall.fix !== undefined,
    fix: wall.kind === "none" ? (wall.fix ?? "") : "",
    hasNeeds: needs.length > 0,
    needs: needs.join("\n"),
    toolchains: toolchainsBlock(),
  });
}

export function machineNeeds(cwd: string, work: (cwd: string) => ReturnType<typeof stackOnMachine> = stackOnMachine) {
  let known: { stamp: string; modules: ReturnType<typeof stackOnMachine> } | undefined;
  const stamp = (): string => {
    try {
      return readdirSync(cwd)
        .filter((name) => name.endsWith(".plain"))
        .sort()
        .map((name) => `${name}\0${statSync(join(cwd, name)).mtimeMs}`)
        .join("\n");
    } catch {
      return "";
    }
  };
  const refresh = () => {
    const now = stamp();
    if (known?.stamp === now) return;
    known = { stamp: now, modules: work(cwd) };
  };
  return {
    now(): ReturnType<typeof stackOnMachine> {
      if (known === undefined) refresh();
      return known!.modules;
    },
    refreshSoon(): void {
      if (known === undefined) return;
      setTimeout(() => {
        try {
          refresh();
        } catch {
          // Told what was known last.
        }
      }, ONE_FRAME_MS);
    },
  };
}

/** A module names only the models it sets, shown with their inherited choices filled in. */
function configModels(config: ProjectConfig, own?: ProjectConfig) {
  const models = projectModels(config);
  const shown = (choice: typeof models.coding) => formatModelChoice(choice) ?? "";
  const roleModels = AGENT_ROLES.filter((role) => role !== "coding" && role !== "chat").flatMap((role) => {
    const named = roleModel(config, role);
    return named !== undefined && (own === undefined || own.models?.[role] !== undefined) ? [`- models: ${role}: ${shown(named)}`] : [];
  });
  return {
    showCoding:
      models.coding !== undefined &&
      (own === undefined || own.codingModel !== undefined || own.models?.coding !== undefined || own.models?.default !== undefined),
    coding: shown(models.coding),
    codingInherited: config.codingModel === undefined,
    showJudge: models.judge !== undefined && (own === undefined || own.judgeModel !== undefined),
    judge: shown(models.judge),
    judgeInherited: config.judgeModel === undefined,
    showHarness: models.harness !== undefined && own === undefined,
    harness: shown(models.harness),
    hasRoleModels: roleModels.length > 0,
    roleModels: roleModels.join("\n"),
  };
}

/** A module that sets models or a turn limit shows the whole effective set of limits. */
function configTurnLimits(config: ProjectConfig, own?: ProjectConfig) {
  const limits = AGENT_ROLES.flatMap((role) => (config.models?.[role]?.turnLimit !== undefined ? [`${role} ${config.models[role].turnLimit}s`] : []));
  const all = config.models?.default?.turnLimit ?? config.turnLimit;
  return {
    showLimits: (all !== undefined || limits.length > 0) && (own === undefined || own.turnLimit !== undefined || own.models !== undefined),
    hasAll: all !== undefined,
    all: String(all ?? ""),
    hasLimits: limits.length > 0,
    limits: limits.join(", "),
  };
}

function configSettings(
  root: string,
  config: ProjectConfig,
  scripts: TestScripts,
  file: { file: string; projectFile: string; here: boolean; folder: string; modulesDir: string; fileModule?: string; perModule?: boolean },
  own?: ProjectConfig,
): string {
  const ofProject = own === undefined;
  const models = configModels(config, own);
  const limits = configTurnLimits(config, own);
  return formatPrompt("chat/project-config-settings", {
    ofModule: !ofProject,
    ofProject,
    here: file.here,
    file: file.file,
    projectFile: file.projectFile,
    fileModule: file.fileModule ?? "",
    folder: file.folder,
    modulesDir: file.modulesDir,
    hasModule: config.module !== undefined && ofProject,
    module: config.module ?? "",
    hasWhere: !file.here,
    hasBuildInto: config.buildInto !== undefined && ofProject,
    buildInto: config.buildInto ?? "",
    hasCaptureFrom: config.captureFrom !== undefined && config.buildInto === undefined && ofProject,
    captureFrom: config.captureFrom ?? "",
    showReview: own === undefined || own.review !== undefined,
    review: config.review === true,
    reviewFalse: config.review === false,
    showCoding: models.showCoding,
    coding: models.coding,
    codingInherited: models.codingInherited,
    showJudge: models.showJudge,
    judge: models.judge,
    judgeInherited: models.judgeInherited,
    showHarness: models.showHarness,
    harness: models.harness,
    hasRoleModels: models.hasRoleModels,
    roleModels: models.roleModels,
    showLimits: limits.showLimits,
    hasAll: limits.hasAll,
    all: limits.all,
    hasLimits: limits.hasLimits,
    limits: limits.limits,
    perModule: file.perModule === true,
    agentTesting: config.experimental?.agentTesting === true,
    hasUnit: scripts.unit !== undefined,
    unit: scripts.unit !== undefined ? slashed(relative(root, scripts.unit)) : "",
    hasConformance: scripts.conformance !== undefined,
    conformance: scripts.conformance !== undefined ? slashed(relative(root, scripts.conformance)) : "",
    hasPrepare: scripts.prepare !== undefined,
    prepare: scripts.prepare !== undefined ? slashed(relative(root, scripts.prepare)) : "",
    showRunOn: own === undefined || own.testingScriptsRunOn !== undefined,
    copy: config.testingScriptsRunOn === "copy",
  });
}

export function projectConfigBlock(root: string): string {
  const projects = [
    ...(hasProjectConfig(root) ? [root] : []),
    ...readdirSync(root, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && !entry.name.startsWith(".") && entry.name !== "node_modules" && entry.name !== "plain_modules")
      .map((entry) => join(root, entry.name))
      .filter(hasProjectConfig),
  ];
  if (projects.length === 0) return "";

  const describe = (dir: string): string[] => {
    const modules = moduleConfigsOf(dir);
    const here = dir === root;
    const folder = here ? "" : `${slashed(relative(root, dir))}/`;
    const at = (name: string) => (here ? name : posix.join(slashed(relative(root, dir)), name));
    return [
      configSettings(
        root,
        readProjectConfig(dir),
        withConfigModule(undefined, () => findTestScripts(dir)),
        {
          perModule: modules.length > 0,
          file: at(projectConfigFile(dir)),
          projectFile: projectConfigFile(dir),
          here,
          folder,
          modulesDir: here ? "" : posix.join(slashed(relative(root, dir)), "plain_modules"),
        },
      ),
      ...modules.map((module) =>
        configSettings(
          root,
          readProjectConfig(dir, module),
          withConfigModule(module, () => findTestScripts(dir)),
          { file: at(moduleConfigFileIn(dir, module)), projectFile: projectConfigFile(dir), here, folder, modulesDir: "", fileModule: module },
          readConfigFile(join(dir, moduleConfigFileIn(dir, module))),
        ),
      ),
    ];
  };

  return formatPrompt("chat/project-config", {
    configFile: CONFIG_FILE,
    legacyFile: LEGACY_CONFIG_FILE,
    projects: projects.map((dir) => describe(dir).join("\n\n")).join("\n\n"),
  });
}

export function turnOnConformance(core: TurriCore, plainFile?: string): string {
  return turnOnConformanceTests(core.cwd, plainFile !== undefined && plainFile.trim() !== "" ? resolve(core.cwd, plainFile) : undefined);
}

export function chatRulesBlock(rules = loadRules(join(PACKAGE_ROOT, "genome", "rules"))): string {
  return formatRulesBlock(rules);
}

export function registerBranding(pi: ExtensionAPI, skills: SkillCatalogue) {
  pi.registerCommand("stdlib", {
    description: "List the ***plain standard library: the stacks a memento can import instead of writing its implementation reqs.",
    handler: async (_args, ctx) => {
      if (ctx.hasUI) ctx.ui.notify(describeStdlib(), "info");
    },
  });

  let bannered = false;
  pi.on("session_start", (_event, ctx) => {
    if (bannered) return;
    bannered = true;
    try {
      const identity = clientIdentity();
      appendChatEntry(pi, BANNER_ENTRY, {
        name: identity.name,
        version: identity.version ?? "0.0.0",
        ...(identity.git_commit !== null ? { commit: identity.git_commit.slice(0, 7) } : {}),
        changed: identity.git_dirty === true,
        pending: skills.pending.length,
        sandbox: sandboxSummary(),
        config: configLines(ctx.cwd),
      });
    } catch {
      // Branding is the least important thing here; never let it stop a session starting.
    }
  });
}
