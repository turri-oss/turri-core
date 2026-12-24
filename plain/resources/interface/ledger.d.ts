// src/ledger/debug-log.ts
// SDK: all exported declarations
declare module "src/ledger/debug-log.ts" {
import type { AgentSessionEvent } from "@earendil-works/pi-coding-agent";
// :Ledger:
// func-id: [start-debug-log, trace-response, trace-tools]
/**
 * Every regeneration agent's whole conversation, streamed to a file of its own as it happens: an agent of a pulse's for as
 * long as the pulse runs - what the diagnosis of a failure reads - and kept after it in debug mode alone (`debug:`,
 * pulse-files.ts); an agent outside a pulse only in debug mode.
 *
 * A job's transcript keeps a tool call's arguments to 600 characters and its result to 2000, and only while pi is
 * running. When an agent goes wrong, what it was actually
 * given and what actually came back is what there is to go on. So each agent a pulse starts -
 * coding, conformance, repair, the plain-steps planner - writes everything to `.turri/debug/`
 * in the project: the system prompt, every prompt, its replies and thinking as they stream, every
 * tool call with its arguments and its whole result, each response's stop reason and usage, and the
 * provider's retries and errors.
 *
 * Each event is on disk the moment it arrives, so a crashed or killed run leaves its log up to
 * the moment it stopped, and `tail -f` follows an agent live. The folder is in the project, not in
 * `plain_modules`, so no agent can read another's log. A log that cannot be written is given up
 * on, never allowed to fail the regeneration.
 */
/** `.turri/debug` in the project: beside `plain_modules`, never inside it. */
export function debugDir(project: string): string;
// :Ledger:
// func-id: [start-debug-log, trace-response, trace-tools]
/**
 * Where the log of an agent working in `cwd` goes: always outside what that agent can reach. In
 * `plain_modules`, or in the project that holds it, that is the project's; an explicit build
 * folder elsewhere is its own fence (see `modulesRootOf`), so its logs go beside it, not in it.
 */
export function debugDirFor(cwd: string): string;
// :Ledger:
// func-id: [start-debug-log, trace-response, trace-tools]
/** The part of a pi session a debug log reads. */
export interface DebuggedSession {
    subscribe(listener: (event: AgentSessionEvent) => void): () => void;
    readonly model?: {
        provider?: string;
        id?: string;
    } | undefined;
    readonly thinkingLevel?: string;
    readonly systemPrompt?: string;
    readonly sessionFile?: string | undefined;
}
// :Ledger:
// func-id: [start-debug-log, trace-response, trace-tools]
export interface DebugLog {
    readonly file: string;
    /** A prompt the agent is sent, whole. */
    prompt(text: string): void;
    /** Something the harness has to say about the turn: that it ended, and how. */
    note(line: string): void;
}
// :Ledger:
// func-id: [start-debug-log, trace-response, trace-tools]
/** The debug log a session is streaming to, if it has one. */
export function debugLogOf(session: object): DebugLog | undefined;
// :Ledger:
// func-id: [start-debug-log, trace-response, trace-tools]
/**
 * Start streaming a session to a log of its own. `label` says what the agent is - `app 3 coding
 * agent` - and names the file.
 */
export function startDebugLog(session: DebuggedSession, options: {
    cwd: string;
    label: string;
    tools?: string[];
}): DebugLog | undefined;
// :Ledger:
// func-id: [start-debug-log, trace-response, trace-tools]
/** Local time of day to the millisecond: when each thing happened, and how long between them. */
export function logStamp(): string;
}

// src/ledger/index.ts
// SDK: all exported declarations
declare module "src/ledger/index.ts" {
// :Ledger:
// func-id: [start-debug-log, trace-response, trace-tools]
export { debugDir, debugLogOf, logStamp, startDebugLog } from "src/ledger/debug-log.ts";
// :Ledger:
// func-id: [summarize-failure, track-run, route-event, record-model, record-healing, read-history, save-run, limit-history]
export { DEFAULT_LEDGER_KEEP_MB, firstLine, healing, ledgerDir, ledgerRun, ledgerWanted, onLedgerEvent, readLedger, record, recordChatInto, signatureHash, startLedger, type AgentRef, type LedgerEntry, type LedgerEvent, type LedgerKind, type LedgerPlace, type LedgerQuery, type PulseCases, type PulseSpec, } from "src/ledger/ledger.ts";
}

