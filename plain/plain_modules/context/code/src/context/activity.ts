// Job activity routing, stop signal scoping, agent tallies, model events and work descriptions.
// func-id: [route-job-activity, scope-stop-signals, summarize-agents, report-model-events, describe-work]

import { AsyncLocalStorage } from "node:async_hooks";

/**
 * What a background job is doing right now.
 *
 * Regeneration can take minutes of agents working with nothing on screen. The work is several layers
 * deep - a chain, a module, a functionality, an agent session, its tool calls - and
 * threading a callback through all of them would touch every signature on the way. Instead
 * each job runs inside its own async context, and anything underneath it reports into
 * whichever job it is running for: the regeneration steps say which stage they are at, and every
 * agent session reports its tool calls. Outside a job, reporting is a no-op.
 */
export interface ActivitySink {
  /** Which stage of the work this is, e.g. "writing code and unit tests". */
  stage(label: string): void;
  /** One thing that just happened, e.g. "✎ write greeter.py". */
  activity(line: string): void;
  /** A line about the machinery under the work - which walls are up, what a command changed that was put back - kept in the job's log too. */
  note?(line: string): void;
  /**
   * What is happening at this moment, e.g. "thinking", or undefined when nothing is.
   * `keepSince` updates the words without restarting the clock on it.
   */
  now(label: string | undefined, options?: { keepSince?: boolean }): void;
  /** What one model response cost. */
  usage(usage: UsageReport): void;
  /** One agent's share of the work: a turn it took, a compaction, what a model call of it cost. */
  agent?(tally: AgentReport): void;
  /** One piece of the full conversation, for reading it back while it happens. */
  transcript(entry: TranscriptEntry): void;
  /** Aborted when the job is asked to stop. */
  signal?: AbortSignal;
  /** Which job this is, for what records it - a debug log's header. */
  job?: {
    id: string;
    kind: string;
    summary: string;
  };
  /** The project the job works in, and its module: where what it does is recorded (ledger.ts). */
  project?: string;
  module?: string;
  /** The memento was found to contradict itself - for the person to decide. */
  specConflict?(conflict: SpecConflict): void;
  /** The functional spec being built now, or nothing when none is. */
  spec?(spec: BuildingSpec | undefined): void;
}

/** A functional spec as it is being built: which it is, where it sits, and its text as the memento has it. */
export interface BuildingSpec {
  /** The functional spec, as data: for a host to light it without reading the label. */
  spec: {
    module: string;
    funcId: string;
  };
  /** For a person: "core:add-task, functional spec of 3". */
  label: string;
  /** Its text, with its scenarios after it. */
  text: string;
  /**
   * When work on it began - set by the job, and kept while the same one goes on to its next stage
   * (its conformance tests, the whole suite), so its time is the whole of it.
   */
  since?: number;
}

/**
 * Two functional specs that cannot both hold, as a conformance run's agent reported them - the times
 * it takes to count. Nothing in the code or the tests can fix it: the person decides which is meant.
 */
export interface SpecConflict {
  /** The module whose conformance run found it, and its .plain file. */
  moduleName: string;
  plainFile: string;
  /**
   * The two functional specs - in that module, or in one it requires - each with its module, its
   * func-id there, the .plain file it is in, and its functional spec as that file has it.
   */
  specs: Array<{
    module: string;
    funcId: string;
    plainFile: string;
    text: string;
  }>;
  /** What the conformance agent said each time it raised it, oldest first. */
  reasons: string[];
}

/**
 * The conversation an agent is having, as it happens: what it was asked, what it wrote and
 * thought, what it called and what came back. Text and thinking arrive as deltas and are
 * joined to the entry before them of the same kind.
 */
export interface TranscriptEntry {
  /** `diff`: a ***plain change the job is about to regenerate, as a git diff. */
  kind: "stage" | "spec" | "diff" | "prompt" | "text" | "thinking" | "tool" | "result";
  text: string;
  /** For a result: whether the tool failed. */
  error?: boolean;
  /** The whole of it, where `text` is clipped for the screen - a tool call's arguments, its result. */
  full?: string;
  /** Which agent it is from, e.g. "app add-task conformance agent", and what it runs on - for a prompt, a reply, a thought, a tool call, a result. */
  agent?: {
    label: string;
    model?: string;
  };
}

/** The part of a model response's usage a job adds up. */
export interface UsageReport {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  cost: number;
}

/** What one agent of a job did, added to what it did before: counted by its label. */
export interface AgentReport {
  label: string;
  model?: string;
  turns?: number;
  compactions?: number;
  usage?: UsageReport;
}

/** Each agent of a job, as the job adds it up: how many turns it took, how often its work was compacted, what it cost. */
export interface AgentTally {
  label: string;
  model?: string;
  turns: number;
  compactions: number;
  usage: UsageReport;
}

