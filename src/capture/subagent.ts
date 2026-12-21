import { ConcurrencyGate } from "../system/index.ts";
import { randomBytes, randomUUID } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, relative, resolve } from "node:path";
import { defineTool, type ExtensionContext, type ToolDefinition } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { ask, BEGIN, confinedTools, createExecutor, DEFAULT_TURN_LIMIT_MS, timeTurns } from "../agent/index.ts";
import {
  addAgentReport,
  currentChat,
  describeUsage,
  withActivity,
  type ActivitySink,
  type AgentTally,
  type TranscriptEntry,
  type UsageReport,
} from "../context/index.ts";
import { projectAgentsBlock, projectRootOf, readProjectConfig, roleTurnLimitMs, slashed, subagentAgentsFiles } from "../project/index.ts";
import { formatPrompt } from "../prompts/index.ts";
import { formatDuration } from "../pulses/index.ts";
import { copyCodebase } from "./inventory.ts";

/**
 * subagent: the chat's helpers. Each sub-agent runs on the chat's own model and thinking, with every ***plain rule, given a
 * task the chat writes for its part of a codebase, and returns what the task asks for: facts about the code, or - a
 * capture's writer - ***plain written into a folder the chat names. It reads the folders it is given, and writes only in
 * that folder - unless it is given a shell: then it works in a copy of the first, made for it in the temporary folder,
 * outside every project, and removed once it ends, where it installs and runs the code and its tests. The original is
 * never written. Its result comes back through submit_subagent_result, saved where the chat says. pi runs the calls of one
 * turn side by side, so several work at once - up to MAX_AT_ONCE, the rest waiting.
 */

/** How many sub-agents work at once, whichever chat started them: past it they wait for one to end. */
export const MAX_AT_ONCE = 8;

/** The least a turn of a sub-agent has, whatever the config's limit: reading or writing a large part takes a while. */
const SUBAGENT_TURN_MS = 10 * 60 * 1000;

/** How many times one that ended a turn without its result is told to go on. */
const NUDGES = 6;

export const SUBMIT_SUBAGENT_RESULT = "submit_subagent_result";

const MAX_SUBAGENT_ACTIVITY = 300;
const MAX_SUBAGENT_TRANSCRIPT = 200;

export type SubagentStatus = "queued" | "running" | "succeeded" | "failed" | "stopped";

export interface SubagentRun {
  id: string;
  /** Short name shown in the sub-agents panel: e.g. `slice-1`, `engine`. */
  name: string;
  /** The chat that started it, when started from one. */
  chat?: string;
  /** The model (and thinking level) it runs on. */
  model?: string;
  status: SubagentStatus;
  /** Monotonic creation order, for deterministic newest-first sorting. */
  sequence: number;
  queuedAt: number;
  /** When the sub-agent got a slot and began working (0 while queued). */
  startedAt: number;
  finishedAt?: number;
  /** Folders it reads, relative to the chat's folder. */
  folders: string[];
  /** Folder it writes in, relative to the chat's folder, when given. */
  writes?: string;
  /** Whether it runs in an isolated copy with a shell. */
  shell: boolean;
  /** File its result was saved to, relative to the chat's folder, when given. */
  resultFile?: string;
  /** The task prompt the chat gave it. */
  task: string;
  /** Tool calls and steps recorded as it ran - its trace. */
  activity: string[];
  /** What is happening right now, and since when. */
  now?: { label: string; since: number };
  /** Every model response it had, added up (tokens and dollar cost). */
  usage: UsageReport;
  /** Agent tally: turns, compactions, tokens, cost and model. */
  agents: AgentTally[];
  /** Bounded conversation transcript entries. */
  transcript: TranscriptEntry[];
  /** Why it failed or was stopped, when it did not succeed. */
  error?: string;
}

