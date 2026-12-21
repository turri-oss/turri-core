import { randomUUID } from "node:crypto";
import {
  addAgentReport,
  currentChat,
  describeAgents,
  JobStoppedError,
  pulseEnded,
  pulseWrote,
  type AgentReport,
  type AgentTally,
  type BuildingSpec,
  type SpecConflict,
  type TranscriptEntry,
  type UsageReport,
} from "../context/index.ts";
import type { ScriptFault, ScriptRepair } from "../healing/index.ts";
import { firstLine, record, type LedgerPlace, type PulseCases } from "../ledger/index.ts";
import { debugMode, moduleConfigFile, pinnedConfigModule, withConfigModule } from "../project/index.ts";
import type { SpecGap } from "../workbench/index.ts";
import { keepFailureReport } from "./failure-reports.ts";
import { runJobAttempts } from "./job-attempts.ts";
import { projectOfLanes, startJobLog, type JobLog } from "./job-log.ts";

/**
 * Background jobs for conversation mode.
 *
 * Regenerating a functional spec takes minutes, and a tool's `execute` blocks the agent loop
 * for as long as it runs - which means the person cannot say anything until it finishes.
 * A job starts the work detached and hands back an id immediately, so the conversation
 * carries on while the agents work.
 */

export type JobStatus = "queued" | "running" | "succeeded" | "failed" | "stopped";

export interface Job {
  id: string;
  kind: string;
  /** One line describing what was asked for. */
  summary: string;
  /** The module it works in, for a job that regenerates one: what a finished job is listed as. */
  module?: string;
  /** Its number among its module's pulses, from 1 - as regen numbers them. */
  pulse?: number;
  /** What it regenerates, in a few words: its plan's title. */
  title?: string;
  /** The ***plain diff this job regenerates. Shown while it waits and runs. */
  diff?: string;
  /** Where its diff's lines are in the .plain files - their files and line numbers there - when they could be placed. */
  diffWhere?: import("../plain/index.ts").DiffWhere;
  /** The functional specs it covers, by case: what it does to each. */
  cases?: PulseCases;
  /** For a conformance job: the code pulse it checks. */
  follows?: string;
  /** A note on it, for the person: why it did not run, or what became of it. */
  note?: string;
  /** "provider/model-id" its agents run on, when known. */
  model?: string;
  /** The module whose config.turri.<module>.yaml it is built with, over config.turri.yaml - as worked out when it was queued. */
  configModule?: string;
  /** The chat it was asked for in (chat-scope.ts): the one told how it went. */
  chat?: string;
  status: JobStatus;
  /** Monotonic start order. Two jobs can share a millisecond, so ordering uses this. */
  sequence: number;
  queuedAt: number;
  /** When the work itself began - after any wait in the queue. */
  startedAt: number;
  /** A row of the work loop's, not a pulse: its module's work being planned into pulses now, since then. */
  planning?: { since: number };
  /** A row of the work loop's planned by a look ahead: it waits for regenerate, conform or /regenerate to start it. */
  lookedAhead?: true;
  /** While queued: the jobs it is waiting for. */
  waitingOn: string[];
  finishedAt?: number;
  /** Tail of the streamed output, bounded so a long run cannot get longer without limit. */
  tail: string;
  /** The stage the work is at, as the work itself last reported it. */
  stage?: string;
  /** The functional spec it is building now, when it builds one. */
  building?: BuildingSpec;
  /** The most recent things the agents did, newest last. */
  activity: string[];
  /** What is happening right now, and since when. */
  now?: { label: string; since: number };
  /** Every model response its agents have had, added up. */
  usage: UsageReport;
  /**
   * Queued again as another job - the one it names - to come after jobs added ahead of it: it never ran, and is not
   * announced or listed as a job of its own.
   */
  replacedBy?: string;
  /** Each of its agents: turns, compactions and what it cost - a row per agent, in the order they first worked. */
  agents: AgentTally[];
  /** The whole conversation of its agents, oldest dropped first past a size limit. */
  transcript: TranscriptEntry[];
  /** It failed, and failed again when retried - or a job ahead of it did: the queue behind it fails too. */
  failedForGood?: boolean;
  /** Its whole transcript, on disk: `.turri/jobs/` in the project. */
  logFile?: string;
  /** Why it failed for good, and what to do, as the diagnosis found. */
  diagnosis?: string;
  /** The testing scripts it stopped on and that were repaired, oldest first: each time, it was run again. */
  repairs?: ScriptRepair[];
  /** It stopped because the environment lacks something: what the person is told. */
  environment?: string;
  /** What to tell the agent when it asks how the job went. */
  report?: string;
  /** The memento contradicts itself, as its conformance run found: for the person to decide. */
  specConflict?: SpecConflict;
  /** What to tell the person when it lands, if shorter than the report. */
  announce?: string;
  error?: string;
  details?: JobDetails;
  /**
   * A pulse of an earlier session, as the ledger recorded it - not this session's registry's: shown, never run, halted or
   * waited for. Its run, how and when that run was started, and what the ledger says of it, a line each.
   */
  earlier?: { run: string; runMode?: string; lines: string[] };
}

