// Run history recording, routing, storage, retention and querying.
// func-id: [summarize-failure, track-run, route-event, record-model, record-healing, read-history, save-run, limit-history]

import { createHash, randomUUID } from "node:crypto";
import { appendFileSync, existsSync, readdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import { clientIdentity, currentChat, currentPlace, maskSecrets, onModelEvent, type ModelEvent, type UsageReport } from "../context/index.ts";
import type { DiffWhere } from "../plain/index.ts";
import { ensureInScratch, isProjectDir, readProjectConfig, turriDirOf } from "../project/index.ts";

/** A functional spec a pulse covers: the module whose memento it is - the pulse's own, or one below it - and its func-id there. */
export interface PulseSpec {
  module: string;
  funcId: string;
}

/**
 * The functional specs a pulse covers, by what it does to each (`cases.ts`): new, changed, regenerated again - its text
 * unchanged - or taken out. A pulse of none is mechanical: reqs, or definitions none uses.
 */
export interface PulseCases {
  add: PulseSpec[];
  patch: PulseSpec[];
  again: PulseSpec[];
  delete: PulseSpec[];
}

/**
 * The ledger: what turri does, as typed facts, one JSON line each, written as it happens - to
 * `.turri/ledger/` in the project, one file a run (a conversation, a headless run, a host's session).
 *
 * The job and debug logs keep the bodies - every prompt, reply and tool result, whole - for reading one
 * pulse closely. The ledger keeps the facts about them, across pulses, sessions and runs: that a pulse
 * was queued, started, went through its stages and ended, and how; what each agent's model calls and
 * turns cost; each tool call and test run, how long it took and how it ended; the gates' rounds and
 * verdicts; what turri refused or stopped; what its healers did; the history's commits. What a pulse
 * from an earlier session did is looked up here (`pulses`) - and what it
 * regenerated, its ***plain diff, kept whole as the one body the ledger has. Never stored: prompts,
 * replies, thinking, tool arguments and results, file contents - and what strings an event carries are
 * masked as the logs are.
 *
 * A host hears each event as it is recorded (`onLedgerEvent`), with the project it is about, rather than reading the
 * file again - written or not, so a project that keeps no ledger is heard all the same.
 *
 * Observation, never control: turri may react to events as they happen, but never reads the ledger on
 * disk to decide what to build - the code and tests records are that (records.ts). Deleting
 * `.turri/ledger/` loses only what can be looked up. A ledger that cannot be written stops, and never
 * fails the work.
 *
 * Closed runs are gzipped, and the oldest pruned past `ledger-keep:` megabytes (100 unset; 0 keeps none),
 * when a run first writes to the project. `.turri` ignores itself, so none of it is ever committed.
 */
export const LEDGER_DIR = "ledger";

/** Megabytes of ledger a project keeps when `ledger-keep:` does not say. */
export const DEFAULT_LEDGER_KEEP_MB = 100;

/** Who did it: the agent an event is about. */
export interface AgentRef {
  role?: string;
  label?: string;
  model?: string;
}

/** Every event's own fields, by kind. */
export type LedgerEvent =
  | {
      kind: "run.started";
      mode: string;
      client?: string;
      version: string | null;
      commit: string | null;
      dirty: boolean | null;
      pid: number;
      platform: string;
      node: string;
    }
  | {
      kind: "run.ended";
      ms: number;
    }
  | {
      kind: "chat.opened";
      reopened: boolean;
      role?: string;
    }
  | {
      kind: "notice.put";
      notice: string;
      severity: string;
      module?: string;
    }
  | {
      kind: "notice.over";
      notice: string;
      state: string;
    }
  | {
      kind: "sentinel.asked";
      check: string;
      module: string;
      funcIds: string[];
    }
  | {
      kind: "sentinel.checking";
      module?: string;
      check?: string;
    }
  | {
      kind: "sentinel.paused";
      module: string;
      launch: string;
    }
  | {
      kind: "sentinel.resumed";
      module: string;
      launch: string;
    }
  | {
      kind: "sentinel.refused";
      module?: string;
      check?: string;
      why: string;
    }
  | {
      kind: "launch.started";
      launch: string;
      commit: string;
      pulse?: string;
    }
  | {
      kind: "launch.finished";
      launch: string;
      commit: string;
      status: string;
      ms: number;
    }
  | {
      kind: "launch.left-behind";
      stopped: Array<{
        name: string;
        pid: number;
        module: string;
        url?: string;
      }>;
    }
  | {
      kind: "launch.freed";
      launch: string;
      held: string;
      stopped: Array<{
        name: string;
        pid: number;
        module: string;
        url?: string;
        launch?: string;
      }>;
    }
  | {
      kind: "launch.replaced";
      launch: string;
      by: string;
      byModule: string;
    }
  | {
      kind: "sentinel.concluded";
      verdict: string;
      module?: string;
      check?: string;
    }
  | {
      kind: "chat.closed";
    }
  | {
      kind: "job.queued";
      jobKind: string;
      harnessProfile?: "standard" | "minimal";
      summary: string;
      pulse?: number;
      title?: string;
      model?: string;
      configModule?: string;
      cases?: PulseCases;
      waitingOn: string[];
      follows?: string;
    }
  | {
      kind: "job.started";
      waitedMs: number;
      logFile?: string;
    }
  | {
      kind: "job.diff";
      diff: string;
      where?: DiffWhere;
    }
  | {
      kind: "job.stage";
      label: string;
    }
  | {
      kind: "job.retried";
      attempt: number;
      of: number;
      failure: string;
    }
  | {
      kind: "job.finished";
      status: string;
      landed?: boolean;
      passed?: boolean;
      ms: number;
      usage: UsageReport;
      failedForGood?: boolean;
      /** Who stopped it, for one stopped: the person, or turri itself, and why. */
      stoppedBy?: "person" | "turri";
      error?: string;
      logFile?: string;
    }
  | {
      kind: "loop.halted";
      why: string;
      track: "code" | "conformance";
    }
  | {
      kind: "loop.stopped";
      why: string;
    }
  | {
      kind: "loop.renamed";
      what: "func-id" | "scenario-id";
      from: string;
      to: string;
      spec: string;
    }
  | {
      kind: "planner.failed";
      step: "group" | "place" | "title";
      error: string;
    }
  | {
      kind: "planner.fellBack";
      step: "group" | "place" | "title";
      why: string;
    }
  | {
      kind: "model.call";
      ms?: number;
      usage?: UsageReport;
    }
  | {
      kind: "model.turn";
    }
  | {
      kind: "model.compaction";
    }
  | {
      kind: "provider.retry";
      error: string;
      attempt: number;
      of: number;
      waitMs: number;
    }
  | {
      kind: "provider.stall";
      waitMs: number;
    }
  | {
      kind: "provider.error";
      error: string;
      transient: boolean;
    }
  | {
      kind: "turn.stopped";
      reason: string;
    }
  | {
      kind: "tool.call";
      tool: string;
      ms: number;
      ok: boolean;
      resultChars: number;
    }
  | {
      kind: "script.run";
      script: string;
      exit: number;
      ms: number;
      timedOut: boolean;
      inPlace: boolean;
      mutated?: boolean;
      signature?: string;
    }
  | {
      kind: "gate.round";
      gate: "unit tests" | "conformance" | "regression";
      round: number;
      of: number;
      signature?: string;
    }
  | {
      kind: "review.verdict";
      reviewer: "unit";
      review: number;
      pass: boolean;
      problems: number;
    }
  | {
      kind: "arbiter.ruling";
      upheld: number;
      dismissed: number;
    }
  | {
      kind: "judge.verdict";
      culprit: string;
      round: number;
      reason: string;
    }
  | {
      kind: "guard.refused";
      rule: "repeat" | "budget" | "restricted";
      tool: string;
      times: number;
    }
  | {
      kind: "command.refused";
      rule: string;
    }
  | {
      kind: "audit.putBack";
      putBack: number;
      left: number;
      lost: number;
      conversation: number;
      others?: number;
      kept?: number;
    }
  | {
      kind: "healer.started";
      healer: string;
    }
  | {
      kind: "healer.ended";
      healer: string;
      ms: number;
      found?: string;
    }
  | {
      kind: "healer.failed";
      healer: string;
      ms: number;
      error: string;
    }
  | {
      kind: "history.committed";
      subject: string;
      commit?: string;
    }
  | {
      kind: "history.failed";
      subject: string;
      said: string;
      landing: boolean;
    }
  | {
      kind: "history.reset";
      undone: number;
      paths: string[];
    }
  /** Where a `build-into:` folder's conformance tests go, chosen - by its agent, with why, or the fallback. */
  | {
      kind: "tests.folderChosen";
      folder: string;
      why?: string;
    }
  | {
      kind: "history.rolledBack";
      why: string;
    }
  | {
      kind: "environment.error";
      missing: string;
      source: string;
      sandbox: boolean;
    }
  | {
      kind: "script.repaired";
      files: string[];
      wrong: string;
      change: string;
    };

export type LedgerKind = LedgerEvent["kind"];

/** One line of the ledger: the event, and where and when it happened. */
export type LedgerEntry = LedgerEvent & {
  v: 1;
  ts: string;
  seq: number;
  run: string;
  job?: string;
  module?: string;
  agent?: AgentRef;
  /** The chat the work was asked for in, in a session of several (chat-scope.ts). */
  chat?: string;
};

/** Where an event happened, when not where the code recording it runs: a job's own place is found by itself. */
export interface LedgerPlace {
  project?: string;
  job?: string;
  module?: string;
  agent?: AgentRef;
}

/** What to read of the ledger. */
export interface LedgerQuery {
  /** A pulse, by its id or the start of it. */
  job?: string;
  run?: string;
  kinds?: LedgerKind[];
  /** Only events at or after this time. */
  since?: Date;
}

interface ProjectLedger {
  state: "pending" | "open" | "disabled";
  file?: string;
}

interface ActiveRun {
  id: string;
  mode: string;
  startedAt: number;
  startedIso: string;
  defaultProject?: string;
  warn?: (message: string) => void;
  projects: Map<string, ProjectLedger>;
  unsubModel: () => void;
  onExit: () => void;
}

const BYTES_PER_MIB = 1024 * 1024;
const HISTORY_FILE_PATTERN = /\.jsonl(?:\.gz)?$/;
const PLAIN_PID_PATTERN = /-p(\d+)\.jsonl$/;
const TIMESTAMP_PUNCTUATION = /[:.]/g;

let seq = 0;
let activeRun: ActiveRun | undefined;
const chatProjects = new Map<string, string>();
const listeners = new Set<(entry: LedgerEntry, project: string) => void>();

function errorReason(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function maskValue(value: unknown): unknown {
  if (typeof value === "string") return maskSecrets(value);
  if (Array.isArray(value)) return value.map(maskValue);
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) {
      if (item !== undefined) out[key] = maskValue(item);
    }
    return out;
  }
  return value;
}