export interface SubagentRegistry {
  list(): SubagentRun[];
  get(id: string): SubagentRun | undefined;
  busy(): boolean;
  enqueue(input: {
    name: string;
    chat?: string;
    model?: string;
    folders: string[];
    writes?: string;
    shell: boolean;
    resultFile?: string;
    task: string;
  }): SubagentRun;
  start(id: string): void;
  setModel(id: string, model: string | undefined): void;
  recordActivity(id: string, line: string): void;
  sink(id: string, options?: { onActivity?(line: string): void; signal?: AbortSignal }): ActivitySink;
  finish(id: string, status: "succeeded" | "failed" | "stopped", error?: string): void;
}

export function createSubagentRegistry(options: { onChange?(subagent: SubagentRun, final: boolean): void } = {}): SubagentRegistry {
  const runs: SubagentRun[] = [];
  const byId = new Map<string, SubagentRun>();
  let sequence = 0;

  const notify = (run: SubagentRun, final = false) => {
    try {
      options.onChange?.(run, final);
    } catch {
      /* an observer's throw never interrupts a sub-agent */
    }
  };

  return {
    list: () => [...runs],
    get: (id) => byId.get(id),
    busy: () => runs.some((run) => run.status === "running" || run.status === "queued"),
    enqueue(input) {
      sequence += 1;
      const run: SubagentRun = {
        id: randomUUID().slice(0, 8),
        name: input.name,
        ...(input.chat !== undefined ? { chat: input.chat } : {}),
        ...(input.model !== undefined && input.model !== "" ? { model: input.model } : {}),
        status: "queued",
        sequence,
        queuedAt: Date.now(),
        startedAt: 0,
        folders: input.folders,
        ...(input.writes !== undefined ? { writes: input.writes } : {}),
        shell: input.shell,
        ...(input.resultFile !== undefined ? { resultFile: input.resultFile } : {}),
        task: input.task,
        activity: [],
        usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0 },
        agents: [],
        transcript: [],
      };
      runs.push(run);
      byId.set(run.id, run);
      notify(run, false);
      return run;
    },
    start(id) {
      const run = byId.get(id);
      if (run === undefined || run.status !== "queued") return;
      run.status = "running";
      run.startedAt = Date.now();
      notify(run, false);
    },
    setModel(id, model) {
      const run = byId.get(id);
      if (run === undefined || model === undefined || model === "" || run.model === model) return;
      run.model = model;
      notify(run, false);
    },
    recordActivity(id, line) {
      const run = byId.get(id);
      if (run === undefined) return;
      const trimmed = line.trim();
      if (trimmed === "") return;
      run.activity.push(trimmed);
      if (run.activity.length > MAX_SUBAGENT_ACTIVITY) run.activity.splice(0, run.activity.length - MAX_SUBAGENT_ACTIVITY);
      notify(run, false);
    },
    sink(id, sinkOptions = {}) {
      return {
        stage: () => {},
        activity: (line) => {
          const trimmed = line.trim();
          sinkOptions.onActivity?.(trimmed);
          const run = byId.get(id);
          if (run === undefined || trimmed === "") return;
          run.activity.push(trimmed);
          if (run.activity.length > MAX_SUBAGENT_ACTIVITY) run.activity.splice(0, run.activity.length - MAX_SUBAGENT_ACTIVITY);
          notify(run, false);
        },
        now: (label, nowOptions) => {
          const run = byId.get(id);
          if (run === undefined) return;
          if (label === undefined) run.now = undefined;
          else run.now = { label, since: nowOptions?.keepSince === true && run.now !== undefined ? run.now.since : Date.now() };
          notify(run, false);
        },
        usage: (spent) => {
          const run = byId.get(id);
          if (run === undefined) return;
          run.usage = {
            input: run.usage.input + spent.input,
            output: run.usage.output + spent.output,
            cacheRead: run.usage.cacheRead + spent.cacheRead,
            cacheWrite: run.usage.cacheWrite + spent.cacheWrite,
            cost: run.usage.cost + spent.cost,
          };
          notify(run, false);
        },
        agent: (tally) => {
          const run = byId.get(id);
          if (run === undefined) return;
          addAgentReport(run.agents, tally);
          if (tally.model !== undefined && tally.model !== "") run.model = tally.model;
          notify(run, false);
        },
        transcript: (entry) => {
          const run = byId.get(id);
          if (run === undefined) return;
          run.transcript.push(entry);
          if (run.transcript.length > MAX_SUBAGENT_TRANSCRIPT) run.transcript.splice(0, run.transcript.length - MAX_SUBAGENT_TRANSCRIPT);
          notify(run, false);
        },
        ...(sinkOptions.signal !== undefined ? { signal: sinkOptions.signal } : {}),
      };
    },
    finish(id, status, error) {
      const run = byId.get(id);
      if (run === undefined) return;
      if (run.startedAt === 0) run.startedAt = run.queuedAt;
      run.status = status;
      run.finishedAt = Date.now();
      run.now = undefined;
      if (error !== undefined && error !== "") run.error = error;
      notify(run, true);
    },
  };
}