export interface JobOutcome {
  report: string;
  /**
   * What the person is shown when the job lands. The report is written for the agent and
   * can carry detail it needs and the person does not; omitted, the report is shown.
   */
  announce?: string;
  details?: JobDetails;
}

/**
 * What a job's work says of how it went, beside its report - what turri reads to decide what comes next, and a front end
 * to draw it. Each is optional: a job sets those of its kind, and one of an earlier turri may lack any.
 */
export interface JobDetails {
  /** It ran to its end and what it built passed its gate. */
  passed?: boolean;
  /** What it built landed: committed in the codebase's history. */
  landed?: boolean;
  /** It had nothing to do, and did nothing: not a failure. */
  skipped?: boolean;
  /** Where its gate stopped one that did not pass. */
  stoppedAt?: "unit tests" | "conformance";
  /** A conformance pulse not started: what it was to test is not built - said as a sentence. */
  notBuilt?: string;
  /** How a code pulse went, for its line in the notes: its rounds and test runs. */
  story?: string;
  /** Where the memento said nothing and its agents chose: a question and the assumption made, each. */
  specGaps?: SpecGap[];
  /** The commit it landed on. */
  commit?: string;
}

export interface StartJobInput {
  kind: string;
  summary: string;
  /** The module it works in, for a job that regenerates one. */
  module?: string;
  /** Its number among its module's pulses, from 1. */
  pulse?: number;
  /** What it regenerates, in a few words. */
  title?: string;
  /** The ***plain diff, to show in the panel and the transcript. */
  diff?: string;
  /** Where the diff's lines are in the .plain files, when they could be placed. */
  diffWhere?: import("../plain/index.ts").DiffWhere;
  /** The functional specs it covers, by case. */
  cases?: PulseCases;
  /** "provider/model-id" its agents run on, to show where the job is shown. */
  model?: string;
  /** For a conformance job: the code pulse it checks. */
  follows?: string;
  /**
   * What the job writes, e.g. a module's directory. Two jobs sharing a lane never run at
   * the same time: the later one queues until the earlier one settles, whatever started
   * them. Jobs with no lanes in common run side by side.
   */
  lanes?: string[];
  /** The command that runs the work again - `turri regenerate <module.plain>` - for a message that stops it. */
  rerun?: string;
  run: (onDelta: (delta: string) => void) => Promise<JobOutcome>;
}

export interface JobRegistry {
  start(input: StartJobInput): Job;
  /** How many jobs may run at once from now on - undefined for no limit. Raised, jobs waiting for a slot start. */
  setMaxRunning(count: number | undefined): void;
  /**
   * Stop a job. A queued one never starts; a running one has its agent's turn aborted and
   * ends as stopped. Returns the job, or undefined when there is no such job or it has
   * already finished. `by`: who stopped it - by default turri when it says why, the person
   * when it does not.
   */
  stop(id: string, reason?: string, by?: "person" | "turri"): Job | undefined;
  get(id: string): Job | undefined;
  list(): Job[];
  /** Something shown with the jobs changed, though no job did - a plan begun or made: what shows them redraws. */
  notify?(): void;
  /** Resolves when the job settles. Used by callers that asked to wait. */
  wait(id: string): Promise<Job>;
  /** A job's ***plain diff, moved - its pulse steered: shown and recorded in the ledger as it is now. */
  setDiff(id: string, diff: string, where?: import("../plain/index.ts").DiffWhere): void;
}

