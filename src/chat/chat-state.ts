import { dirname, resolve } from "node:path";
import type { AgentSession, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { applyBedrockRegion, describeResolution, resolveModel } from "../models/index.ts";
import { CAPTURE_MESSAGE, isChatEntryOf, type ChatMessageMap } from "./chat-entries.ts";
import type { TurriCore, TurriHost } from "./chat-contracts.ts";
import {
  CONFIG_FILE,
  configForPlainFile,
  configModuleOf,
  configOverrides,
  isWithin,
  formatModelChoice,
  projectDirOf,
  projectModels,
  readProjectConfig,
  parseModelChoice,
} from "../project/index.ts";
import type { SessionLaunches } from "../launch/index.ts";
import { createWorkLoop, type Job, type JobRegistry, type WorkLoop } from "../pulses/index.ts";

/** The host each session's jobs report to. */
export const hosts = new WeakMap<JobRegistry, TurriHost>();

/** The one work loop of a conversation's jobs: every tool that builds brings its modules up through it. */
export const workLoops = new WeakMap<JobRegistry, { loop: WorkLoop; from: { ctx: ExtensionContext | undefined } }>();

/** A session's launches, by its jobs: the launch track every chat's launch tool and every pulse's launch share. */
export const sessionLaunches = new WeakMap<JobRegistry, SessionLaunches>();

/** The capture this session was opened after, in the project it wrote, by its jobs. */
export const projectHooks = new WeakMap<JobRegistry, { captured?: { summary: string } }>();

/** The skills running in the background, by project and skill - one at a time each, whichever chat started it - with what stops them. */
export const backgroundSkillRuns = new Map<string, AbortController>();
/** The .plain file each run in `backgroundSkillRuns` is for. */
export const backgroundSkillFor = new Map<string, string | undefined>();
/** The runs for other modules waiting their turn, by project and skill: each started as the one before it ends, or dropped as turri quits. */
export const backgroundSkillQueue = new Map<string, Array<{ plainFile: string; start: () => void; drop: () => void }>>();

/** Every model a job ran on in this session. */
const jobModels = new Set<string>();

let lastChatModel: string | undefined;

export function configOf(plainFile?: string) {
  return plainFile !== undefined ? configForPlainFile(resolve(process.cwd(), plainFile)) : readProjectConfig(process.cwd(), configModuleOf(process.cwd()));
}

export function conversationModel(ctx: ExtensionContext, override?: string): string | undefined {
  if (override !== undefined) return override;
  return ctx.model ? `${ctx.model.provider}/${ctx.model.id}` : undefined;
}

export function chatModelOf(ctx: ExtensionContext): string | undefined {
  try {
    const now = conversationModel(ctx);
    lastChatModel = now ?? lastChatModel;
    return now;
  } catch {
    return lastChatModel;
  }
}

export function launchModel(ctx: ExtensionContext | undefined, plainFile: string): string | undefined {
  try {
    if (ctx !== undefined) return projectModel(ctx, plainFile) ?? chatModelOf(ctx);
  } catch {
    /* a name the chat cannot resolve: the config's, as it is */
  }
  return formatModelChoice(projectModels(configForPlainFile(plainFile)).coding);
}

export function codingModelDefault(plainFile?: string): { named: string; from: string } | undefined {
  const named = formatModelChoice(projectModels(configOf(plainFile)).coding);
  if (named === undefined) return undefined;
  const given = formatModelChoice(configOverrides(plainFile !== undefined ? dirname(resolve(process.cwd(), plainFile)) : process.cwd()).codingModel);
  return { named, from: given === named ? "the coding model this session was opened with" : CONFIG_FILE };
}

export function projectModel(ctx: ExtensionContext, plainFile?: string): string | undefined {
  const given = codingModelDefault(plainFile);
  if (given === undefined) return undefined;
  const { model, thinking } = parseModelChoice(given.named);
  if (model === undefined) return formatModelChoice({ thinking });
  const resolved = resolveModel(model, ctx.modelRegistry);
  if (!resolved.ok) {
    throw new Error(`${given.from} names the coding model "${model}", which cannot be used here.\n\n${describeResolution(resolved)}`);
  }
  return formatModelChoice({ model: resolved.model, thinking });
}

export function jobModel(ctx: ExtensionContext, named?: string, plainFile?: string): string | undefined {
  const model = jobModelOf(ctx, named, plainFile);
  if (model !== undefined) jobModels.add(model);
  applyBedrockRegion(plainFile !== undefined ? projectDirOf(plainFile) : process.cwd(), { also: [...jobModels] });
  return model;
}

function jobModelOf(ctx: ExtensionContext, named?: string, plainFile?: string): string | undefined {
  if (named !== undefined && named.trim() !== "") {
    const resolved = resolveModel(named, ctx.modelRegistry);
    if (!resolved.ok) throw new Error(describeResolution(resolved));
    return resolved.model;
  }
  return projectModel(ctx, plainFile) ?? chatModelOf(ctx);
}

export function workLoopFor(jobs: JobRegistry, cwd: string, ctx?: ExtensionContext): WorkLoop {
  let shared = workLoops.get(jobs);
  if (shared === undefined) {
    const from: { ctx: ExtensionContext | undefined } = { ctx };
    const loop = createWorkLoop({
      registry: jobs,
      cwd,
      modelFor: (plainFile) => (from.ctx !== undefined ? (projectModel(from.ctx, plainFile) ?? chatModelOf(from.ctx)) : codingModelDefault(plainFile)?.named),
      plannerModel: (plainFile) => (from.ctx !== undefined ? chatModelOf(from.ctx) : formatModelChoice(projectModels(configOf(plainFile)).harness)),
      landed: (input) => sessionLaunches.get(jobs)?.landed(input),
    });
    shared = { loop, from };
    workLoops.set(jobs, shared);
  }
  if (ctx !== undefined) shared.from.ctx = ctx;
  return shared.loop;
}

export function sessionLoop(session: TurriCore): WorkLoop {
  const known = workLoops.get(session.jobs)?.loop;
  if (known !== undefined) return known;
  const live: AgentSession | undefined =
    session.shownChat()?.session ??
    session
      .chats()
      .map((info) => session.session(info.id))
      .find((found) => found !== undefined);
  return workLoopFor(session.jobs, session.cwd, live?.extensionRunner.createContext());
}

export function shownJobs(jobs: JobRegistry): Job[] {
  return [...(workLoops.get(jobs)?.loop.planned() ?? []), ...jobs.list()];
}

export function plannedLoop(jobs: JobRegistry): WorkLoop | undefined {
  return workLoops.get(jobs)?.loop;
}

export function sessionLaunchesOf(jobs: JobRegistry): SessionLaunches | undefined {
  return sessionLaunches.get(jobs);
}

export function captureOf(ctx: ExtensionContext, unfinishedOnly = false): ChatMessageMap[typeof CAPTURE_MESSAGE] | undefined {
  const entries = ctx.sessionManager.getBranch();
  for (let at = entries.length - 1; at >= 0; at -= 1) {
    const entry = entries[at]!;
    if (isChatEntryOf(entry, CAPTURE_MESSAGE)) return entry.details;
    if (unfinishedOnly && entry.type === "message" && entry.message.role === "toolResult" && entry.message.toolName === "submit_capture") {
      const details = entry.message.details as { report?: string } | undefined;
      if (!entry.message.isError && details?.report) return undefined;
    }
  }
  return undefined;
}

export function capturingInto(ctx: ExtensionContext): string | undefined {
  return captureOf(ctx)?.plainDir;
}

export function skillCwd(cwd: string, plainFile: string | undefined): string {
  if (plainFile === undefined) return cwd;
  const project = projectDirOf(plainFile);
  return isWithin(cwd, project) ? cwd : project;
}