// src/ledger/ledger.ts
// SDK: all exported declarations
declare module "src/ledger/ledger.ts" {
import { type UsageReport } from "src/context/index.ts";
import type { DiffWhere } from "src/plain/index.ts";
// :Ledger:
// func-id: [summarize-failure, track-run, route-event, record-model, record-healing, read-history, save-run, limit-history]
/** A functional spec a pulse covers: the module whose memento it is - the pulse's own, or one below it - and its func-id there. */
export interface PulseSpec {
    module: string;
    funcId: string;
}
// :Ledger:
// func-id: [summarize-failure, track-run, route-event, record-model, record-healing, read-history, save-run, limit-history]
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
// :Ledger:
// func-id: [summarize-failure, track-run, route-event, record-model, record-healing, read-history, save-run, limit-history]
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
// :Ledger:
// func-id: [summarize-failure, track-run, route-event, record-model, record-healing, read-history, save-run, limit-history]
/** Megabytes of ledger a project keeps when `ledger-keep:` does not say. */
export const DEFAULT_LEDGER_KEEP_MB = 100;
// :Ledger:
// func-id: [summarize-failure, track-run, route-event, record-model, record-healing, read-history, save-run, limit-history]
/** Who did it: the agent an event is about. */
export interface AgentRef {
    role?: string;
    label?: string;
    model?: string;
}
// :Ledger:
// func-id: [summarize-failure, track-run, route-event, record-model, record-healing, read-history, save-run, limit-history]
/** Every event's own fields, by kind. */
export type LedgerEvent = {
    kind: "run.started";
    mode: string;
    client?: string;
    version: string | null;
    commit: string | null;
    dirty: boolean | null;
    pid: number;
    platform: string;
    node: string;
} | {
    kind: "run.ended";
    ms: number;
} | {
    kind: "chat.opened";
    reopened: boolean;
    role?: string;
} | {
    kind: "notice.put";
    notice: string;
    severity: string;
    module?: string;
} | {
    kind: "notice.over";
    notice: string;
    state: string;
} | {
    kind: "sentinel.asked";
    check: string;
    module: string;
    funcIds: string[];
} | {
    kind: "sentinel.checking";
    module?: string;
    check?: string;
} | {
    kind: "sentinel.paused";
    module: string;
    launch: string;
} | {
    kind: "sentinel.resumed";
    module: string;
    launch: string;
} | {
    kind: "sentinel.refused";
    module?: string;
    check?: string;
    why: string;
} | {
    kind: "launch.started";
    launch: string;
    commit: string;
    pulse?: string;
} | {
    kind: "launch.finished";
    launch: string;
    commit: string;
    status: string;
    ms: number;
} | {
    kind: "launch.left-behind";
    stopped: Array<{
        name: string;
        pid: number;
        module: string;
        url?: string;
    }>;
} | {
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
} | {
    kind: "launch.replaced";
    launch: string;
    by: string;
    byModule: string;
} | {
    kind: "sentinel.concluded";
    verdict: string;
    module?: string;
    check?: string;
} | {
    kind: "chat.closed";
} | {
    kind: "job.queued";
    jobKind: string;
    summary: string;
    pulse?: number;
    title?: string;
    model?: string;
    configModule?: string;
    cases?: PulseCases;
    waitingOn: string[];
    follows?: string;
} | {
    kind: "job.started";
    waitedMs: number;
    logFile?: string;
} | {
    kind: "job.diff";
    diff: string;
    where?: DiffWhere;
} | {
    kind: "job.stage";
    label: string;
} | {
    kind: "job.retried";
    attempt: number;
    of: number;
    failure: string;
} | {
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
} | {
    kind: "loop.halted";
    why: string;
    track: "code" | "conformance";
} | {
    kind: "loop.stopped";
    why: string;
} | {
    kind: "loop.renamed";
    what: "func-id" | "scenario-id";
    from: string;
    to: string;
    spec: string;
} | {
    kind: "planner.failed";
    step: "group" | "place" | "title";
    error: string;
} | {
    kind: "planner.fellBack";
    step: "group" | "place" | "title";
    why: string;
} | {
    kind: "model.call";
    ms?: number;
    usage?: UsageReport;
} | {
    kind: "model.turn";
} | {
    kind: "model.compaction";
} | {
    kind: "provider.retry";
    error: string;
    attempt: number;
    of: number;
    waitMs: number;
} | {
    kind: "provider.stall";
    waitMs: number;
} | {
    kind: "provider.error";
    error: string;
    transient: boolean;
} | {
    kind: "turn.stopped";
    reason: string;
} | {
    kind: "tool.call";
    tool: string;
    ms: number;
    ok: boolean;
    resultChars: number;
} | {
    kind: "script.run";
    script: string;
    exit: number;
    ms: number;
    timedOut: boolean;
    inPlace: boolean;
    mutated?: boolean;
    signature?: string;
} | {
    kind: "gate.round";
    gate: "unit tests" | "conformance" | "regression";
    round: number;
    of: number;
    signature?: string;
} | {
    kind: "review.verdict";
    reviewer: "unit";
    review: number;
    pass: boolean;
    problems: number;
} | {
    kind: "arbiter.ruling";
    upheld: number;
    dismissed: number;
} | {
    kind: "judge.verdict";
    culprit: string;
    round: number;
    reason: string;
} | {
    kind: "guard.refused";
    rule: "repeat" | "budget" | "restricted";
    tool: string;
    times: number;
} | {
    kind: "command.refused";
    rule: string;
} | {
    kind: "audit.putBack";
    putBack: number;
    left: number;
    lost: number;
    conversation: number;
    others?: number;
    kept?: number;
} | {
    kind: "healer.started";
    healer: string;
} | {
    kind: "healer.ended";
    healer: string;
    ms: number;
    found?: string;
} | {
    kind: "healer.failed";
    healer: string;
    ms: number;
    error: string;
} | {
    kind: "history.committed";
    subject: string;
    commit?: string;
} | {
    kind: "history.failed";
    subject: string;
    said: string;
    landing: boolean;
} | {
    kind: "history.reset";
    undone: number;
    paths: string[];
}
/** Where a `build-into:` folder's conformance tests go, chosen - by its agent, with why, or the fallback. */
 | {
    kind: "tests.folderChosen";
    folder: string;
    why?: string;
} | {
    kind: "history.rolledBack";
    why: string;
} | {
    kind: "environment.error";
    missing: string;
    source: string;
    sandbox: boolean;
} | {
    kind: "script.repaired";
    files: string[];
    wrong: string;
    change: string;
};
// :Ledger:
// func-id: [summarize-failure, track-run, route-event, record-model, record-healing, read-history, save-run, limit-history]
export type LedgerKind = LedgerEvent["kind"];
// :Ledger:
// func-id: [summarize-failure, track-run, route-event, record-model, record-healing, read-history, save-run, limit-history]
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
// :Ledger:
// func-id: [summarize-failure, track-run, route-event, record-model, record-healing, read-history, save-run, limit-history]
/** Where an event happened, when not where the code recording it runs: a job's own place is found by itself. */
export interface LedgerPlace {
    project?: string;
    job?: string;
    module?: string;
    agent?: AgentRef;
}
// :Ledger:
// func-id: [summarize-failure, track-run, route-event, record-model, record-healing, read-history, save-run, limit-history]
/**
 * Where a chat's events with no place of their own go from now on - its model calls, its tool calls: `project`, or the
 * session's folder again with undefined. A chat capturing a codebase records into the project it writes.
 */
export function recordChatInto(chat: string, project: string | undefined): void;
// :Ledger:
// func-id: [summarize-failure, track-run, route-event, record-model, record-healing, read-history, save-run, limit-history]
/**
 * Hear every event from now on, as it is recorded, with the project it is about - while the ledger is on. Returns
 * what stops it. A listener that throws is left out of that event, never the work.
 */
export function onLedgerEvent(listener: (entry: LedgerEntry, project: string) => void): () => void;
// :Ledger:
// func-id: [summarize-failure, track-run, route-event, record-model, record-healing, read-history, save-run, limit-history]
/** Whether turri turns the ledger on as it starts: always, unless TURRI_LEDGER=off. */
export function ledgerWanted(): boolean;
// :Ledger:
// func-id: [summarize-failure, track-run, route-event, record-model, record-healing, read-history, save-run, limit-history]
/** This run's id, while the ledger is on. */
export function ledgerRun(): string | undefined;
// :Ledger:
// func-id: [summarize-failure, track-run, route-event, record-model, record-healing, read-history, save-run, limit-history]
/**
 * Start the ledger for this process: from now on, what is recorded is written. `project` is the one events about no
 * project of their own go to. `warn` is told, once a project, when its ledger cannot be written. Returns what stops it.
 */
export function startLedger(options: {
    mode: string;
    project?: string;
    warn?: (message: string) => void;
}): () => void;
// :Ledger:
// func-id: [summarize-failure, track-run, route-event, record-model, record-healing, read-history, save-run, limit-history]
/** Stop the ledger: each project this run wrote to is told it ended. */
export function stopLedger(): void;
// defaults: place={}
// :Ledger:
// func-id: [summarize-failure, track-run, route-event, record-model, record-healing, read-history, save-run, limit-history]
/** Record an event: where it happened is the job this code runs for, unless `place` says. Nothing while the ledger is off. */
export function record(event: LedgerEvent, place?: LedgerPlace): void;
// :Ledger:
// func-id: [summarize-failure, track-run, route-event, record-model, record-healing, read-history, save-run, limit-history]
/**
 * Run a healer - the debugger, the diagnosis of a failed pulse - and record it: started, ended with what it found, or
 * failed and why. A healer that fails gives undefined, as it did before it was recorded, but is no longer silent.
 */
export function healing<T>(healer: string, work: () => Promise<T>, found?: (result: T) => string | undefined): Promise<T | undefined>;
// :Ledger:
// func-id: [summarize-failure, track-run, route-event, record-model, record-healing, read-history, save-run, limit-history]
/** A failure's fingerprint, short: two runs failing the same way have the same one. */
export function signatureHash(signature: string): string;
// defaults: max=200
// :Ledger:
// func-id: [summarize-failure, track-run, route-event, record-model, record-healing, read-history, save-run, limit-history]
/** The first line of a text, at most `max` characters: what an event keeps of an error or a reason. */
export function firstLine(text: string, max?: number): string;
// :Ledger:
// func-id: [summarize-failure, track-run, route-event, record-model, record-healing, read-history, save-run, limit-history]
/** The project's ledger folder. */
export function ledgerDir(project: string): string;
// :Ledger:
// func-id: [summarize-failure, track-run, route-event, record-model, record-healing, read-history, save-run, limit-history]
/**
 * Keep the ledger folder within `keepBytes`: the files of runs that have ended gzipped, then the oldest pruned until
 * the rest fit. A run still going - this one, or another turri's in the same project - is never touched.
 */
export function tidy(dir: string, keepBytes: number): void;
// :Ledger:
// func-id: [summarize-failure, track-run, route-event, record-model, record-healing, read-history, save-run, limit-history]
/** What to read of the ledger. */
export interface LedgerQuery {
    /** A pulse, by its id or the start of it. */
    job?: string;
    run?: string;
    kinds?: LedgerKind[];
    /** Only events at or after this time. */
    since?: Date;
}
// defaults: query={}
// :Ledger:
// func-id: [summarize-failure, track-run, route-event, record-model, record-healing, read-history, save-run, limit-history]
/**
 * The project's ledger, oldest first - every run's, the gzipped ones too, as `query` narrows it. A line that does not
 * parse, or a kind this turri does not know, is skipped: the ledger is read as it is, whatever wrote it.
 */
export function readLedger(project: string, query?: LedgerQuery): LedgerEntry[];
}