const DEFAULT_TAIL_CHARS = 4000;

const ACTIVITY_LINES = 10;
/** A long pulse's full transcript is kept, up to about this much text. */
const MAX_TRANSCRIPT_CHARS = 600_000;

export { SCRIPT_REPAIRS } from "./job-attempts.ts";

/** What a stopped job says when the person stopped it. */
export const STOPPED_ON_REQUEST = "Stopped on request.";

export interface JobRegistryOptions {
  onFinish?: (job: Job) => void;
  /** A job started, moved to another stage, or did something. */
  onChange?: (job: Job) => void;
  /** Something shown with the jobs changed, no job with it - see `notify`. */
  onNotify?: () => void;
  tailChars?: number;
  /**
   * How many times a job that fails - its work throws, or reports it did not pass - is run again.
   * Given, a job that fails that many times more fails for good: it is diagnosed, and every job
   * queued behind it fails without running. Not given, a failure is reported and the queue goes on.
   */
  retries?: number;
  /** Why a job failed for good, and what to do: for the person, with both failures. */
  diagnose?: (job: Job, failures: string[], jobLog?: string) => Promise<string | undefined>;
  /**
   * A job that failed has its testing scripts looked at, and repaired where they are why: then it runs again from its
   * start. What was changed, or undefined when nothing was - the scripts were not at fault. Asked as the job fails, before
   * it is tried again, and once its diagnosis is in; at once when the debugger found the script at fault. Given only where
   * nobody else would fix them - a session with no front end. At most SCRIPT_REPAIRS times a job.
   */
  repair?: (job: Job, fault: ScriptFault, moduleDir?: string) => Promise<ScriptRepair | undefined>;
  /**
   * How many jobs may run at once. Jobs whose lanes are free still wait for a slot past it - each
   * module's jobs build and test on this machine, and ten modules at once would ask for more than it
   * has. Not given: no limit.
   */
  maxRunning?: number;
}

interface Cancellation {
  controller: AbortController;
  reason?: string;
  by?: "person" | "turri";
}