/** Text summary of sub-agents for `/subagents` when a front end has no side panel. */
export function listSubagents(registry: SubagentRegistry | undefined): string {
  const runs = registry?.list() ?? [];
  if (runs.length === 0) return "No sub-agents have run in this session.";
  return [...runs]
    .reverse()
    .map((run) => {
      const mark = run.status === "running" ? "▶" : run.status === "queued" ? "·" : run.status === "succeeded" ? "✓" : run.status === "stopped" ? "■" : "✗";
      const model = run.model !== undefined ? ` · ${run.model}` : "";
      const time = run.status === "queued" ? "" : ` · ${formatDuration(run)}`;
      const spent = describeUsage(run.usage);
      const cost = spent !== "" ? ` · ${spent}` : "";
      return `${mark} ${run.name}${model}${time}${cost}`;
    })
    .join("\n");
}

const slots = new ConcurrencyGate(MAX_AT_ONCE);

export interface SubagentDeps {
  /** The chat's folder: folders and files given relative resolve from it. */
  cwd: string;
  /** The model a sub-agent runs on, now: the chat's. Its thinking is the chat's too. */
  model: (ctx: ExtensionContext) => string | undefined;
  /** Session registry tracking running, queued and finished sub-agents for the side panel. */
  registry?: SubagentRegistry;
}

const failed = (text: string) => ({ content: [{ type: "text" as const, text }], details: { failed: true } });