function deliver(entry: LedgerEntry, project: string): void {
  for (const listener of listeners) {
    try {
      listener(entry, project);
    } catch {
      // A failing subscriber never interrupts delivery.
    }
  }
}

function makeStartEntry(run: ActiveRun): LedgerEntry {
  const id = clientIdentity();
  return {
    v: 1,
    ts: new Date().toISOString(),
    seq: ++seq,
    run: run.id,
    kind: "run.started",
    mode: run.mode,
    client: id.name,
    version: id.version,
    commit: id.git_commit,
    dirty: id.git_dirty,
    pid: process.pid,
    platform: process.platform,
    node: process.versions.node,
  };
}

function readKeepBudgetMb(project: string): number {
  try {
    const cfg = readProjectConfig(project);
    return cfg.ledgerKeep ?? DEFAULT_LEDGER_KEEP_MB;
  } catch {
    return DEFAULT_LEDGER_KEEP_MB;
  }
}

function tryOpenProject(run: ActiveRun, project: string, pl: ProjectLedger, initialStart: LedgerEntry | undefined): void {
  if (run.defaultProject !== undefined && project === run.defaultProject && !isProjectDir(project)) {
    return;
  }
  const keepMb = readKeepBudgetMb(project);
  try {
    const dir = ledgerDir(project);
    if (keepMb <= 0) {
      if (existsSync(dir)) tidy(dir, keepMb * BYTES_PER_MIB);
      pl.state = "disabled";
      return;
    }
    ensureInScratch(turriDirOf(project), dir);
    tidy(dir, keepMb * BYTES_PER_MIB);
    const stamp = run.startedIso.replace(TIMESTAMP_PUNCTUATION, "-");
    const file = join(dir, `${stamp}-${run.id}-p${process.pid}.jsonl`);
    const startEntry = initialStart ?? makeStartEntry(run);
    appendFileSync(file, `${JSON.stringify(startEntry)}\n`, "utf8");
    pl.file = file;
    pl.state = "open";
  } catch (err) {
    run.warn?.(`turri's ledger for ${project} cannot be written: ${errorReason(err)}`);
    pl.state = "disabled";
  }
}