export function createJobRegistry(options: JobRegistryOptions = {}): JobRegistry {
  const jobs = new Map<string, Job>();
  const slots = jobSlots(options.maxRunning);
  const settled = new Map<string, Promise<Job>>();
  const tailChars = options.tailChars ?? DEFAULT_TAIL_CHARS;
  // Each lane names only its latest claimant. A stopped waiter still holds its place until it settles.
  const lanes = new Map<string, Job>();
  const cancellations = new Map<string, Cancellation>();
  /** Where each job's events are recorded: its id, project and module. */
  const places = new Map<string, LedgerPlace>();
  let sequence = 0;

  return {
    setMaxRunning: slots.setMaxRunning,
    start(input) {
      const claimed = [...new Set(input.lanes ?? [])];
      const ahead = [...new Set(claimed.map((lane) => lanes.get(lane)).filter((other) => other !== undefined))];
      const blockers = ahead.map((other) => other.id);
      const configModule = pinnedConfigModule();
      const job = newJob(input, ++sequence, blockers, configModule, slots.full());
      const { id } = job;
      for (const lane of claimed) lanes.set(lane, job);
      jobs.set(job.id, job);
      // Where what it does is recorded: its project, from the modules it writes.
      const project = projectOfLanes(claimed);
      const place: LedgerPlace = { job: id, ...(project !== undefined ? { project } : {}), ...(input.module !== undefined ? { module: input.module } : {}) };
      recordQueuedJob(input, place, blockers, configModule);
      places.set(id, place);

      const changed = () => jobChanged(options, job);
      changed();
      const cancellation: Cancellation = { controller: new AbortController() };
      cancellations.set(id, cancellation);
      // A queued cancellation is visible immediately but must still wait for every lane it joined.
      const turn = Promise.allSettled(blockers.map((other) => settled.get(other)).filter((pending) => pending !== undefined));
      const promise = scheduleJob({ job, input, claimed, configModule, place, cancellation, changed, tailChars }, options, slots, ahead, turn);
      settled.set(id, promise);
      const release = () => {
        cancellations.delete(id);
        for (const lane of claimed) if (lanes.get(lane) === job) lanes.delete(lane);
      };
      // Release even if finalisation throws. Callers of wait still receive the original rejection.
      promise.then(release, release);
      return job;
    },

    get(id) {
      return jobs.get(id);
    },

    setDiff(id, diff, where) {
      const job = jobs.get(id);
      if (job === undefined) return;
      job.diff = diff;
      if (where !== undefined) job.diffWhere = where;
      else delete job.diffWhere;
      record({ kind: "job.diff", diff, ...(where !== undefined ? { where } : {}) }, places.get(id) ?? { job: id });
      jobChanged(options, job);
    },
    stop(id, reason, by) {
      const job = jobs.get(id);
      const cancellation = cancellations.get(id);
      if (!job || !cancellation || job.status === "stopped") return undefined;
      if (reason !== undefined) cancellation.reason = reason;
      cancellation.by = by ?? (reason !== undefined ? "turri" : "person");
      cancellation.controller.abort();
      // A queued job is done with at once, so the queue behind it shows it gone; a running
      // one stays running until its agent has actually stopped.
      if (job.status === "queued") {
        job.status = "stopped";
        job.waitingOn = [];
        job.error = cancellation.reason ?? STOPPED_ON_REQUEST;
        options.onChange?.(job);
      }
      return job;
    },

    list() {
      return [...jobs.values()].sort((a, b) => b.sequence - a.sequence);
    },
    notify() {
      try {
        options.onNotify?.();
      } catch {
        /* a display that throws must not take the work down */
      }
    },

    async wait(id) {
      const promise = settled.get(id);
      if (promise === undefined) throw new Error(`No such pulse: ${id}`);
      return promise;
    },
  };
}

function jobChanged(options: JobRegistryOptions, job: Job) {
  // Like onFinish: a display that throws must not take the job down.
  try {
    options.onChange?.(job);
  } catch {
    /* ignore */
  }
}

function newJob(input: StartJobInput, sequence: number, blockers: string[], configModule: string | undefined, full: boolean): Job {
  const id = randomUUID().slice(0, 8);
  const chat = currentChat()?.id;
  const now = Date.now();
  return {
    id,
    kind: input.kind,
    summary: input.summary,
    ...(input.module !== undefined ? { module: input.module } : {}),
    ...(input.pulse !== undefined ? { pulse: input.pulse } : {}),
    ...(input.title !== undefined ? { title: input.title } : {}),
    diff: input.diff,
    ...(input.diffWhere !== undefined ? { diffWhere: input.diffWhere } : {}),
    ...(input.cases !== undefined ? { cases: input.cases } : {}),
    model: input.model,
    ...(configModule !== undefined ? { configModule } : {}),
    ...(chat !== undefined ? { chat } : {}),
    ...(input.follows !== undefined ? { follows: input.follows } : {}),
    status: blockers.length > 0 || full ? "queued" : "running",
    sequence,
    queuedAt: now,
    startedAt: now,
    waitingOn: blockers,
    tail: "",
    activity: [],
    usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0 },
    agents: [],
    transcript: [],
  };
}

interface QueuedJob {
  job: Job;
  input: StartJobInput;
  claimed: string[];
  configModule: string | undefined;
  place: LedgerPlace;
  cancellation: Cancellation;
  changed: () => void;
  tailChars: number;
}

