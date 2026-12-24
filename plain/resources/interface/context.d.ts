// src/context/activity.ts
// SDK: all exported declarations
declare module "src/context/activity.ts" {
// :Context:
// func-id: [route-job-activity, scope-stop-signals, summarize-agents, report-model-events, describe-work]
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
    now(label: string | undefined, options?: {
        keepSince?: boolean;
    }): void;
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
// :Context:
// func-id: [route-job-activity, scope-stop-signals, summarize-agents, report-model-events, describe-work]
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
// :Context:
// func-id: [route-job-activity, scope-stop-signals, summarize-agents, report-model-events, describe-work]
/** Say which functional spec is being built now - shown with the job, and in its transcript. */
export function reportSpec(spec: BuildingSpec | undefined): void;
// :Context:
// func-id: [route-job-activity, scope-stop-signals, summarize-agents, report-model-events, describe-work]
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
// :Context:
// func-id: [route-job-activity, scope-stop-signals, summarize-agents, report-model-events, describe-work]
/** Say the memento contradicts itself, to the job this runs for. */
export function reportSpecConflict(conflict: SpecConflict): void;
// :Context:
// func-id: [route-job-activity, scope-stop-signals, summarize-agents, report-model-events, describe-work]
/** Raised inside a job that was asked to stop, so the work unwinds instead of carrying on. */
export class JobStoppedError extends Error {
    constructor();
}
// :Context:
// func-id: [route-job-activity, scope-stop-signals, summarize-agents, report-model-events, describe-work]
/** The stop signal of the job this code is running for - else of the work outside a job it runs for - if there is one. */
export function currentStopSignal(): AbortSignal | undefined;
// :Context:
// func-id: [route-job-activity, scope-stop-signals, summarize-agents, report-model-events, describe-work]
/** Run work for no job that `signal` stops: every agent under it ends its turn, and the work unwinds with JobStoppedError. */
export function withStopSignal<T>(signal: AbortSignal | undefined, run: () => Promise<T>): Promise<T>;
// :Context:
// func-id: [route-job-activity, scope-stop-signals, summarize-agents, report-model-events, describe-work]
/**
 * What work under withStopSignal hands on to the session - the work loop, the job registry - with each of its methods
 * run clear of that signal: a pulse or a plan started from a skill outlives the skill being stopped.
 */
export function clearOfStop<T extends object>(given: T): T;
// :Context:
// func-id: [route-job-activity, scope-stop-signals, summarize-agents, report-model-events, describe-work]
/** The job this code is running for, if it is running for one. */
export function currentJob(): {
    id: string;
    kind: string;
    summary: string;
} | undefined;
// :Context:
// func-id: [route-job-activity, scope-stop-signals, summarize-agents, report-model-events, describe-work]
/**
 * Run work for no job in a project's module: what it records - its agents' model calls - goes to that project's ledger,
 * not to the folder turri was started in.
 */
export function withPlace<T>(place: {
    project: string;
    module?: string;
}, run: () => T): T;
// :Context:
// func-id: [route-job-activity, scope-stop-signals, summarize-agents, report-model-events, describe-work]
/** Where this code runs: the job it runs for, its project and its module - each when it runs for one. */
export function currentPlace(): {
    job?: string;
    project?: string;
    module?: string;
};
// :Context:
// func-id: [route-job-activity, scope-stop-signals, summarize-agents, report-model-events, describe-work]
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
// :Context:
// func-id: [route-job-activity, scope-stop-signals, summarize-agents, report-model-events, describe-work]
export function reportTranscript(entry: TranscriptEntry): void;
// :Context:
// func-id: [route-job-activity, scope-stop-signals, summarize-agents, report-model-events, describe-work]
/** The part of a model response's usage a job adds up. */
export interface UsageReport {
    input: number;
    output: number;
    cacheRead: number;
    cacheWrite: number;
    cost: number;
}
// :Context:
// func-id: [route-job-activity, scope-stop-signals, summarize-agents, report-model-events, describe-work]
/**
 * What a stage is about, said so the person knows what the name is: "module backend", or "functional spec
 * backend:add-task". A stage leads with it: `${unitOf(moduleName, funcId)}: running the tests`.
 */
export function unitOf(moduleName: string, funcId?: string): string;
// :Context:
// func-id: [route-job-activity, scope-stop-signals, summarize-agents, report-model-events, describe-work]
export function reportUsage(usage: UsageReport): void;
// :Context:
// func-id: [route-job-activity, scope-stop-signals, summarize-agents, report-model-events, describe-work]
/** What one agent of a job did, added to what it did before: counted by its label. */
export interface AgentReport {
    label: string;
    model?: string;
    turns?: number;
    compactions?: number;
    usage?: UsageReport;
}
// :Context:
// func-id: [route-job-activity, scope-stop-signals, summarize-agents, report-model-events, describe-work]
/** Each agent of a job, as the job adds it up: how many turns it took, how often its work was compacted, what it cost. */
export interface AgentTally {
    label: string;
    model?: string;
    turns: number;
    compactions: number;
    usage: UsageReport;
}
// :Context:
// func-id: [route-job-activity, scope-stop-signals, summarize-agents, report-model-events, describe-work]
export function reportAgent(report: AgentReport): void;
// :Context:
// func-id: [route-job-activity, scope-stop-signals, summarize-agents, report-model-events, describe-work]
/** Add one agent report to a job's tally, by label - its first report starts its row. */
export function addAgentReport(tallies: AgentTally[], report: AgentReport): void;
// :Context:
// func-id: [route-job-activity, scope-stop-signals, summarize-agents, report-model-events, describe-work]
/** A job's agents, a line each: "app 1 reviewer · 3 turns · 1 compaction · 210.4k tok · $0.41". */
export function describeAgents(tallies: AgentTally[]): string[];
// :Context:
// func-id: [route-job-activity, scope-stop-signals, summarize-agents, report-model-events, describe-work]
/** "1.2k tok · $0.03", or "" when nothing has been spent yet. */
export function describeUsage(usage: UsageReport | undefined): string;
// :Context:
// func-id: [route-job-activity, scope-stop-signals, summarize-agents, report-model-events, describe-work]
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
// :Context:
// func-id: [route-job-activity, scope-stop-signals, summarize-agents, report-model-events, describe-work]
/** Hear of every model call, turn and compaction from now on. Returns what stops it. */
export function onModelEvent(listener: (event: ModelEvent) => void): () => void;
// :Context:
// func-id: [route-job-activity, scope-stop-signals, summarize-agents, report-model-events, describe-work]
/**
 * The model provider failing or stalling, in a line for the person: the chat's notification, a headless run's console.
 * A turn turri stopped itself is the work going its normal course - kept in the activity, the pulse's log and the run
 * report, not said.
 */
export function describeTurnIncident(event: ModelEvent): string | undefined;
// :Context:
// func-id: [route-job-activity, scope-stop-signals, summarize-agents, report-model-events, describe-work]
export function reportModelEvent(event: Omit<ModelEvent, "job">): void;
// :Context:
// func-id: [route-job-activity, scope-stop-signals, summarize-agents, report-model-events, describe-work]
export function withActivity<T>(sink: ActivitySink, run: () => Promise<T>): Promise<T>;
// :Context:
// func-id: [route-job-activity, scope-stop-signals, summarize-agents, report-model-events, describe-work]
export function reportStage(label: string): void;
// :Context:
// func-id: [route-job-activity, scope-stop-signals, summarize-agents, report-model-events, describe-work]
export function reportActivity(line: string): void;
// :Context:
// func-id: [route-job-activity, scope-stop-signals, summarize-agents, report-model-events, describe-work]
/** Say something about the machinery under the work: shown as activity, and kept in the job's log, which the activity is not. */
export function reportNote(line: string): void;
// :Context:
// func-id: [route-job-activity, scope-stop-signals, summarize-agents, report-model-events, describe-work]
/** Say something for the job's log alone: the machinery, not what its agents are doing. */
export function reportLogNote(line: string): void;
// :Context:
// func-id: [route-job-activity, scope-stop-signals, summarize-agents, report-model-events, describe-work]
export function reportNow(label: string | undefined, options?: {
    keepSince?: boolean;
}): void;
// :Context:
// func-id: [route-job-activity, scope-stop-signals, summarize-agents, report-model-events, describe-work]
/**
 * Paths as they are inside `plain_modules`: everything up to and including it left out, wherever
 * a path to it appears - `/Users/…/project/plain_modules/app/code/main.py` is `app/code/main.py`.
 * The rest of the path is the same for every line, and is what pushes the part that differs off
 * the end of it.
 */
export function withinModules(text: string): string;
// :Context:
// func-id: [route-job-activity, scope-stop-signals, summarize-agents, report-model-events, describe-work]
/** A tool call as one short line. Unknown tools still show up, by name. */
export function describeToolCall(name: string, args: Record<string, unknown> | undefined): string;
// :Context:
// func-id: [route-job-activity, scope-stop-signals, summarize-agents, report-model-events, describe-work]
/** The outcome of a test run, or nothing for tools whose outcome is not worth a line. */
export function describeToolResult(name: string, result: unknown, isError: boolean): string | undefined;
}