export function subagentTool(deps: SubagentDeps): ToolDefinition {
  return defineTool({
    name: "subagent",
    label: "Sub-agent",
    description:
      "Start a sub-agent - on this chat's model, knowing every ***plain rule - on a part of a codebase. It sees " +
      "nothing of this conversation: `task` is all it knows. It reads the folders it is given, and writes only in `writes`: " +
      "***plain it writes, or other files the task asks for. With `shell` it works in a copy of the first folder, to install " +
      "and run the code and its tests - never the original. Returns its result - what the task asked it to return - saved " +
      `also to \`result_file\` when given. Calls made in one turn run side by side, ${MAX_AT_ONCE} at most at once, the rest ` +
      "waiting: several study or write a codebase's parts at once.",
    promptSnippet: "subagent: a sub-agent on a part of a codebase - reads it, runs a copy, or writes ***plain - returning what its task asks",
    promptGuidelines: [
      "A sub-agent knows only its task: say what its part is - folders and files - what to find out or write, and exactly what to return: its shape, how much detail, the files and lines that show each fact.",
      "Several subagent calls in one turn work at once: give each a part of about the same size.",
    ],
    parameters: Type.Object({
      task: Type.String({ description: "All the sub-agent is told: its part of the codebase, what to find out or write, and exactly what to return." }),
      folders: Type.Optional(
        Type.Array(Type.String(), { description: "The folders it may read, absolute or from this folder; it starts in the first. Default: this folder." }),
      ),
      writes: Type.Optional(
        Type.String({
          description:
            "A folder it writes in - made if missing, absolute or from this folder: where it writes ***plain or other files its task asks for. Default: none, it writes nothing.",
        }),
      ),
      shell: Type.Optional(
        Type.Boolean({
          description:
            "Give it a shell in a copy of the first folder - made for it, removed when it ends - to install and run the code and its tests. Default: false.",
        }),
      ),
      result_file: Type.Optional(Type.String({ description: "A file its result is saved to as well, absolute or from this folder - its folder is made." })),
      name: Type.Optional(Type.String({ description: "A short name for it, shown as it works and in its log: its part." })),
    }),
    async execute(_id, params, signal, onUpdate, ctx) {
      const { cwd } = deps;
      const assignment = resolveAssignment(cwd, params);
      if (typeof assignment === "string") return failed(assignment);
      const { name } = assignment;
      const request: SubagentRequest = { ...assignment, shell: params.shell === true, model: deps.model(ctx) };
      const tracked = enqueueSubagent(request, deps.registry);
      const failure = (status: "failed" | "stopped", message: string) => {
        if (tracked !== undefined) deps.registry?.finish(tracked.id, status, message);
        return failed(message);
      };
      let release: () => void;
      try {
        release = await slots.acquire(signal);
      } catch {
        return failure("stopped", `Sub-agent ${name} was stopped before it started.`);
      }
      if (tracked !== undefined) deps.registry?.start(tracked.id);
      const update = progressUpdates(name, onUpdate, deps.registry, tracked);
      update();
      // Outside every project, so tools looking upwards for a manifest find only the copy's own.
      const runDir = request.shell
        ? join(tmpdir(), "turri-subagent", `${name.replace(/[^\w.-]+/g, "-").slice(0, 40)}-${randomBytes(4).toString("hex")}`)
        : undefined;
      try {
        const workspace = prepareWorkspace(request, runDir, update);
        const result = await runSubagent(request, workspace, { registry: deps.registry, tracked, update, signal });
        if (signal?.aborted === true) return failure("stopped", `Sub-agent ${name} was stopped.`);
        if (result === undefined) {
          return failure("failed", `Sub-agent ${name} ended without a result: it never called ${SUBMIT_SUBAGENT_RESULT}. Start it again with a narrower task.`);
        }
        return deliverResult(request, result, deps.registry, tracked);
      } catch (error) {
        const message = `Sub-agent ${name} failed: ${error instanceof Error ? error.message : String(error)}`;
        return failure(signal?.aborted === true ? "stopped" : "failed", message);
      } finally {
        if (runDir !== undefined) removeCopy(runDir);
        release();
      }
    },
  }) as ToolDefinition;
}

interface SubagentRequest {
  cwd: string;
  folders: string[];
  writes: string | undefined;
  resultFile: string | undefined;
  name: string;
  shell: boolean;
  task: string;
  model: string | undefined;
}

function resolveAssignment(cwd: string, params: { folders?: string[]; task: string; writes?: string; result_file?: string; name?: string }) {
  const folders = (params.folders !== undefined && params.folders.length > 0 ? params.folders : ["."]).map((folder) => resolve(cwd, folder));
  const missing = folders.find((folder) => !existsSync(folder) || !statSync(folder).isDirectory());
  if (missing !== undefined) return `${missing} is not a folder: the sub-agent was not started. Give the folders it may read.`;
  const task = params.task.trim();
  if (task === "") return "A sub-agent needs a task: its part, what to do, and what to return. Nothing was started.";
  const writes = params.writes?.trim() ? resolve(cwd, params.writes.trim()) : undefined;
  const resultFile = params.result_file?.trim() ? resolve(cwd, params.result_file.trim()) : undefined;
  const name = params.name?.trim() || partName(writes, resultFile, folders[0]!);
  return { cwd, folders, writes, resultFile, name, task };
}

/** A writer's chapter, else its result file - a generic note is named for its folder. */
function partName(writes: string | undefined, resultFile: string | undefined, first: string): string {
  if (writes !== undefined && basename(writes)) return basename(writes);
  if (resultFile !== undefined) {
    const stem = basename(resultFile).replace(/\.[^.]+$/, "");
    const name = /^(note|result|report)$/.test(stem) ? basename(dirname(resultFile)) : stem;
    if (name) return name;
  }
  return basename(first);
}