function checkPredecessors(job: Job, ahead: Job[]) {
  const failedAhead = ahead.find((other) => other.failedForGood === true);
  if (failedAhead !== undefined) {
    job.failedForGood = true;
    if (failedAhead.environment !== undefined) {
      throw new Error(
        `Not run: pulse ${failedAhead.id} ahead of it in the queue (${pulseName(failedAhead)}) stopped, and this waits for it.\n\n${failedAhead.environment}`,
      );
    }
    throw new Error(
      `Not run: pulse ${failedAhead.id} ahead of it in the queue (${pulseName(failedAhead)}) failed twice, so nothing queued behind it runs.` +
        (failedAhead.diagnosis !== undefined ? `\n\n${failedAhead.diagnosis}` : ""),
    );
  }
}

/** Wait for predecessors before taking a slot. Release the slot before notifying the host; the registry releases lanes after settlement. */
function scheduleJob(entry: QueuedJob, options: JobRegistryOptions, slots: ReturnType<typeof jobSlots>, ahead: Job[], turn: Promise<unknown>): Promise<Job> {
  const { job, input, claimed, configModule, place, cancellation, changed, tailChars } = entry;
  const { id } = job;
  const { controller } = cancellation;
  const { project } = place;
  const retries = options.retries;
  /** The job's transcript on disk, from when it starts running - see job-log.ts. */
  let log: JobLog | undefined;
  const sink = jobActivity(job, place, controller.signal, changed, () => log);
  /** It holds one of the run slots, to give back when it ends. */
  let holding = false;
  /** It started, holding its lanes: what it wrote, and what its chain installed, are its to clear as it ends. */
  let ran = false;
  return turn
    .then(async () => {
      // Stopped while it waited: it never starts.
      if (controller.signal.aborted) throw new JobStoppedError();
      if (retries !== undefined) checkPredecessors(job, ahead);
      // Its lanes are free; it still needs one of the run slots.
      if (slots.full()) {
        job.status = "queued";
        job.waitingOn = [];
        job.stage = slots.waitingStage();
        changed();
      }
      await slots.takeSlot();
      holding = true;
      if (controller.signal.aborted) throw new JobStoppedError();
      if (job.status === "queued") {
        job.status = "running";
        job.startedAt = Date.now();
        job.waitingOn = [];
        job.stage = undefined;
        changed();
      }
      log = startJobLog(job, claimed);
      ran = true;
      if (log !== undefined) {
        job.logFile = log.file;
        pulseWrote(log.file, id);
      }
      // Its log is named only where it is kept: otherwise it goes as the pulse ends.
      const named = log !== undefined && project !== undefined && debugMode(project);
      record({ kind: "job.started", waitedMs: job.startedAt - job.queuedAt, ...(named ? { logFile: log!.file } : {}) }, place);
      // What the job's agents start runs until it ends, and no longer (withPulse) - with the config it was queued
      // with, whatever the files say while it waits or runs.
      return withConfigModule(configModule, () => runJobAttempts({ job, input, options, place, sink, logFile: log?.file, tailChars }, retries));
    })
    .then(
      (outcome) => {
        // Asked to stop, it is stopped - whether its work threw as it unwound or returned what it had.
        job.status = controller.signal.aborted ? "stopped" : "succeeded";
        if (controller.signal.aborted) job.error = cancellation.reason ?? STOPPED_ON_REQUEST;
        job.report = outcome.report;
        job.announce = outcome.announce;
        job.details = outcome.details;
        return job;
      },
      (error: unknown) => {
        // Asked to stop is not a failure, whatever the work threw as it unwound.
        job.status = controller.signal.aborted ? "stopped" : "failed";
        job.error = controller.signal.aborted ? (cancellation.reason ?? STOPPED_ON_REQUEST) : error instanceof Error ? error.message : String(error);
        return job;
      },
    )
    .then((finished) => {
      if (holding) slots.giveSlot();
      finishJob(entry, log, ran);
      // A failing listener must not take the job down with it; the result is
      // already recorded and can still be collected by asking.
      try {
        options.onFinish?.(finished);
      } catch {
        /* ignore */
      }
      return finished;
    });
}