// src/context/chat-scope.ts
// SDK: all exported declarations
declare module "src/context/chat-scope.ts" {
// :Context:
// func-id: track-chat
/**
 * The chat a piece of work runs for: its tools, its commands, its event handlers - and what they start, a pulse
 * queued from them among it. A turri session holds several chats (chats.ts); what each keeps for itself rides along
 * with its work here: its id, which pulses and the ledger's events carry.
 */
export interface ChatScope {
    id: string;
    /** The questions it asks now, each with what declines it: a host declines them with `Turri.decline`. */
    readonly asking: Set<() => void>;
}
// :Context:
// func-id: track-chat
/** The chat this code runs for - undefined outside every chat: the command line, a test. */
export function currentChat(): ChatScope | undefined;
// :Context:
// func-id: track-chat
/** Run `work` for `chat`: what it starts, and what that starts, is the chat's. */
export function inChat<T>(chat: ChatScope, work: () => T): T;
}

// src/context/client.ts
// SDK: all exported declarations
declare module "src/context/client.ts" {
// :Context:
// func-id: identify-client
/**
 * Who runs turri: the front end's own name and version - turri's CLI, a desktop app, an editor's extension - as it says
 * it when it opens a session. The banner shows it, and the ledger and a run's report record it. Without one, it is the
 * core itself.
 */
export interface ClientInfo {
    /** The front end's name: `turri`, `turri desktop`. */
    name: string;
    version: string;
    /** The commit it runs from, when it runs from a clone - and whether the clone has changes on it. */
    commit?: string;
    changed?: boolean;
    /**
     * How it runs turri this time, in its own word - the ledger's `run.started` records it as the run's `mode`: `chat`
     * for a conversation in a terminal, `regenerate` for a command run unattended, `host` for a desktop app. Without one,
     * `frontend` - or `unattended`, with no front end.
     */
    mode?: string;
}
// :Context:
// func-id: identify-client
/** What is recorded of who ran turri. */
export interface Identity {
    name: string;
    version: string | null;
    git_commit: string | null;
    git_dirty: boolean | null;
}
// :Context:
// func-id: identify-client
/** The session's front end, said as it opens - undefined as it closes. */
export function setClient(info: ClientInfo | undefined): void;
// :Context:
// func-id: identify-client
/** Who runs turri now: the session's front end, else the core. */
export function clientIdentity(): Identity;
}