function appendEntry(run: ActiveRun, project: string, pl: ProjectLedger, entry: LedgerEntry): void {
  if (pl.state !== "open" || pl.file === undefined) return;
  try {
    appendFileSync(pl.file, `${JSON.stringify(entry)}\n`, "utf8");
  } catch (err) {
    run.warn?.(`turri's ledger for ${project} cannot be written, and is not from now on: ${errorReason(err)}`);
    pl.state = "disabled";
  }
}

function ensureProject(run: ActiveRun, project: string): ProjectLedger {
  const existing = run.projects.get(project);
  if (existing !== undefined) {
    if (existing.state === "pending") {
      tryOpenProject(run, project, existing, undefined);
    }
    return existing;
  }
  const pl: ProjectLedger = { state: "pending" };
  run.projects.set(project, pl);
  const startEntry = makeStartEntry(run);
  deliver(startEntry, project);
  tryOpenProject(run, project, pl, startEntry);
  return pl;
}

function recordModelEvent(event: ModelEvent): void {
  const agent: AgentRef = {};
  if (event.role !== undefined) agent.role = event.role;
  if (event.label !== undefined) agent.label = event.label;
  if (event.model !== undefined) agent.model = event.model;
  const place: LedgerPlace = {
    ...(event.job !== undefined ? { job: event.job } : {}),
    ...(Object.keys(agent).length > 0 ? { agent } : {}),
  };
  switch (event.kind) {
    case "call":
      record(
        {
          kind: "model.call",
          ...(event.ms !== undefined ? { ms: event.ms } : {}),
          ...(event.usage !== undefined ? { usage: event.usage } : {}),
        },
        place,
      );
      break;
    case "turn":
      record({ kind: "model.turn" }, place);
      break;
    case "compaction":
      record({ kind: "model.compaction" }, place);
      break;
    case "provider_retry":
      record(
        {
          kind: "provider.retry",
          error: firstLine(event.error ?? "", 300),
          attempt: event.attempt ?? 0,
          of: event.of ?? 0,
          waitMs: event.waitMs ?? 0,
        },
        place,
      );
      break;
    case "provider_stall":
      record({ kind: "provider.stall", waitMs: event.waitMs ?? 0 }, place);
      break;
    case "stopped":
      record({ kind: "turn.stopped", reason: firstLine(event.reason ?? "", 300) }, place);
      break;
  }
}