function finishJob(entry: QueuedJob, log: JobLog | undefined, ran: boolean) {
  const { job: finished, place, input, claimed, cancellation } = entry;
  const { project } = place;
  const { id } = finished;
  finished.finishedAt = Date.now();
  log?.end(
    finished.status === "succeeded" ? "finished" : finished.status === "stopped" ? "stopped" : "finished - failed",
    finished.announce ?? finished.report ?? finished.error,
    describeAgents(finished.agents),
  );
  // What it wrote for a person goes now, outside debug mode - its log too, which nothing names from then on.
  if (ran && project !== undefined && !pulseEnded({ job: id, project, ...(input.module !== undefined ? { module: input.module } : {}), lanes: claimed }))
    delete finished.logFile;
  // Why one that did not land did not, kept past the session whatever the debug setting (failure-reports.ts).
  if (ran && project !== undefined) keepFailureReport(project, finished);
  recordFinishedJob(finished, place, cancellation);
}

function recordFinishedJob(finished: Job, place: LedgerPlace, cancellation: Cancellation) {
  const outcome = finished.details;

  record(
    {
      kind: "job.finished",
      status: finished.status,
      ...(typeof outcome?.landed === "boolean" ? { landed: outcome.landed } : {}),
      ...(typeof outcome?.passed === "boolean" ? { passed: outcome.passed } : {}),
      ms: finished.finishedAt! - finished.startedAt,
      usage: finished.usage,
      ...(finished.failedForGood === true ? { failedForGood: true } : {}),
      ...(finished.status === "stopped" ? { stoppedBy: cancellation.by ?? "person" } : {}),
      ...(finished.error !== undefined ? { error: firstLine(finished.error, 300) } : {}),
      ...(finished.logFile !== undefined ? { logFile: finished.logFile } : {}),
    },
    place,
  );
}

export function formatDuration(job: Pick<Job, "startedAt" | "finishedAt">): string {
  return formatElapsed((job.finishedAt ?? Date.now()) - job.startedAt);
}

/** "42s", "3m 12s", "1h 5m": how long something has run. */
export function formatElapsed(ms: number): string {
  const seconds = Math.max(0, Math.round(ms / 1000));
  if (seconds < 60) return `${seconds}s`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
  return `${Math.floor(seconds / 3600)}h ${Math.floor((seconds % 3600) / 60)}m`;
}

/**
 * How soon after `since` the first code pulse queued since then started - the time to first regeneration - and how soon
 * the first of them landed, when one has: from then on there is something to try. In milliseconds; either is undefined
 * until it has happened.
 */
export function firstRegeneration(jobs: Job[], since: number): { started?: number; landed?: number } {
  const pulses = jobs.filter((job) => job.kind === "regenerate" && job.queuedAt >= since && job.status !== "queued");
  const started = Math.min(...pulses.map((job) => job.startedAt));
  const landed = Math.min(
    ...pulses.filter((job) => job.status === "succeeded" && job.details?.landed === true && job.finishedAt !== undefined).map((job) => job.finishedAt!),
  );
  return { ...(Number.isFinite(started) ? { started: started - since } : {}), ...(Number.isFinite(landed) ? { landed: landed - since } : {}) };
}

/**
 * The module whose ***plain a pulse actually regenerates or tests. When a chain is built in its tip codebase (such as
 * `sp-engine -> sp-ui -> multiplayer` in a `build-into:` project), `job.module` names the tip codebase (`multiplayer`)
 * while the pulse's functional specs or diff may belong to a module below (`sp-engine` or `sp-ui`).
 */