/**
 * Something an agent did with its model, wherever it ran - in a pulse or not, the planner too: what a
 * headless run's report adds up (run-report.ts). A call is one model response; a turn, one request of the harness's
 * to an agent, as many calls as it takes; a compaction, its work summed up - a call of its own. A provider retry is a
 * request the provider failed for a moment, waited out and tried again - by pi, or by turri after pi gave up; a provider
 * stall, a request the provider has sent nothing back on for a long while; a stop, a turn turri itself ended - the
 * agent going round in a circle, or its time up - after which the harness carries on as after any turn.
 */
export interface ModelEvent {
  kind: "call" | "turn" | "compaction" | "provider_retry" | "provider_stall" | "stopped";
  /** For a provider retry: what the provider said, the try this is and how many there may be, and the wait before it. For a stall, waitMs is how long it has been silent. */
  error?: string;
  attempt?: number;
  of?: number;
  waitMs?: number;
  /** For a stop: why turri ended the turn. */
  reason?: string;
  /** "provider/model-id:thinking", when known. */
  model?: string;
  role?: string;
  label?: string;
  /** The job it was made for: none outside a pulse. */
  job?: string;
  usage?: UsageReport;
  /** For a call: how long the model took to answer it, in milliseconds. */
  ms?: number;
}

const sinkStorage = new AsyncLocalStorage<ActivitySink | undefined>();
const placeStorage = new AsyncLocalStorage<{ project: string; module?: string } | undefined>();
const stopSignalStorage = new AsyncLocalStorage<AbortSignal | undefined>();
const modelListeners = new Set<(event: ModelEvent) => void>();