function shown(cwd: string, path: string): string {
  return slashed(relative(cwd, path)) || ".";
}

function enqueueSubagent(request: SubagentRequest, registry: SubagentRegistry | undefined) {
  const { name, model, cwd, folders, writes, resultFile, shell, task } = request;
  return registry?.enqueue({
    name,
    ...(currentChat()?.id !== undefined ? { chat: currentChat()!.id } : {}),
    ...(model !== undefined ? { model } : {}),
    folders: folders.map((folder) => shown(cwd, folder)),
    ...(writes !== undefined ? { writes: shown(cwd, writes) } : {}),
    shell,
    ...(resultFile !== undefined ? { resultFile: shown(cwd, resultFile) } : {}),
    task,
  });
}

function progressUpdates(
  name: string,
  onUpdate: Parameters<ToolDefinition["execute"]>[3],
  registry: SubagentRegistry | undefined,
  tracked: SubagentRun | undefined,
) {
  const recent: string[] = [];
  return (line?: string, recordInRegistry = true) => {
    if (line !== undefined) {
      recent.splice(0, recent.length, ...[...recent, line].slice(-5));
      if (recordInRegistry && tracked !== undefined) registry?.recordActivity(tracked.id, line);
    }
    onUpdate?.({ content: [{ type: "text", text: [`sub-agent ${name}`, ...recent.map((entry) => `  ${entry}`)].join("\n") }], details: {} });
  };
}

function prepareWorkspace({ cwd, folders, writes }: SubagentRequest, runDir: string | undefined, update: (line: string) => void) {
  if (writes !== undefined) mkdirSync(writes, { recursive: true });
  let workdir = folders[0]!;
  // A copy laid out as a coding agent's module, `plain_modules/<name>/code`: what is in it - .plain files among them,
  // a parser's fixtures - is its own work, never a project's mementos that the audit after each command protects.
  const moduleDir = runDir !== undefined ? join(runDir, "plain_modules", "subagent") : undefined;
  if (moduleDir !== undefined) {
    workdir = join(moduleDir, "code");
    mkdirSync(workdir, { recursive: true });
    const copied = copyCodebase(folders[0]!, workdir);
    update(`copied ${copied} files of ${shown(cwd, folders[0]!)} to run them`);
  }
  const drafts = writes !== undefined ? [writes] : [];
  const fence = confinedTools(
    moduleDir !== undefined
      ? { workdir, read: [workdir, ...folders.slice(1), ...drafts], write: [workdir, ...drafts], shellHome: moduleDir, writesPlain: true }
      : { workdir, read: [...folders, ...drafts], write: drafts, noBash: true, writesPlain: true },
  );
  return { workdir, fence };
}

interface SubagentActivity {
  registry: SubagentRegistry | undefined;
  tracked: SubagentRun | undefined;
  update: ReturnType<typeof progressUpdates>;
  signal: AbortSignal | undefined;
}

function activitySink({ registry, tracked, update, signal }: SubagentActivity): ActivitySink {
  const cancellation = signal !== undefined ? { signal } : {};
  if (tracked !== undefined && registry !== undefined) return registry.sink(tracked.id, { onActivity: (line) => update(line, false), ...cancellation });
  return {
    stage: () => {},
    activity: (line) => update(line.trim(), false),
    now: () => {},
    usage: () => {},
    transcript: () => {},
    ...cancellation,
  };
}