export function pulseModule(job: Pick<Job, "module" | "cases" | "diff">): string | undefined {
  if (job.module === undefined) return undefined;
  if (job.cases === undefined) return job.module;
  const touched = [...job.cases.add, ...job.cases.patch, ...job.cases.again, ...job.cases.delete];
  const modules = [...new Set(touched.map((spec) => spec.module).filter((name) => name !== ""))];
  if (modules.length === 1) return modules[0];
  if (modules.length > 1) return modules.join(", ");
  if (job.diff !== undefined && job.diff.trim() !== "") {
    const files: string[] = [];
    for (const line of job.diff.split("\n")) {
      const match = /^\+\+\+ (?:b\/)?(.+\.plain)$/.exec(line);
      if (match === null) continue;
      const path = match[1]!;
      // Skip imported templates (`template/...`) and test plain files (`tests/<module>/<func-id>.plain`).
      if (path.includes("/")) continue;
      const name = path.replace(/\.plain$/, "");
      if (name !== "" && !files.includes(name)) files.push(name);
    }
    if (files.length === 1) return files[0];
    if (files.length > 1) return files.join(", ");
  }
  return job.module;
}

/**
 * What a pulse is called wherever it is shown in a line: its module, kind and number - `shorty · regenerate pulse 3`,
 * `shorty · conformance pulse 6` - never what it regenerates, which is the agents' words and long. A job of no module,
 * what was asked for.
 */
export function pulseName(job: Job): string {
  const module = pulseModule(job);
  if (module === undefined) return job.summary;
  return job.pulse !== undefined ? `${module} · ${job.kind} pulse ${job.pulse}` : `${module} ${job.kind}`;
}

/** What the agent is told when it checks on a job. */
export function describeJob(job: Job): string {
  const name = `${pulseName(job)}${job.configModule !== undefined ? ` (built with ${moduleConfigFile(job.configModule)})` : ""}`;
  if (job.status === "queued") {
    return `${name}: queued behind ${job.waitingOn.map((id) => `pulse ${id}`).join(" and ")}. It starts when that finishes.`;
  }
  const header = `${name}: ${job.status}, ${formatDuration(job)}`;
  if (job.status === "running") {
    return [
      header,
      ...(job.building ? ["", `building ${job.building.label}:`, job.building.text] : []),
      ...(job.stage ? ["", `stage: ${job.stage}`] : []),
      ...(job.activity.length > 0 ? ["", "<recent activity>", ...job.activity, "</recent activity>"] : []),
      "",
      "<latest output>",
      job.tail.trimEnd() || "(nothing yet)",
      "</latest output>",
    ].join("\n");
  }
  if (job.status === "failed") return `${header}\n\n${job.error ?? "no error recorded"}`;
  if (job.status === "stopped") return `${header}\n\n${job.error ?? STOPPED_ON_REQUEST}`;
  const agents = describeAgents(job.agents ?? []);
  return `${header}\n\n${job.report ?? "(no report)"}${agents.length > 0 ? `\n\n<its agents>\n${agents.join("\n")}\n</its agents>` : ""}`;
}

/**
 * Whether a tool should block rather than hand back a job id.
 *
 * Background only makes sense where the session outlives the turn. In print, json and rpc
 * modes the process ends as soon as the answer is written, taking any detached work with
 * it, so those wait unless told otherwise.
 */
export function shouldWait(mode: string, wait: boolean | undefined): boolean {
  return wait ?? mode !== "tui";
}

function jobSlots(maxRunning?: number) {
  // The slots: how many jobs run, and the ones whose lanes are free waiting for one, in the order they got there.
  let limit = maxRunning !== undefined && maxRunning >= 1 ? Math.floor(maxRunning) : undefined;
  let active = 0;
  const waiters: Array<() => void> = [];
  const takeSlot = () =>
    new Promise<void>((resolve) => {
      if (limit === undefined || active < limit) {
        active += 1;
        resolve();
      } else waiters.push(() => ((active += 1), resolve()));
    });
  const giveSlot = () => {
    active -= 1;
    waiters.shift()?.();
  };

  return {
    takeSlot,
    giveSlot,
    full: () => limit !== undefined && active >= limit,
    waitingStage: () => `waiting for a free slot - ${active} of ${limit} pulses running at once (parallel-jobs)`,
    setMaxRunning(count: number | undefined) {
      limit = count !== undefined && count >= 1 ? Math.floor(count) : undefined;
      // Raised: the jobs waiting for a slot that now has room start.
      while (waiters.length > 0 && (limit === undefined || active < limit)) waiters.shift()!();
    },
  };
}