const MODULE_PREFIX = /(?:(?:\/|~\/)(?:[^\s'"`/]+\/)*|(?<![\w.-]))plain_modules\//g;

/** Raised inside a job that was asked to stop, so the work unwinds instead of carrying on. */
export class JobStoppedError extends Error {
  constructor() {
    super("Stopped on request.");
    this.name = "JobStoppedError";
  }
}

/** Say which functional spec is being built now - shown with the job, and in its transcript. */
export function reportSpec(spec: BuildingSpec | undefined): void {
  sinkStorage.getStore()?.spec?.(spec);
}

/** Say the memento contradicts itself, to the job this runs for. */
export function reportSpecConflict(conflict: SpecConflict): void {
  sinkStorage.getStore()?.specConflict?.(conflict);
}

/** The stop signal of the job this code is running for - else of the work outside a job it runs for - if there is one. */
export function currentStopSignal(): AbortSignal | undefined {
  const sink = sinkStorage.getStore();
  if (sink !== undefined) return sink.signal;
  return stopSignalStorage.getStore();
}

/** Run work for no job that `signal` stops: every agent under it ends its turn, and the work unwinds with JobStoppedError. */
export function withStopSignal<T>(signal: AbortSignal | undefined, run: () => Promise<T>): Promise<T> {
  return stopSignalStorage.run(signal, run);
}

/**
 * What work under withStopSignal hands on to the session - the work loop, the job registry - with each of its methods
 * run clear of that signal: a pulse or a plan started from a skill outlives the skill being stopped.
 */
export function clearOfStop<T extends object>(given: T): T {
  return new Proxy(given, {
    get(target, prop, receiver) {
      const value: unknown = Reflect.get(target, prop, receiver);
      if (typeof value !== "function") return value;
      return (...args: unknown[]) => stopSignalStorage.run(undefined, () => (value as (...a: unknown[]) => unknown).apply(target, args));
    },
  });
}

/** The job this code is running for, if it is running for one. */
export function currentJob(): { id: string; kind: string; summary: string } | undefined {
  return sinkStorage.getStore()?.job;
}

/**
 * Run work for no job in a project's module: what it records - its agents' model calls - goes to that project's ledger,
 * not to the folder turri was started in.
 */
export function withPlace<T>(place: { project: string; module?: string }, run: () => T): T {
  return placeStorage.run(place, run);
}

/** Where this code runs: the job it runs for, its project and its module - each when it runs for one. */
export function currentPlace(): { job?: string; project?: string; module?: string } {
  const sink = sinkStorage.getStore();
  const place = placeStorage.getStore();
  const job = sink?.job?.id;
  const project = sink?.project ?? place?.project;
  const module = sink?.module ?? place?.module;
  const result: { job?: string; project?: string; module?: string } = {};
  if (job !== undefined) result.job = job;
  if (project !== undefined) result.project = project;
  if (module !== undefined) result.module = module;
  return result;
}

export function reportTranscript(entry: TranscriptEntry): void {
  sinkStorage.getStore()?.transcript(entry);
}

/**
 * What a stage is about, said so the person knows what the name is: "module backend", or "functional spec
 * backend:add-task". A stage leads with it: `${unitOf(moduleName, funcId)}: running the tests`.
 */
export function unitOf(moduleName: string, funcId?: string): string {
  return funcId === undefined ? `module ${moduleName}` : `functional spec ${moduleName}:${funcId}`;
}

export function reportUsage(usage: UsageReport): void {
  sinkStorage.getStore()?.usage(usage);
}

export function reportAgent(report: AgentReport): void {
  sinkStorage.getStore()?.agent?.(report);
}

/** Add one agent report to a job's tally, by label - its first report starts its row. */
export function addAgentReport(tallies: AgentTally[], report: AgentReport): void {
  let tally = tallies.find((entry) => entry.label === report.label);
  if (!tally) {
    tally = {
      label: report.label,
      turns: 0,
      compactions: 0,
      usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0 },
    };
    tallies.push(tally);
  }
  tally.turns += report.turns ?? 0;
  tally.compactions += report.compactions ?? 0;
  if (report.model !== undefined) tally.model = report.model;
  if (report.usage !== undefined) {
    tally.usage = {
      input: tally.usage.input + report.usage.input,
      output: tally.usage.output + report.usage.output,
      cacheRead: tally.usage.cacheRead + report.usage.cacheRead,
      cacheWrite: tally.usage.cacheWrite + report.usage.cacheWrite,
      cost: tally.usage.cost + report.usage.cost,
    };
  }
}

/** A job's agents, a line each: "app 1 reviewer · 3 turns · 1 compaction · 210.4k tok · $0.41". */
export function describeAgents(tallies: AgentTally[]): string[] {
  return tallies.map((tally) => {
    const parts = [tally.label, `${tally.turns} turn${tally.turns === 1 ? "" : "s"}`];
    if (tally.compactions > 0) {
      parts.push(`${tally.compactions} compaction${tally.compactions === 1 ? "" : "s"}`);
    }
    const usage = describeUsage(tally.usage);
    if (usage) parts.push(usage);
    if (tally.model !== undefined) parts.push(tally.model);
    return parts.join(" · ");
  });
}

/** "1.2k tok · $0.03", or "" when nothing has been spent yet. */
export function describeUsage(usage: UsageReport | undefined): string {
  if (!usage) return "";
  const tokens = usage.input + usage.output + usage.cacheRead + usage.cacheWrite;
  if (tokens <= 0) return "";
  const size = tokens >= 1_000_000 ? `${(tokens / 1_000_000).toFixed(1)}M` : tokens >= 1_000 ? `${(tokens / 1_000).toFixed(1)}k` : `${tokens}`;
  return usage.cost > 0 ? `${size} tok · $${usage.cost.toFixed(2)}` : `${size} tok`;
}

/** Hear of every model call, turn and compaction from now on. Returns what stops it. */
export function onModelEvent(listener: (event: ModelEvent) => void): () => void {
  modelListeners.add(listener);
  return () => {
    modelListeners.delete(listener);
  };
}

function formatDuration(seconds: number): string {
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  const remainder = seconds % 60;
  return remainder > 0 ? `${minutes}m ${remainder}s` : `${minutes}m`;
}

/**
 * The model provider failing or stalling, in a line for the person: the chat's notification, a headless run's console.
 * A turn turri stopped itself is the work going its normal course - kept in the activity, the pulse's log and the run
 * report, not said.
 */
export function describeTurnIncident(event: ModelEvent): string | undefined {
  const who = event.role ?? event.label ?? "an agent";
  const suffix = event.model !== undefined ? ` (${event.model})` : "";
  const seconds = Math.round((event.waitMs ?? 0) / 1000);
  if (event.kind === "provider_retry") {
    const error = (event.error ?? "").slice(0, 160);
    return `The model provider failed${suffix}: ${error} - trying ${who}'s request again in ${seconds}s (${event.attempt} of ${event.of}).`;
  }
  if (event.kind === "provider_stall") {
    return `The model provider has sent nothing back to ${who}${suffix} for ${formatDuration(seconds)} - still waiting.`;
  }
  return undefined;
}

export function reportModelEvent(event: Omit<ModelEvent, "job">): void {
  const job = currentJob()?.id;
  for (const listener of modelListeners) {
    const payload: ModelEvent = job !== undefined ? { ...event, job } : event;
    try {
      listener(payload);
    } catch {
      // Ignore synchronous listener exceptions.
    }
  }
}

export function withActivity<T>(sink: ActivitySink, run: () => Promise<T>): Promise<T> {
  return sinkStorage.run(sink, run);
}

export function reportStage(label: string): void {
  sinkStorage.getStore()?.stage(label);
}

export function reportActivity(line: string): void {
  sinkStorage.getStore()?.activity(line);
}

/** Say something about the machinery under the work: shown as activity, and kept in the job's log, which the activity is not. */
export function reportNote(line: string): void {
  const sink = sinkStorage.getStore();
  if (!sink) return;
  sink.activity(line);
  sink.note?.(line);
}

/** Say something for the job's log alone: the machinery, not what its agents are doing. */
export function reportLogNote(line: string): void {
  sinkStorage.getStore()?.note?.(line);
}

export function reportNow(label: string | undefined, options?: { keepSince?: boolean }): void {
  sinkStorage.getStore()?.now(label, options);
}

/**
 * Paths as they are inside `plain_modules`: everything up to and including it left out, wherever
 * a path to it appears - `/Users/…/project/plain_modules/app/code/main.py` is `app/code/main.py`.
 * The rest of the path is the same for every line, and is what pushes the part that differs off
 * the end of it.
 */
export function withinModules(text: string): string {
  return text.replace(MODULE_PREFIX, "");
}

function stringArg(args: Record<string, unknown> | undefined, ...keys: string[]): string {
  if (!args) return "";
  for (const key of keys) {
    const value = args[key];
    if (typeof value === "string") return withinModules(value);
  }
  return "";
}

function clip(text: string): string {
  const collapsed = text.replace(/\s+/g, " ").trim();
  return collapsed.length > 60 ? `${collapsed.slice(0, 59)}…` : collapsed;
}

const FIXED_TOOL_LINES = new Map<string, string>([
  ["run_unit_tests", "▶ unit tests: the project's script"],
  ["run_conformance_tests", "▶ conformance tests: the project's script"],
  ["read_output", "○ read_output"],
  ["my_diff", "± my_diff"],
  ["update_notes", "✐ update_notes"],
  ["can_it_fail", "? can_it_fail"],
]);

const TOOL_FORMATTERS = new Map<string, (name: string, args: Record<string, unknown> | undefined) => string>([
  ["write", (name, args) => `✎ ${name} ${stringArg(args, "path")}`.trimEnd()],
  ["edit", (name, args) => `✎ ${name} ${stringArg(args, "path")}`.trimEnd()],
  ["read", (_name, args) => `○ read ${stringArg(args, "path")}`.trimEnd()],
  ["ls", (name, args) => `⌕ ${name} ${clip(stringArg(args, "pattern", "path"))}`.trimEnd()],
  ["find", (name, args) => `⌕ ${name} ${clip(stringArg(args, "pattern", "path"))}`.trimEnd()],
  ["grep", (name, args) => `⌕ ${name} ${clip(stringArg(args, "pattern", "path"))}`.trimEnd()],
  ["web_search", (name, args) => `⇢ ${name} ${clip(stringArg(args, "query", "url"))}`.trimEnd()],
  ["web_fetch", (name, args) => `⇢ ${name} ${clip(stringArg(args, "query", "url"))}`.trimEnd()],
  ["bash", (_name, args) => `$ ${clip(stringArg(args, "command"))}`],
  ["report_memento_gap", (_name, args) => `? memento gap: ${stringArg(args, "question")}`.trimEnd()],
  ["copy_resource", (_name, args) => `⎘ copy_resource ${stringArg(args, "path", "to")}`.trimEnd()],
  [
    "report_spec_conflict",
    (_name, args) => {
      const specs = Array.isArray(args?.functional_specs) ? args.functional_specs.map(String).join(" & ") : "";
      return `? memento conflict: ${specs}`.trimEnd();
    },
  ],
]);

/** A tool call as one short line. Unknown tools still show up, by name. */
export function describeToolCall(name: string, args: Record<string, unknown> | undefined): string {
  const fixed = FIXED_TOOL_LINES.get(name);
  if (fixed !== undefined) return fixed;
  const formatter = TOOL_FORMATTERS.get(name);
  if (formatter !== undefined) return formatter(name, args);
  return /^submit_/.test(name) ? `✓ ${name}` : `• ${name}`;
}

/** The outcome of a test run, or nothing for tools whose outcome is not worth a line. */
export function describeToolResult(name: string, result: unknown, isError: boolean): string | undefined {
  if (name === "run_unit_tests" || name === "run_conformance_tests") {
    const details = result !== null && typeof result === "object" && "details" in result ? (result as { details?: unknown }).details : undefined;
    const exitCode = details !== null && typeof details === "object" && "exitCode" in details ? (details as { exitCode?: unknown }).exitCode : undefined;
    if (typeof exitCode !== "number") return undefined;
    return exitCode === 0 ? "  ✓ passing" : `  ✗ failing (exit ${exitCode})`;
  }
  return isError ? `  ✗ ${name} failed` : undefined;
}