async function runSubagent(request: SubagentRequest, { workdir, fence }: ReturnType<typeof prepareWorkspace>, activity: SubagentActivity) {
  const { cwd, folders, writes, name, model, task, shell } = request;
  const { tracked, registry, signal } = activity;
  let result: string | undefined;
  const submit = defineTool({
    name: SUBMIT_SUBAGENT_RESULT,
    label: "Submit result",
    description: "Hand over your result - the whole of what your task asked you to return, and the files you wrote. Call it once, when you are done.",
    executionMode: "sequential",
    parameters: Type.Object({ result: Type.String({ description: "Your result, in Markdown." }) }),
    async execute(_toolId, submitted) {
      result = submitted.result;
      return { content: [{ type: "text" as const, text: "Recorded." }], details: {}, terminate: true };
    },
  }) as ToolDefinition;
  const agentsBlock = projectAgentsBlock(subagentAgentsFiles(cwd, folders, writes), { code: false });
  const session = await createExecutor({
    cwd: workdir,
    customTools: [...fence.tools, submit],
    tools: [...fence.names, submit.name],
    // The chat's model and, with no role, the chat's thinking: it writes ***plain as the chat would.
    model,
    // It may write ***plain, and every agent that writes ***plain is given every rule.
    rules: true,
    label: `subagent ${name}`,
    system: [fence.note, agentsBlock].filter((part) => part !== "").join("\n\n"),
    task: formatPrompt("capture/subagent", {
      task,
      folders: folders.map((folder) => `- ${folder}`).join("\n"),
      shell,
      copy: workdir,
      original: folders[0]!,
      drafts: writes !== undefined,
      writes: writes ?? "",
      submit: SUBMIT_SUBAGENT_RESULT,
    }),
    compaction: { instructions: formatPrompt("capture/subagent-compaction") },
  });
  if (tracked !== undefined && session.model !== undefined) {
    const thinking = session.thinkingLevel;
    registry?.setModel(tracked.id, `${session.model.provider}/${session.model.id}${thinking ? `:${thinking}` : ""}`);
  }
  const limit = roleTurnLimitMs(readConfigOf(cwd), undefined) ?? DEFAULT_TURN_LIMIT_MS;
  timeTurns(session, limit === 0 ? 0 : Math.max(limit, SUBAGENT_TURN_MS));
  const stop = () => void session.abort();
  signal?.addEventListener("abort", stop, { once: true });
  try {
    await withActivity(activitySink(activity), async () => {
      await ask(session, BEGIN);
      for (let nudge = 0; result === undefined && nudge < NUDGES && signal?.aborted !== true; nudge += 1) {
        await ask(session, formatPrompt("capture/subagent-go-on", { submit: SUBMIT_SUBAGENT_RESULT }));
      }
    });
  } finally {
    signal?.removeEventListener("abort", stop);
    session.dispose();
  }
  return result;
}

/** Only mark success once the requested file is on disk. The chat gets the original text. */
function deliverResult(
  { cwd, name, resultFile, writes }: SubagentRequest,
  result: string,
  registry: SubagentRegistry | undefined,
  tracked: SubagentRun | undefined,
) {
  if (resultFile !== undefined) {
    mkdirSync(dirname(resultFile), { recursive: true });
    writeFileSync(resultFile, result.endsWith("\n") ? result : `${result}\n`);
  }
  if (tracked !== undefined) registry?.finish(tracked.id, "succeeded");
  const prefix = resultFile !== undefined ? `The result of sub-agent ${name}, saved to ${shown(cwd, resultFile)}:\n\n` : "";
  return {
    content: [{ type: "text" as const, text: prefix + result }],
    details: { name, ...(resultFile !== undefined ? { resultFile } : {}), ...(writes !== undefined ? { writes } : {}) },
  };
}

/** The copy a sub-agent ran, gone - what its toolchain left read only made writable first. */
function removeCopy(dir: string): void {
  try {
    rmSync(dir, { recursive: true, force: true });
  } catch {
    try {
      const chmod = (path: string): void => {
        chmodSync(path, 0o700);
        if (statSync(path).isDirectory()) for (const entry of readdirSync(path)) chmod(join(path, entry));
      };
      chmod(dir);
      rmSync(dir, { recursive: true, force: true });
    } catch {
      /* left behind in the temporary folder, where nothing reads it */
    }
  }
}

/** The config of the chat's project, or none: a folder that is no project, or a file that does not parse. */
function readConfigOf(cwd: string) {
  try {
    return readProjectConfig(projectRootOf(cwd));
  } catch {
    return {};
  }
}