function jobActivity(job: Job, place: LedgerPlace, signal: AbortSignal, changed: () => void, log: () => JobLog | undefined) {
  const { project } = place;
  let transcriptChars = 0;
  return {
    signal,
    job: { id: job.id, kind: job.kind, summary: job.summary },
    ...(project !== undefined ? { project } : {}),
    ...(job.module !== undefined ? { module: job.module } : {}),
    specConflict(conflict: SpecConflict) {
      job.specConflict = conflict;
      this.transcript({
        kind: "stage",
        text: `the spec contradicts itself: functional specs ${conflict.specs.map((spec) => `${spec.module}:${spec.funcId}`).join(" and ")} cannot both hold`,
      });
      changed();
    },
    stage(label: string) {
      job.stage = label;
      record({ kind: "job.stage", label: firstLine(label, 300) }, place);
      this.transcript({ kind: "stage", text: label });
      changed();
    },
    spec(spec: BuildingSpec | undefined) {
      // The same functionality going on to its next stage keeps its clock; another starts a new one.
      const since = spec !== undefined && job.building?.label === spec.label ? job.building.since : Date.now();
      job.building = spec === undefined ? undefined : { ...spec, since };
      if (spec !== undefined) this.transcript({ kind: "spec", text: `${spec.label}\n${spec.text}` });
      changed();
    },
    transcript(entry: TranscriptEntry) {
      log()?.entry(entry);
      // The screen keeps the clipped text; the log has the whole.
      const { full: _full, ...shown } = entry;
      entry = shown;
      const last = job.transcript.at(-1);
      // Deltas of a running reply join the entry they continue - the same agent's.
      if ((entry.kind === "text" || entry.kind === "thinking") && last?.kind === entry.kind && last.agent?.label === entry.agent?.label) {
        last.text += entry.text;
      } else {
        job.transcript.push({ ...entry });
      }
      transcriptChars += entry.text.length;
      while (transcriptChars > MAX_TRANSCRIPT_CHARS && job.transcript.length > 1) {
        transcriptChars -= job.transcript.shift()!.text.length;
      }
    },
    activity(line: string) {
      job.activity = [...job.activity, line].slice(-ACTIVITY_LINES);
      changed();
    },
    note(line: string) {
      log()?.note(line);
    },
    usage(spent: UsageReport) {
      job.usage = {
        input: job.usage.input + spent.input,
        output: job.usage.output + spent.output,
        cacheRead: job.usage.cacheRead + spent.cacheRead,
        cacheWrite: job.usage.cacheWrite + spent.cacheWrite,
        cost: job.usage.cost + spent.cost,
      };
      changed();
    },
    agent(report: AgentReport) {
      addAgentReport(job.agents, report);
    },
    now(label: string | undefined, opts?: { keepSince?: boolean }) {
      job.now = label === undefined ? undefined : { label, since: opts?.keepSince && job.now ? job.now.since : Date.now() };
      changed();
    },
  };
}

function recordQueuedJob(input: StartJobInput, place: LedgerPlace, blockers: string[], configModule?: string) {
  record(
    {
      kind: "job.queued",
      jobKind: input.kind,
      summary: firstLine(input.summary, 300),
      ...(input.pulse !== undefined ? { pulse: input.pulse } : {}),
      ...(input.title !== undefined ? { title: input.title } : {}),
      ...(input.model !== undefined ? { model: input.model } : {}),
      ...(configModule !== undefined ? { configModule } : {}),
      ...(input.cases !== undefined ? { cases: input.cases } : {}),
      waitingOn: blockers,
      ...(input.follows !== undefined ? { follows: input.follows } : {}),
    },
    place,
  );
  // Its ***plain diff, whole: what an earlier session's pulse regenerated is read back from the ledger.
  if (input.diff !== undefined && input.diff.trim() !== "")
    record({ kind: "job.diff", diff: input.diff, ...(input.diffWhere !== undefined ? { where: input.diffWhere } : {}) }, place);
}