// src/context/index.ts
// SDK: all exported declarations
declare module "src/context/index.ts" {
// :Context:
// func-id: [route-job-activity, scope-stop-signals, summarize-agents, report-model-events, describe-work]
export { addAgentReport, clearOfStop, currentJob, currentPlace, currentStopSignal, describeAgents, describeToolCall, describeToolResult, describeTurnIncident, describeUsage, JobStoppedError, onModelEvent, reportActivity, reportAgent, reportLogNote, reportModelEvent, reportNote, reportNow, reportSpec, reportSpecConflict, reportStage, reportTranscript, reportUsage, unitOf, withActivity, withPlace, withStopSignal, type ActivitySink, type AgentReport, type AgentTally, type BuildingSpec, type ModelEvent, type SpecConflict, type TranscriptEntry, type UsageReport, } from "src/context/activity.ts";
// :Context:
// func-id: track-chat
export { currentChat, inChat, type ChatScope } from "src/context/chat-scope.ts";
// :Context:
// func-id: identify-client
export { clientIdentity, setClient, type ClientInfo } from "src/context/client.ts";
// :Context:
// func-id: [mask-secrets, mask-tool-output]
export { maskSecrets, maskingStream, maskToolResults, registerSecrets } from "src/context/masking.ts";
// :Context:
// func-id: clean-pulse-files
export { pulseEnded, pulseWrote } from "src/context/pulse-files.ts";
}

// src/context/masking.ts
// SDK: all exported declarations
declare module "src/context/masking.ts" {
import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
// :Context:
// func-id: [mask-secrets, mask-tool-output]
/** Mask these values, by name, from now on. */
export function registerSecrets(values: Record<string, string>): void;
// :Context:
// func-id: [mask-secrets, mask-tool-output]
/** For tests: mask nothing. */
export function forgetSecretsForTests(): void;
// :Context:
// func-id: [mask-secrets, mask-tool-output]
/** `text` with every registered value replaced by its name. */
export function maskSecrets(text: string): string;
// :Context:
// func-id: [mask-secrets, mask-tool-output]
/**
 * A stream that masks what passes through it before `onData` sees it: the end of each chunk is held back - as long as
 * the longest value, less one - until the next shows whether a value runs across them. `end` lets the rest out.
 */
export function maskingStream(onData: (data: Buffer) => void): {
    write(data: Buffer): void;
    end(): void;
};
type AnyTool = ToolDefinition<any, any, any>;
// :Context:
// func-id: [mask-secrets, mask-tool-output]
/** The tools, each result they return - and each error they throw, a refusal - masked before the agent sees it. */
export function maskToolResults<T extends AnyTool>(tools: T[]): T[];
// :Context:
// func-id: [mask-secrets, mask-tool-output]
export {};
}

// src/context/pulse-files.ts
// SDK: all exported declarations
declare module "src/context/pulse-files.ts" {
// defaults: job=currentJob()?.id
// :Context:
// func-id: clean-pulse-files
/** A file the running pulse wrote for a person to read - removed as it ends, unless in debug mode. Outside a pulse, nothing. */
export function pulseWrote(file: string, job?: string | undefined): void;
// :Context:
// func-id: clean-pulse-files
/**
 * A pulse has ended. Unless the project is in debug mode, what it wrote for a person goes - its files, and its module's
 * temporary folder and the copies of its linked files its agents read (`resourceFolderOf`) - and so do the dependencies installed in the modules below its own in its chain. `lanes` are the
 * pulse's (`plain_modules/<module>` of its whole chain), still held: no other pulse works in them. Returns whether
 * everything was kept.
 */
export function pulseEnded(options: {
    job: string;
    project: string;
    module?: string;
    lanes: string[];
}): boolean;
}