function stopRun(run: ActiveRun): void {
  if (activeRun !== run) return;
  activeRun = undefined;
  run.unsubModel();
  process.off("exit", run.onExit);
  const ms = Date.now() - run.startedAt;
  for (const [project, pl] of run.projects) {
    if (pl.state === "pending") {
      tryOpenProject(run, project, pl, undefined);
    }
    const endEntry: LedgerEntry = {
      v: 1,
      ts: new Date().toISOString(),
      seq: ++seq,
      run: run.id,
      kind: "run.ended",
      ms,
    };
    appendEntry(run, project, pl, endEntry);
    deliver(endEntry, project);
  }
}

/**
 * Where a chat's events with no place of their own go from now on - its model calls, its tool calls: `project`, or the
 * session's folder again with undefined. A chat capturing a codebase records into the project it writes.
 */
export function recordChatInto(chat: string, project: string | undefined): void {
  if (project === undefined) {
    chatProjects.delete(chat);
  } else {
    chatProjects.set(chat, resolve(project));
  }
}

/**
 * Hear every event from now on, as it is recorded, with the project it is about - while the ledger is on. Returns
 * what stops it. A listener that throws is left out of that event, never the work.
 */
export function onLedgerEvent(listener: (entry: LedgerEntry, project: string) => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Whether turri turns the ledger on as it starts: always, unless TURRI_LEDGER=off. */
export function ledgerWanted(): boolean {
  return process.env.TURRI_LEDGER !== "off";
}

/** This run's id, while the ledger is on. */
export function ledgerRun(): string | undefined {
  return activeRun?.id;
}

/**
 * Start the ledger for this process: from now on, what is recorded is written. `project` is the one events about no
 * project of their own go to. `warn` is told, once a project, when its ledger cannot be written. Returns what stops it.
 */
export function startLedger(options: { mode: string; project?: string; warn?: (message: string) => void }): () => void {
  if (activeRun !== undefined) {
    stopRun(activeRun);
  }
  const startedAt = Date.now();
  const run: ActiveRun = {
    id: randomUUID().slice(0, 8),
    mode: options.mode,
    startedAt,
    startedIso: new Date(startedAt).toISOString(),
    ...(options.project !== undefined ? { defaultProject: resolve(options.project) } : {}),
    ...(options.warn !== undefined ? { warn: options.warn } : {}),
    projects: new Map(),
    unsubModel: () => {},
    onExit: () => {},
  };
  run.unsubModel = onModelEvent(recordModelEvent);
  run.onExit = () => {
    stopRun(run);
  };
  process.on("exit", run.onExit);
  activeRun = run;
  return () => {
    stopRun(run);
  };
}

/** Stop the ledger: each project this run wrote to is told it ended. */
export function stopLedger(): void {
  if (activeRun !== undefined) {
    stopRun(activeRun);
  }
}

/** Record an event: where it happened is the job this code runs for, unless `place` says. Nothing while the ledger is off. */
export function record(event: LedgerEvent, place: LedgerPlace = {}): void {
  const run = activeRun;
  if (run === undefined) return;
  const where = currentPlace();
  const chatId = currentChat()?.id;
  const rawProject = place.project ?? where.project ?? (chatId !== undefined ? chatProjects.get(chatId) : undefined) ?? run.defaultProject;
  if (rawProject === undefined) return;
  const project = resolve(rawProject);
  const pl = ensureProject(run, project);
  const job = place.job ?? where.job;
  const mod = place.module ?? where.module;
  const maskedEvent = maskValue(event) as LedgerEvent;
  const entry: LedgerEntry = {
    v: 1,
    ts: new Date().toISOString(),
    seq: ++seq,
    run: run.id,
    ...(job !== undefined ? { job } : {}),
    ...(mod !== undefined ? { module: mod } : {}),
    ...(place.agent !== undefined ? { agent: place.agent } : {}),
    ...(chatId !== undefined ? { chat: chatId } : {}),
    ...maskedEvent,
  };
  appendEntry(run, project, pl, entry);
  deliver(entry, project);
}

/**
 * Run a healer - the debugger, the diagnosis of a failed pulse - and record it: started, ended with what it found, or
 * failed and why. A healer that fails gives undefined, as it did before it was recorded, but is no longer silent.
 */
export async function healing<T>(healer: string, work: () => Promise<T>, found?: (result: T) => string | undefined): Promise<T | undefined> {
  const startedAt = Date.now();
  record({ kind: "healer.started", healer });
  try {
    const result = await work();
    const finding = result !== undefined ? found?.(result) : undefined;
    record({
      kind: "healer.ended",
      healer,
      ms: Date.now() - startedAt,
      ...(finding !== undefined ? { found: firstLine(finding, 240) } : {}),
    });
    return result;
  } catch (err) {
    record({
      kind: "healer.failed",
      healer,
      ms: Date.now() - startedAt,
      error: firstLine(errorReason(err), 300),
    });
    return undefined;
  }
}

/** A failure's fingerprint, short: two runs failing the same way have the same one. */
export function signatureHash(signature: string): string {
  return createHash("sha1").update(signature, "utf8").digest("hex").slice(0, 12);
}

/** The first line of a text, at most `max` characters: what an event keeps of an error or a reason. */
export function firstLine(text: string, max: number = 200): string {
  const trimmed = text.trim();
  const nl = trimmed.indexOf("\n");
  const line = nl === -1 ? trimmed : trimmed.slice(0, nl);
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}

/** The project's ledger folder. */
export function ledgerDir(project: string): string {
  return join(turriDirOf(resolve(project)), LEDGER_DIR);
}

function isLivePid(pid: number): boolean {
  if (pid === process.pid) return true;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
}

function isProtectedPlainFile(name: string): boolean {
  if (!name.endsWith(".jsonl")) return false;
  const match = PLAIN_PID_PATTERN.exec(name);
  if (!match || match[1] === undefined) return true;
  return isLivePid(Number(match[1]));
}

function listHistoryFiles(dir: string): string[] | undefined {
  try {
    return readdirSync(dir)
      .filter((name) => HISTORY_FILE_PATTERN.test(name))
      .sort();
  } catch {
    return undefined;
  }
}

function compressUnprotected(dir: string, names: string[]): void {
  for (const name of names) {
    if (!name.endsWith(".jsonl") || isProtectedPlainFile(name)) continue;
    const src = join(dir, name);
    try {
      const compressed = gzipSync(readFileSync(src));
      writeFileSync(`${src}.gz`, compressed);
      unlinkSync(src);
    } catch {
      // Ignore individual compression failures.
    }
  }
}

function fileSize(file: string): number {
  try {
    return statSync(file).size;
  } catch {
    return 0;
  }
}

/**
 * Keep the ledger folder within `keepBytes`: the files of runs that have ended gzipped, then the oldest pruned until
 * the rest fit. A run still going - this one, or another turri's in the same project - is never touched.
 */
export function tidy(dir: string, keepBytes: number): void {
  const initial = listHistoryFiles(dir);
  if (initial === undefined) return;
  compressUnprotected(dir, initial);
  const current = listHistoryFiles(dir);
  if (current === undefined) return;
  const items = current.map((name) => {
    const file = join(dir, name);
    return { file, size: fileSize(file), protected: isProtectedPlainFile(name) };
  });
  let total = items.reduce((sum, item) => sum + item.size, 0);
  for (const item of items) {
    if (total <= keepBytes) break;
    if (item.protected) continue;
    try {
      unlinkSync(item.file);
      total -= item.size;
    } catch {
      // Ignore individual deletion failures.
    }
  }
}

function readHistoryFile(file: string, compressed: boolean): string | undefined {
  try {
    const raw = readFileSync(file);
    return compressed ? gunzipSync(raw).toString("utf8") : raw.toString("utf8");
  } catch {
    return undefined;
  }
}

function parseLedgerLine(line: string): LedgerEntry | undefined {
  if (!line.trim()) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(line);
  } catch {
    return undefined;
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return undefined;
  const obj = parsed as Record<string, unknown>;
  if (obj.v !== 1 || typeof obj.kind !== "string") return undefined;
  return parsed as LedgerEntry;
}

function matchesQuery(entry: LedgerEntry, query: LedgerQuery, kinds: Set<string> | undefined, sinceIso: string | undefined): boolean {
  if (query.run !== undefined && entry.run !== query.run) return false;
  if (query.job !== undefined && (typeof entry.job !== "string" || !entry.job.startsWith(query.job))) return false;
  if (kinds !== undefined && !kinds.has(entry.kind)) return false;
  if (sinceIso !== undefined && (typeof entry.ts !== "string" || entry.ts < sinceIso)) return false;
  return true;
}

/** Read supported records oldest first, including unfamiliar textual kinds. Skip invalid lines independently. */
export function readLedger(project: string, query: LedgerQuery = {}): LedgerEntry[] {
  const dir = ledgerDir(project);
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw err;
  }
  const files = names.filter((name) => HISTORY_FILE_PATTERN.test(name)).sort();
  const kinds = query.kinds ? new Set<string>(query.kinds) : undefined;
  const sinceIso = query.since ? query.since.toISOString() : undefined;
  const results: LedgerEntry[] = [];
  for (const name of files) {
    const text = readHistoryFile(join(dir, name), name.endsWith(".gz"));
    if (text === undefined) continue;
    for (const line of text.split("\n")) {
      const entry = parseLedgerLine(line);
      if (entry !== undefined && matchesQuery(entry, query, kinds, sinceIso)) {
        results.push(entry);
      }
    }
  }
  return results;
}
