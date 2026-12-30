// Streaming per-session debug logs for regeneration and debug-mode agents.
// func-id: [start-debug-log, trace-response, trace-tools]

import type { AgentSessionEvent } from "@earendil-works/pi-coding-agent";
import { appendFileSync, existsSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { currentJob, maskSecrets, pulseWrote, reportActivity, reportTranscript } from "../context/index.ts";
import { debugMode, ensureInScratch, MODULES_DIR, projectRootOf, scratchDir, turriDirOf } from "../project/index.ts";

const DEBUG_DIR = "debug";
const DIVIDER = "=".repeat(24);
const TIMESTAMP_PUNCTUATION = /[:.]/g;
const UNSAFE_LABEL_CHARS = /[^\w.-]+/g;
const LABEL_EDGE_HYPHENS = /^-+|-+$/g;
const CUTOFF_REASONS = new Set(["error", "aborted", "length"]);

const sessionLogs = new WeakMap<object, DebugLog>();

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
export function debugDir(project: string): string {
  return join(turriDirOf(project), DEBUG_DIR);
}

/**
 * Where the log of an agent working in `cwd` goes: always outside what that agent can reach. In
 * `plain_modules`, or in the project that holds it, that is the project's; an explicit build
 * folder elsewhere is its own fence (see `modulesRootOf`), so its logs go beside it, not in it.
 */
export function debugDirFor(cwd: string): string {
  const resolved = resolve(cwd);
  if (existsSync(join(resolved, MODULES_DIR))) {
    return debugDir(resolved);
  }
  return join(scratchDir(resolved), DEBUG_DIR);
}

/** The part of a pi session a debug log reads. */
export interface DebuggedSession {
  subscribe(listener: (event: AgentSessionEvent) => void): () => void;
  readonly model?:
    | {
        provider?: string;
        id?: string;
      }
    | undefined;
  readonly thinkingLevel?: string;
  readonly systemPrompt?: string;
  readonly sessionFile?: string | undefined;
}

export interface DebugLog {
  readonly file: string;
  /** A prompt the agent is sent, whole. */
  prompt(text: string): void;
  /** Something the harness has to say about the turn: that it ended, and how. */
  note(line: string): void;
}

/** The debug log a session is streaming to, if it has one. */
export function debugLogOf(session: object): DebugLog | undefined {
  return sessionLogs.get(session);
}

/** Local time of day to the millisecond: when each thing happened, and how long between them. */
export function logStamp(): string {
  const now = new Date();
  const hh = String(now.getHours()).padStart(2, "0");
  const mm = String(now.getMinutes()).padStart(2, "0");
  const ss = String(now.getSeconds()).padStart(2, "0");
  const ms = String(now.getMilliseconds()).padStart(3, "0");
  return `[${hh}:${mm}:${ss}.${ms}]`;
}

function errorReason(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function formatDuration(ms: number): string {
  if (ms < 1000) return `${ms}ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`;
  const mins = Math.floor(ms / 60_000);
  const secs = Math.round((ms % 60_000) / 1000);
  return `${mins}m ${secs}s`;
}

function indent(text: string): string {
  const stripped = text.replace(/\n+$/, "");
  if (!stripped) return "";
  return `${stripped
    .split("\n")
    .map((line) => `    ${line}`)
    .join("\n")}\n`;
}

function formatArgs(args: unknown): string {
  if (args === undefined) return "";
  if (args === null || typeof args !== "object" || Array.isArray(args)) {
    return indent(JSON.stringify(args));
  }
  let out = "";
  for (const [key, value] of Object.entries(args)) {
    if (typeof value === "string") {
      out += value.includes("\n") ? `  ${key}:\n${indent(value)}` : `  ${key}: ${value}\n`;
    } else {
      out += `  ${key}: ${JSON.stringify(value)}\n`;
    }
  }
  return out;
}

function formatResultPart(part: unknown): string {
  if (part !== null && typeof part === "object") {
    const record = part as { type?: unknown; text?: unknown };
    if (record.type === "text" && typeof record.text === "string") {
      return record.text;
    }
    const kind = typeof record.type === "string" && record.type ? record.type : "unknown";
    return `[${kind} content]`;
  }
  return "[unknown content]";
}

function formatResult(result: unknown): string {
  if (result === undefined) return "";
  if (result !== null && typeof result === "object" && Array.isArray((result as { content?: unknown }).content)) {
    const content = (result as { content: unknown[] }).content;
    return indent(content.map(formatResultPart).join("\n"));
  }
  return indent(JSON.stringify(result));
}

function formatHeader(
  session: DebuggedSession,
  options: { cwd: string; label: string; tools?: string[] },
  startedIso: string,
  job: { id: string; kind: string; summary: string } | undefined,
): string {
  const modelRef = session.model?.id ? `${session.model.provider || "?"}/${session.model.id}` : "pi's default";
  const thinkingSuffix = session.thinkingLevel !== undefined ? ` · thinking ${session.thinkingLevel}` : "";
  const jobText = job ? `${job.id} · ${job.kind} · ${job.summary}` : "none - run from the command line, or waited on";
  const lines = [
    `turri debug log · ${options.label}`,
    `started   ${startedIso}`,
    `job       ${jobText}`,
    `model     ${modelRef}${thinkingSuffix}`,
    `cwd       ${options.cwd}`,
    `session   ${session.sessionFile || "not saved"}`,
  ];
  if (options.tools !== undefined) {
    lines.push(`tools     ${options.tools.join(", ")}`);
  }
  const promptBlock = session.systemPrompt ? `\n${DIVIDER} system prompt ${DIVIDER}\n${session.systemPrompt}\n` : "";
  return `${lines.join("\n")}\n${promptBlock}`;
}

function createLogFile(dir: string, startedIso: string, label: string, content: string): string {
  ensureInScratch(dirname(dir), dir);
  const stamp = startedIso.replace(TIMESTAMP_PUNCTUATION, "-");
  const cleanLabel = label.replace(UNSAFE_LABEL_CHARS, "-").replace(LABEL_EDGE_HYPHENS, "").slice(0, 80) || "agent";
  const masked = maskSecrets(content);
  let file = join(dir, `${stamp}-${cleanLabel}.log`);
  let attempt = 1;
  for (;;) {
    try {
      writeFileSync(file, masked, { encoding: "utf8", flag: "wx" });
      return file;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "EEXIST") {
        attempt += 1;
        file = join(dir, `${stamp}-${cleanLabel}-${attempt}.log`);
        continue;
      }
      throw err;
    }
  }
}

interface MessageUsageLike {
  input?: unknown;
  output?: unknown;
  cacheRead?: unknown;
  cacheWrite?: unknown;
  cost?: { total?: unknown };
}

interface MessageEndLike {
  role?: unknown;
  stopReason?: unknown;
  errorMessage?: unknown;
  content?: unknown;
  usage?: MessageUsageLike;
}

function formatUsageDetails(usage: MessageUsageLike): string[] {
  const details = [
    `tokens: ${String(usage.input)} in, ${String(usage.output)} out, ${String(usage.cacheRead)} cache read, ${String(usage.cacheWrite)} cache write`,
  ];
  if (typeof usage.cost?.total === "number") {
    details.push(`$${usage.cost.total.toFixed(4)}`);
  }
  return details;
}

function logCutoffToolCalls(content: unknown, write: (text: string) => void): void {
  if (!Array.isArray(content)) return;
  for (const part of content) {
    if (part === null || typeof part !== "object") continue;
    const call = part as { type?: unknown; name?: unknown; arguments?: unknown };
    if (call.type !== "toolCall") continue;
    const name = typeof call.name === "string" && call.name ? call.name : "a tool";
    write(`${logStamp()} (cut off, not run) → ${name}\n${formatArgs(call.arguments ?? {})}`);
  }
}

function formatMessageEnd(message: MessageEndLike, write: (text: string) => void): void {
  if (message.role !== "assistant") return;
  const stopReason = typeof message.stopReason === "string" && message.stopReason ? message.stopReason : "unknown";
  const parts = [`stop: ${stopReason}`, ...(message.usage ? formatUsageDetails(message.usage) : [])];
  write(`\n${logStamp()} end of response · ${parts.join(" · ")}\n`);
  if (message.errorMessage !== undefined) {
    write(`${logStamp()} error: ${String(message.errorMessage)}\n`);
  }
  if (CUTOFF_REASONS.has(stopReason)) {
    logCutoffToolCalls(message.content, write);
  }
}

interface StreamState {
  streamedChars: number;
  toolCount: number;
  openTools: Map<string, { n: number; startedAt: number }>;
}

function handleMessageUpdate(event: Extract<AgentSessionEvent, { type: "message_update" }>, state: StreamState, write: (text: string) => void): void {
  const sub = event.assistantMessageEvent;
  switch (sub.type) {
    case "text_start":
      state.streamedChars = 0;
      write(`\n${logStamp()} reply\n`);
      break;
    case "thinking_start":
      state.streamedChars = 0;
      write(`\n${logStamp()} thinking\n`);
      break;
    case "text_delta":
    case "thinking_delta":
      state.streamedChars += sub.delta.length;
      write(sub.delta);
      break;
    case "text_end":
    case "thinking_end":
      write(state.streamedChars === 0 && sub.content ? `${sub.content}\n` : "\n");
      state.streamedChars = 0;
      break;
  }
}

function handleToolEnd(event: Extract<AgentSessionEvent, { type: "tool_execution_end" }>, state: StreamState, write: (text: string) => void): void {
  const started = state.openTools.get(event.toolCallId);
  if (started) state.openTools.delete(event.toolCallId);
  const numPrefix = started ? `#${started.n} ` : "";
  const outcome = event.isError ? "failed" : "done";
  const durSuffix = started ? ` · ${formatDuration(Date.now() - started.startedAt)}` : "";
  write(`\n${logStamp()} ← ${numPrefix}${event.toolName} ${outcome}${durSuffix}\n${formatResult(event.result)}`);
}

function handleSessionEvent(event: AgentSessionEvent, state: StreamState, write: (text: string) => void): void {
  switch (event.type) {
    case "message_update":
      handleMessageUpdate(event, state, write);
      break;
    case "message_end":
      formatMessageEnd(event.message, write);
      break;
    case "tool_execution_start": {
      state.toolCount += 1;
      state.openTools.set(event.toolCallId, { n: state.toolCount, startedAt: Date.now() });
      write(`\n${logStamp()} → #${state.toolCount} ${event.toolName}\n${formatArgs(event.args)}`);
      break;
    }
    case "tool_execution_end":
      handleToolEnd(event, state, write);
      break;
    case "auto_retry_start":
      write(`\n${logStamp()} provider retry ${event.attempt} of ${event.maxAttempts} in ${formatDuration(event.delayMs)}: ${event.errorMessage}\n`);
      break;
    case "auto_retry_end": {
      const suffix = event.finalError ? `: ${event.finalError}` : "";
      const outcome = event.success ? "succeeded" : `gave up${suffix}`;
      write(`${logStamp()} provider retry ${outcome}\n`);
      break;
    }
    case "compaction_start":
      write(`\n${logStamp()} compacting the context (${event.reason})\n`);
      break;
    case "compaction_end": {
      const failure = event.errorMessage ? `failed: ${event.errorMessage}` : "done";
      const outcome = event.aborted ? "aborted" : failure;
      write(`${logStamp()} compaction ${outcome}\n`);
      break;
    }
  }
}

/**
 * Start streaming a session to a log of its own. `label` says what the agent is - `app 3 coding
 * agent` - and names the file.
 */
export function startDebugLog(
  session: DebuggedSession,
  options: {
    cwd: string;
    label: string;
    tools?: string[];
  },
): DebugLog | undefined {
  const job = currentJob();
  const resolvedCwd = resolve(options.cwd);
  const projectRoot = existsSync(join(resolvedCwd, MODULES_DIR)) ? resolvedCwd : projectRootOf(options.cwd);
  if (!job && !debugMode(projectRoot)) {
    return undefined;
  }
  const startedIso = new Date().toISOString();
  const header = formatHeader(session, options, startedIso, job);
  let file: string;
  try {
    file = createLogFile(debugDirFor(options.cwd), startedIso, options.label, header);
  } catch (err) {
    reportActivity(`debug log not started: ${errorReason(err)}`);
    return undefined;
  }
  pulseWrote(file);
  reportTranscript({ kind: "stage", text: `debug log: ${file}` });

  let broken = false;
  const write = (text: string): void => {
    if (broken) return;
    try {
      appendFileSync(file, maskSecrets(text), "utf8");
    } catch (err) {
      broken = true;
      reportActivity(`debug log stopped: ${errorReason(err)}`);
    }
  };

  let promptCount = 0;
  const log: DebugLog = {
    file,
    prompt(text: string): void {
      promptCount += 1;
      write(`\n\n${DIVIDER} prompt ${promptCount} · ${logStamp()} ${DIVIDER}\n${text}\n`);
    },
    note(line: string): void {
      write(`\n${logStamp()} ${line}\n`);
    },
  };

  sessionLogs.set(session, log);
  const state: StreamState = { streamedChars: 0, toolCount: 0, openTools: new Map() };
  session.subscribe((event) => {
    if (broken) return;
    try {
      handleSessionEvent(event, state, write);
    } catch (err) {
      write(`\n${logStamp()} (an event could not be logged: ${errorReason(err)})\n`);
    }
  });
  return log;
}
