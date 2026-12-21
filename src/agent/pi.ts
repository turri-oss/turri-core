import { setTimeout as delay } from "node:timers/promises";
import { watchTurn, seconds, formatLimit } from "./turn-clock.ts";
import { join, resolve, sep, basename } from "node:path";
import { PACKAGE_ROOT } from "../system/index.ts";
import {
  AgentSession,
  type AgentSessionEvent,
  ModelRegistry,
  ModelRuntime,
  DefaultResourceLoader,
  getAgentDir,
  type ToolDefinition,
  SessionManager,
  createAgentSession,
} from "@earendil-works/pi-coding-agent";
import { runtimeWithProviders, installedProviders } from "../models/index.ts";
import { formatRulesBlock, loadRules, formatPrompt } from "../prompts/index.ts";
import {
  type AgentRole,
  ROLE_THINKING,
  readProjectConfig,
  projectRootOf,
  MODULES_DIR,
  parseModelChoice,
  type ScriptKind,
  debugMode,
  sessionsDir,
  roleModel,
  inheritModel,
  roleTurnLimitMs,
  type ProjectConfig,
  configModuleOf,
} from "../project/index.ts";
import {
  reportActivity,
  reportNow,
  reportModelEvent,
  currentStopSignal,
  JobStoppedError,
  reportTranscript,
  type TranscriptEntry,
  reportAgent,
  describeToolCall,
  describeToolResult,
  reportUsage,
  maskToolResults,
} from "../context/index.ts";
import { withListArguments } from "./list-arguments.ts";
import { type EnvironmentReport, sandboxGapOf, EnvironmentError, checkAgainstScript, ENVIRONMENT_ERROR_TOOL } from "../sandbox/index.ts";
import { environmentErrorTool } from "./environment-error-tool.ts";
import { debugLogOf, record, firstLine, startDebugLog } from "../ledger/index.ts";
import { withOnlyTools, FAILURES_BEFORE_STOP, type CallBudget, guardRepeats } from "./tool-guard.ts";
import { compactIfDue, type Compaction, keepCompacted, compactAtFor } from "./compaction.ts";
import { modelEventOf, takeStopReason, isTurnStopped, agentOf, roleOf, stopTurn, identifyAgent } from "./turn-state.ts";
import { withCacheLifetimes, sendReasoningEffort, shareCachedPrefix } from "./provider-payload.ts";

type ThinkingLevel = Parameters<AgentSession["setThinkingLevel"]>[0];

let thinkingSource: (() => ThinkingLevel | undefined) | undefined;

/**
 * Where sub-agents take their thinking level from: the conversation that started them.
 *
 * The model is inherited explicitly, by name, all the way down. The thinking level is just
 * as much a choice the person made - and left alone pi falls back to its own default, so a
 * conversation turned down for speed would hand every regeneration agent a slower one. Read at
 * the moment each session starts, so a change mid-conversation applies to the next agent.
 */
export function inheritThinkingLevel(source: () => ThinkingLevel | undefined): void {
  thinkingSource = source;
}

/**
 * How hard an agent thinks: the level the config or the model it is given names; else its role's (ROLE_THINKING) - the
 * work thinks little, the judgement more; else the conversation's, for an agent with no role.
 */
export function agentThinking(
  named: ThinkingLevel | undefined,
  role: AgentRole | undefined,
  conversation: () => ThinkingLevel | undefined,
): ThinkingLevel | undefined {
  return named ?? (role !== undefined ? ROLE_THINKING[role] : undefined) ?? conversation();
}

function inheritedThinkingLevel(): ThinkingLevel | undefined {
  try {
    return thinkingSource?.();
  } catch {
    // The conversation it came from is gone - a reload, a resumed session. pi's default is
    // a worse guess than the conversation's level, but a far better one than a failed build.
    return undefined;
  }
}

let providerSource: (() => ModelRegistry | undefined) | undefined;

/**
 * Where sub-agents take the providers pi's extensions registered from: the conversation that started them.
 *
 * A sub-agent is started without extensions (see subAgentResources), so its models are only what pi's own
 * configuration has - models.json and auth.json. A provider an extension registers - a company's own LLM
 * gateway, say - is in the conversation's model registry and nowhere else: the conversation could use its
 * models and a regeneration or skill agent told to use them could not find them. So every sub-agent's model
 * runtime is given the providers the conversation's registry holds when the agent starts - the provider,
 * not the extension that registered it.
 */
export function inheritProviders(source: () => ModelRegistry | undefined): void {
  providerSource = source;
}

/**
 * A model runtime for a sub-agent: pi's configuration, with the providers the conversation's extensions registered - or,
 * with no conversation to take them from (a command run headless), those the person's installed pi extensions register.
 */
async function subAgentModelRuntime(): Promise<ModelRuntime> {
  let source: ModelRegistry | undefined;
  try {
    source = providerSource?.();
  } catch {
    // The conversation it came from is gone: the installed ones, then.
  }
  return runtimeWithProviders(source ?? (await installedProviders()));
}

const RULES_DIR = join(PACKAGE_ROOT, "genome", "rules");

/**
 * What a sub-agent session is made of: pi's resources without any extensions.
 *
 * Left to itself, pi builds every session from the user's configuration - including every
 * installed extension. When turri is installed globally, that means each regeneration agent,
 * judge and skill executor loads a whole second copy of turri inside itself: its
 * tools, its hooks, its job registry, all bound to a session that is thrown away minutes
 * later. That copy then outlives its session in module state and breaks the next one. A
 * sub-agent is given exactly what it needs instead; for agents that work on mementos, that
 * includes the ***plain rules, which otherwise only reached them through that stray copy.
 *
 * Nor any context file. pi puts every AGENTS.md / CLAUDE.md from the agent's folder up - the
 * project's, the user's ~/.pi/agent one - into its system prompt; a regeneration agent works in
 * plain_modules/<module>/code, so it would be given whatever the project says about itself. An
 * agent turri starts sees only what turri gives it. The conversation still loads
 * them, as pi does, and the person's ~/.turri/AGENTS.md before them (`withGlobalAgents` in extension.ts).
 *
 * Nor any of pi's skills. pi lists every skill it finds - the user's, the project's - in the system prompt, for the
 * agent to load when one fits; an agent turri starts has one job, and turri runs its gated skills itself,
 * giving each step to an agent as its task. The conversation keeps them.
 */
export async function subAgentResources(cwd: string, withRules: boolean | readonly string[], system?: string): Promise<DefaultResourceLoader> {
  // Less any the project leaves out (rules-off).
  const rules = withRules
    ? formatRulesBlock(
        loadRules(RULES_DIR, readProjectConfig(projectRootOf(cwd)).rulesOff ?? []).filter((rule) => withRules === true || withRules.includes(rule.name)),
      )
    : "";
  const extra = [rules, system ?? ""].filter((part) => part !== "");
  const loader = new DefaultResourceLoader({
    cwd,
    agentDir: getAgentDir(),
    noExtensions: true,
    noContextFiles: true,
    noSkills: true,
    appendSystemPrompt: extra.length > 0 ? extra : undefined,
  });
  await loader.reload();
  return loader;
}

const CALL_PROGRESS_MS = 500;

/** How much of a tool call's arguments and result the transcript keeps: enough to follow, not the whole file. */
const MAX_TOOL_ARGS = 600;

const MAX_TOOL_RESULT = 2000;

function clipText(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max)}… [${text.length - max} more characters]`;
}

function resultText(result: unknown): string {
  const content = (result as { content?: Array<{ type?: string; text?: string }> } | undefined)?.content;
  if (!Array.isArray(content)) return "";
  return content
    .filter((part) => part.type === "text" && typeof part.text === "string")
    .map((part) => part.text)
    .join("\n");
}

/** Raised when the provider itself failed, rather than the agent producing a poor answer. */
export class ProviderError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ProviderError";
  }
}

/**
 * Run one turn and return the assistant's text, streaming deltas to `onDelta`.
 *
 * A provider failure - no credits, rate limit, bad key - arrives as an assistant message
 * with `stopReason: "error"` and no content. Left alone that looks exactly like an agent
 * that chose to say nothing, and any retry loop above will keep going as if the work were
 * merely unfinished. It is raised instead.
 */
/** For each agent with a shell: where it works, and what it reported the environment lacks, if it did. */
const environmentReports = new WeakMap<AgentSession, { cwd: string; reported: { report?: EnvironmentReport } }>();

/** The agent's turn ended on report_environment_error: the pulse stops with what it said, as it said it. */
function throwIfEnvironmentReported(session: AgentSession): void {
  const entry = environmentReports.get(session);
  const report = entry?.reported.report;
  if (entry === undefined || report === undefined) return;
  entry.reported.report = undefined;
  const parts = resolve(entry.cwd).split(sep);
  const index = parts.lastIndexOf(MODULES_DIR);
  const moduleName = index >= 0 && parts.length > index + 1 ? parts[index + 1]! : basename(resolve(entry.cwd));
  // A file it names that is on this machine: not missing - turri's sandbox hid it, and the fix is a line of config.
  const sandbox = sandboxGapOf([report.missing, report.neededBy, report.shownBy ?? ""].join("\n"), { project: projectRootOf(entry.cwd) });
  throw new EnvironmentError({
    moduleName,
    missing: report.missing,
    neededBy: report.neededBy,
    ...(report.shownBy !== undefined ? { shownBy: report.shownBy } : {}),
    source: "agent",
    ...(sandbox !== undefined ? { sandbox } : {}),
    ...(report.scriptRun !== undefined ? { scriptRun: report.scriptRun } : {}),
  });
}

/** A turn with one thing left to do: every tool but these is refused, the tools the session has left as they are. */
export interface TurnOptions {
  onlyTools?: string[];
}

export async function ask(session: AgentSession, text: string, onDelta?: (delta: string) => void, turn?: TurnOptions): Promise<string> {
  if (turn?.onlyTools === undefined) return askUnrestricted(session, text, onDelta);
  return withOnlyTools(session, turn.onlyTools, () => askUnrestricted(session, text, onDelta));
}

async function askUnrestricted(session: AgentSession, text: string, onDelta?: (delta: string) => void): Promise<string> {
  // Between turns, not during one: the work so far, summed up, once it has got larger than the threshold.
  // The summary keeps no images: they go with the next message again.
  if (await compactIfDue(session)) {
    const images = sessionImages.get(session);
    if (images !== undefined) images.sent = false;
  }
  // A provider that is overloaded or unreachable for a moment is waited out, longer than pi's own
  // retries do, rather than failing the whole run; the agent carries on where it was.
  let prompt = text;
  for (let attempt = 0; ; attempt += 1) {
    try {
      const reply = await askOnce(session, prompt, onDelta);
      throwIfEnvironmentReported(session);
      return reply;
    } catch (error) {
      if (!(error instanceof ProviderError) || !TRANSIENT_PROVIDER_ERROR.test(error.message) || attempt >= PROVIDER_RETRIES) throw error;
      const wait = providerRetryDelay(attempt);
      const shown = `${Math.round(wait / 1000)}s (${attempt + 1} of ${PROVIDER_RETRIES})`;
      reportActivity(`  the model provider is failing for now - trying again in ${shown}`);
      reportNow(`the model provider is failing - trying again in ${shown}`);
      reportModelEvent({ kind: "provider_retry", ...modelEventOf(session), error: error.message, attempt: attempt + 1, of: PROVIDER_RETRIES, waitMs: wait });
      debugLogOf(session)?.note(`provider failing - trying again in ${shown}: ${error.message.slice(0, 200)}`);
      await waitOrStop(wait);
      reportNow(undefined);
      prompt = "Carry on where you were: the model provider failed part-way through your last turn.";
    }
  }
}

/**
 * How many times, after pi's own retries, a turn whose provider failed for a moment is tried again; the first wait,
 * doubled each time up to the longest - 15s, 30s, 1m, 2m, 4m, 5m: an outage of about 13 minutes is waited out.
 */
export const PROVIDER_RETRIES = 6;

export const PROVIDER_RETRY_DELAY_MS = Number(process.env.TURRI_PROVIDER_RETRY_DELAY ?? 15) * 1000;

export const PROVIDER_RETRY_MAX_DELAY_MS = 20 * PROVIDER_RETRY_DELAY_MS;

/** The wait before try `attempt + 1`: doubled each time, up to the longest, with a tenth either way so parallel jobs do not all come back at once. */
export function providerRetryDelay(attempt: number, random = Math.random): number {
  const base = Math.min(PROVIDER_RETRY_DELAY_MS * 2 ** attempt, PROVIDER_RETRY_MAX_DELAY_MS);
  return Math.round(base * (0.9 + 0.2 * random()));
}

/** How long a request to the model may go without anything coming back before the provider is said to be stalling; 0 never. */
export const PROVIDER_STALL_MS = Number(process.env.TURRI_PROVIDER_STALL ?? 120) * 1000;

/** A provider error that passes: overloaded, rate limited, unreachable, timed out, its stream cut off part-way. */
const TRANSIENT_PROVIDER_ERROR =
  /\b(429|500|502|503|504|529)\b|overloaded|high demand|rate.?limit|too many requests|unavailable|fetch failed|network|connection|timed? ?out|ECONNRESET|socket|terminated|truncated|stream ended/i;

/** Wait, unless the job is stopped first. */
async function waitOrStop(ms: number): Promise<void> {
  const stop = currentStopSignal();
  if (stop?.aborted) throw new JobStoppedError();
  try {
    await delay(ms, undefined, { signal: stop });
  } catch (error) {
    if (!stop?.aborted) throw error;
  }
  if (stop?.aborted) throw new JobStoppedError();
}

type TurnEvent<K extends AgentSessionEvent["type"]> = Extract<AgentSessionEvent, { type: K }>;
type Transcript = (entry: TranscriptEntry) => void;

/** Only spoken deltas go to the caller. Paragraph breaks belong to the finished reply alone. */
function assistantStream(transcript: Transcript, onDelta?: (delta: string) => void) {
  let out = "";
  let callChars = 0;
  let lastCallReport = 0;
  function receive(update: TurnEvent<"message_update">["assistantMessageEvent"]) {
    if (update.type === "text_delta") {
      out += update.delta;
      onDelta?.(update.delta);
      transcript({ kind: "text", text: update.delta });
    } else if (update.type === "thinking_delta") {
      transcript({ kind: "thinking", text: update.delta });
    } else if (update.type === "thinking_start") {
      reportNow("thinking");
    } else if (update.type === "text_start") {
      // Each message of the turn its own paragraph: the agent's words between tool calls never run into each other.
      if (out !== "" && !/\s$/.test(out)) out += "\n\n";
      reportNow("writing");
    } else if (update.type === "toolcall_start") {
      callChars = 0;
      reportNow("preparing a tool call");
    } else if (update.type === "toolcall_delta") {
      callChars += update.delta.length;
      const now = Date.now();
      if (now - lastCallReport >= CALL_PROGRESS_MS) {
        lastCallReport = now;
        const block = update.partial.content[update.contentIndex] as { name?: string } | undefined;
        const size = callChars >= 1000 ? `${(callChars / 1000).toFixed(1)}k` : `${callChars}`;
        reportNow(`writing ${block?.name ?? "a tool"} call · ${size} chars`, { keepSince: true });
      }
    }
  }
  return { receive, text: () => out };
}

function toolExecutions(session: AgentSession, transcript: Transcript) {
  // Calls to one tool failing one after another - arguments it refuses, or errors - with nothing going through.
  let failing = 0;
  let failingTool: string | undefined;
  /** When each tool call under way started, by its id: how long it took is recorded as it ends. */
  const toolStarted = new Map<string, number>();
  function start(event: TurnEvent<"tool_execution_start">, stepStarted: number) {
    toolStarted.set(event.toolCallId, Date.now());
    const args = JSON.stringify(event.args ?? {});
    transcript({ kind: "tool", text: `${event.toolName} ${clipText(args, MAX_TOOL_ARGS)}`, full: `${event.toolName} ${args}` });
    const took = Date.now() - stepStarted;
    // Which agent made the call, by its role: several work in one pulse.
    const role = roleOf(session);
    const line = `${role !== undefined ? `(${role}) ` : ""}${describeToolCall(event.toolName, event.args)}`;
    reportActivity(took >= 1000 ? `${line}   (model ${seconds(took)})` : line);
    reportNow(`running ${event.toolName}`);
  }
  function end(event: TurnEvent<"tool_execution_end">) {
    failing = event.isError ? (event.toolName === failingTool ? failing + 1 : 1) : 0;
    failingTool = event.isError ? event.toolName : undefined;
    if (failing >= FAILURES_BEFORE_STOP && !isTurnStopped(session)) {
      // A call its tool refuses never reaches the tool, so no guard on the tools sees it: an agent can
      // make the same bad call, worded a little differently, thousands of times. Its turn ends here, and
      // the harness goes on from there, as after any turn.
      reportActivity(`  stopped the agent's turn: ${failing} ${event.toolName} calls failed in a row`);
      debugLogOf(session)?.note(`turn stopped: ${failing} ${event.toolName} calls failed in a row`);
      stopTurn(session, `${failing} ${event.toolName} calls failed in a row`);
    }
    const output = resultText(event.result);
    const started = toolStarted.get(event.toolCallId);
    toolStarted.delete(event.toolCallId);
    record(
      { kind: "tool.call", tool: event.toolName, ms: started !== undefined ? Date.now() - started : 0, ok: !event.isError, resultChars: output.length },
      { agent: modelEventOf(session) },
    );
    transcript({ kind: "result", text: clipText(output, MAX_TOOL_RESULT), error: event.isError, full: output });
    const line = describeToolResult(event.toolName, event.result, event.isError);
    if (line !== undefined) reportActivity(line);
  }
  return { start, end };
}

/** Only an assistant message supersedes a previous provider error. */
function assistantResult(session: AgentSession, agent: ReturnType<typeof agentOf>, stepStarted: number, event: TurnEvent<"message_end">) {
  const { message } = event;
  if (message.role !== "assistant") return undefined;
  if (message.usage !== undefined) {
    const { input, output, cacheRead, cacheWrite, cost } = message.usage;
    const spent = { input, output, cacheRead, cacheWrite, cost: cost?.total ?? 0 };
    reportUsage(spent);
    if (agent !== undefined) reportAgent({ label: agent.label, usage: spent });
    reportModelEvent({ kind: "call", ...modelEventOf(session), usage: spent, ms: Date.now() - stepStarted });
  }
  return { error: message.stopReason === "error" ? (message.errorMessage ?? "the provider returned an error") : undefined };
}

function turnStream(session: AgentSession, text: string, onDelta?: (delta: string) => void) {
  let providerError: string | undefined;
  // Inside a background job, what the agent is doing is what the person watches - and most
  // of the time that is the model, not a tool. A write takes a millisecond; producing the
  // file it writes takes as long as the model needs to type it out. So the time from the
  // model starting a step to the tool running is shown against the tool, and while it is
  // happening the panel says which part it is at.
  let stepStarted = Date.now();
  takeStopReason(session);
  reportNow("waiting for the model");
  // Every entry says which agent it is from, and what it runs on - for reading one agent at a time.
  const agent = agentOf(session);
  const transcript = (entry: TranscriptEntry) => reportTranscript(agent !== undefined ? { ...entry, agent } : entry);
  // Its task is in its instructions, not in the conversation: the first turn shows it, for reading back.
  const task = pendingTask.get(session);
  pendingTask.delete(session);
  transcript({ kind: "prompt", text: task !== undefined ? `${task}\n\n${text}` : text });
  if (agent !== undefined) reportAgent({ label: agent.label, ...(agent.model !== undefined ? { model: agent.model } : {}), turns: 1 });
  reportModelEvent({ kind: "turn", ...modelEventOf(session) });

  const assistant = assistantStream(transcript, onDelta);
  const tools = toolExecutions(session, transcript);
  function receive(event: AgentSessionEvent) {
    switch (event.type) {
      case "message_update":
        assistant.receive(event.assistantMessageEvent);
        break;
      case "tool_execution_start":
        tools.start(event, stepStarted);
        break;
      case "tool_execution_end":
        tools.end(event);
        stepStarted = Date.now();
        reportNow("waiting for the model");
        break;
      case "message_end": {
        const result = assistantResult(session, agent, stepStarted, event);
        if (result !== undefined) providerError = result.error;
        break;
      }
      case "auto_retry_end":
        if (event.success) providerError = undefined;
    }
  }
  return { receive, text: assistant.text, providerError: () => providerError };
}

function watchProvider(session: AgentSession) {
  // The provider stalling: a request to the model that nothing has come back on - not a token, not an error - for
  // long. Said once for each silence; the turn goes on waiting, its own time limit ending it if it must.
  const activity = { toolsRunning: 0, lastActiveAt: Date.now() };
  let stall: ReturnType<typeof setTimeout> | undefined;
  const watchForStall = (afterMs = PROVIDER_STALL_MS) => {
    if (stall !== undefined) clearTimeout(stall);
    stall =
      activity.toolsRunning > 0 || PROVIDER_STALL_MS <= 0
        ? undefined
        : setTimeout(() => {
            reportModelEvent({ kind: "provider_stall", ...modelEventOf(session), waitMs: PROVIDER_STALL_MS });
            debugLogOf(session)?.note(`the provider has sent nothing back for ${seconds(PROVIDER_STALL_MS)}`);
          }, afterMs);
  };

  function observe(event: AgentSessionEvent, onSessionActivity?: (retryDelayMs?: number) => void) {
    activity.lastActiveAt = Date.now();
    if (event.type === "tool_execution_start") activity.toolsRunning += 1;
    if (event.type === "tool_execution_end") activity.toolsRunning = Math.max(0, activity.toolsRunning - 1);
    // pi tries a failed request again itself first: the provider failing is said then, not only once pi gives up.
    if (event.type === "auto_retry_start") {
      reportModelEvent({
        kind: "provider_retry",
        ...modelEventOf(session),
        error: event.errorMessage,
        attempt: event.attempt,
        of: event.maxAttempts,
        waitMs: event.delayMs,
      });
      watchForStall(event.delayMs + PROVIDER_STALL_MS);
      onSessionActivity?.(event.delayMs);
    } else {
      watchForStall();
      onSessionActivity?.();
    }
  }
  return {
    activity,
    observe,
    watchForStall,
    dispose() {
      if (stall !== undefined) clearTimeout(stall);
    },
  };
}

async function askOnce(session: AgentSession, text: string, onDelta?: (delta: string) => void): Promise<string> {
  const stream = turnStream(session, text, onDelta);
  const provider = watchProvider(session);
  let onSessionActivity: ((retryDelayMs?: number) => void) | undefined;
  const unsubscribe = session.subscribe((event) => {
    provider.observe(event, onSessionActivity);
    stream.receive(event);
  });

  // A job asked to stop: abort the turn in progress, and do not start another. Every
  // agent a job runs goes through here, so this is where a stop reaches all of them.
  const stop = currentStopSignal();
  if (stop?.aborted) {
    unsubscribe();
    reportNow(undefined);
    throw new JobStoppedError();
  }
  const onStop = () => void session.abort();
  stop?.addEventListener("abort", onStop, { once: true });

  // For the agent's log: the whole prompt and how the turn ended; the session streams the rest.
  const debug = debugLogOf(session);
  const turnStarted = Date.now();
  const clock = watchTurn(session, timedSessions.get(session), TURN_GRACE_MS, provider.activity, (ms, how) => {
    const limit = formatLimit(ms);
    reportActivity(`  stopped the agent's turn: its ${limit} are up`);
    debug?.note(`turn stopped: its ${limit} are up${how}`);
    stopTurn(session, `its ${limit} were up`);
  });
  onSessionActivity = clock.activity;
  // What the model is sent, and only that: its task is its system prompt, which the log already holds whole.
  debug?.prompt(text);
  provider.watchForStall();

  try {
    // Its images, when its conversation does not hold them: the first turn, and the first after a compaction.
    const images = sessionImages.get(session);
    const attach = images !== undefined && !images.sent ? images.images : undefined;
    // The log holds what the model is sent as text; an image is not text, so the log says it went too.
    if (attach !== undefined)
      debug?.note(
        `sent with this message: ${attach.length === 1 ? "1 image" : `${attach.length} images`} (${attach.map((image) => image.mimeType).join(", ")})`,
      );
    await session.prompt(text, { expandPromptTemplates: false, ...(attach !== undefined ? { images: attach } : {}) });
    if (images !== undefined) images.sent = true;
  } catch (error) {
    debug?.note(`turn failed after ${seconds(Date.now() - turnStarted)}: ${error instanceof Error ? error.message : String(error)}`);
    throw error;
  } finally {
    clock.dispose();
    provider.dispose();
    unsubscribe();
    stop?.removeEventListener("abort", onStop);
    reportNow(undefined);
  }
  return finishTurn(session, stream, stop, debug, turnStarted);
}

function finishTurn(
  session: AgentSession,
  stream: ReturnType<typeof turnStream>,
  stop: AbortSignal | undefined,
  debug: ReturnType<typeof debugLogOf>,
  turnStarted: number,
): string {
  // turri ended the turn itself - its time was up, the agent went round in a circle: the abort that ended it is its own.
  let out = stream.text();
  const providerError = stream.providerError();
  const stoppedFor = takeStopReason(session);
  if (stoppedFor !== undefined) out = `${out.trim()}\n\n[the turn was stopped: ${stoppedFor}]`.trim();

  if (stop?.aborted) {
    debug?.note(`turn stopped on request after ${seconds(Date.now() - turnStarted)}`);
    throw new JobStoppedError();
  }

  // A turn turri ended is ended, whatever the provider was doing then: what comes back of the abort is not the provider failing.
  if (providerError !== undefined && stoppedFor === undefined) {
    debug?.note(`turn ended with a provider error after ${seconds(Date.now() - turnStarted)}: ${providerError}`);
    record(
      { kind: "provider.error", error: firstLine(providerError, 300), transient: TRANSIENT_PROVIDER_ERROR.test(providerError) },
      { agent: modelEventOf(session) },
    );
    throw new ProviderError(`${session.model?.id ?? "model"}: ${providerError}`);
  }

  debug?.note(`turn finished after ${seconds(Date.now() - turnStarted)}`);
  return out.trim();
}

/**
 * How long one turn of an agent a pulse starts may take: past it, the turn ends where it is and
 * the harness goes on as after any turn - it runs the tests, and judges. The config's `turn-limit:`
 * sets it, in seconds, and each role's in `models:`; 0 turns it off.
 */
export const DEFAULT_TURN_LIMIT_MS = 120 * 1000;

/** How long past the turn limit what is running then - the model answering, a tool - may take to finish. */
export const TURN_GRACE_MS = Number(process.env.TURRI_TURN_GRACE ?? 60) * 1000;

/**
 * For coding and conformance turns past `turn-limit`: how long the stream must stay completely silent (0 tokens and 0
 * running tools) before the turn is ended early, and the hard outer cap at which the turn yields cleanly at the next
 * model request so the harness can compact context and run its test script.
 */
export const TURN_SILENCE_MS = Number(process.env.TURRI_TURN_SILENCE ?? 30) * 1000;

export const TURN_OUTER_CAP_MS = Number(process.env.TURRI_TURN_OUTER_CAP ?? 600) * 1000;

/** A session's task, in its instructions, until its first turn shows it in the transcript. */
const pendingTask = new WeakMap<object, string>();

/** An image an agent is sent with a message. */
export interface AgentImage {
  type: "image";
  data: string;
  mimeType: string;
}

/** A session's images, and whether its conversation holds them now: not at first, nor after a compaction. */
const sessionImages = new WeakMap<object, { images: AgentImage[]; sent: boolean }>();

/**
 * Refuses, before any agent of a job starts, a named model that reads no images when the job's memento links some -
 * rather than once the work is under way. Unnamed, the model is pi's default: `createExecutor` refuses it then.
 */
export async function refuseIfModelIsBlind(modelChoiceText: string | undefined, count: number): Promise<void> {
  if (count === 0) return;
  const chosen = parseModelChoice(modelChoiceText).model;
  const slash = chosen?.indexOf("/") ?? -1;
  if (chosen === undefined || slash === -1) return;
  refuseIfBlind(new ModelRegistry(await subAgentModelRuntime()).find(chosen.slice(0, slash), chosen.slice(slash + 1)), count);
}

/** A model that cannot read images, given images to read. */
export class ModelCannotReadImagesError extends Error {}

/**
 * Stops an agent whose model reads no images being given some: it would work blind from the memento's images. Says
 * which model, and what to do - a coding model that reads images, or the images described in text instead.
 */
export function refuseIfBlind(model: { provider: string; id: string; input?: readonly string[] } | undefined, count: number): void {
  if (model === undefined || model.input?.includes("image") === true) return;
  throw new ModelCannotReadImagesError(
    `The memento links ${count === 1 ? "an image" : `${count} images`} (PNG or JPEG), and ${model.provider}/${model.id} cannot read images. ` +
      "Set coding-model in config.turri.yaml to a model that reads images, or describe what the image shows in a text file and link that instead.",
  );
}

/**
 * What an agent opens with when its task is in its instructions. The task - the memento, how to read it, what to do
 * and the rules - is its system prompt, not its first message: compaction sums up the conversation and never the
 * system prompt, so what the agent works from stays word for word as it was, however long the work runs, and stays
 * in the cached prefix of every call.
 */
export const BEGIN = formatPrompt("agent/begin");

/** The sessions whose turns are timed, and how long each turn may take: the agents a pulse starts, not the conversation or a skill's. */
export interface TurnTimingOptions {
  /** Past `limitMs`, end early only after `silenceMs` with 0 model tokens and 0 running tools. */
  silenceMs?: number;
  /** Hard outer cap (`>= limitMs`) at which the turn yields cleanly before the next model request. */
  maxMs?: number;
}

const timedSessions = new WeakMap<object, { limitMs: number; silenceMs?: number; maxMs?: number }>();

/**
 * Have this session's turns timed, as an agent a pulse starts has: `limitMs` each - its role's in the config - or
 * the default. With `options.silenceMs`, reaching `limitMs` keeps active turns alive until either `silenceMs` of full
 * silence (0 tokens, 0 running tools) or `options.maxMs` is reached.
 */
export function timeTurns(session: object, limitMs?: number, options?: TurnTimingOptions): void {
  const effective = limitMs ?? DEFAULT_TURN_LIMIT_MS;
  timedSessions.set(session, {
    limitMs: effective,
    ...(options?.silenceMs !== undefined ? { silenceMs: options.silenceMs } : {}),
    ...(options?.maxMs !== undefined ? { maxMs: options.maxMs } : {}),
  });
}

/**
 * The executor. One session for the whole skill run, so a retry after a failed
 * gate arrives as a follow-up turn with the critique in it rather than as a cold
 * start that has forgotten what it just wrote.
 */
export async function createExecutor(opts: {
  cwd: string;
  customTools: ToolDefinition[];
  tools: string[];
  /**
   * "provider/model-id", with ":level" for how hard it thinks ("google/gemini-3.1-pro:high"), or
   * ":level" alone for pi's default model. Omitted: whatever pi is configured to use.
   */
  model?: string;
  /** Give it the ***plain rules - for agents that write or edit mementos, not code. */
  rules?: boolean | readonly string[];
  /** Continue the session saved in this file, instead of starting a new one. */
  resumeFrom?: string;
  /** Save its session to disk, debug mode or not: it is picked back up later (a skill's run, resumed). */
  saveSession?: boolean;
  /** Added to its system prompt: its sandbox, above all - what it can reach (see confine.ts sandboxNote). */
  system?: string;
  /**
   * Its task - everything its first prompt used to say: the memento, how to read it, what to do, the rules. It goes
   * into its system prompt, after `system`, so compaction never sums it up; open the session with BEGIN.
   */
  task?: string;
  /** Given, the session keeps working through a job and is compacted between turns once its work gets larger than the threshold. */
  compaction?: Compaction;
  /**
   * What the agent is, e.g. "app 3 coding agent". Given, the agent is one a pulse started: its
   * whole conversation is streamed to a log named after it (see debug-log.ts).
   */
  label?: string;
  /** For an agent with one thing to decide: how many tool calls it has, and the tools that hand the decision over. */
  budget?: CallBudget;
  /**
   * Images its task refers to - the memento's linked images. Sent with its first message, and again after each
   * compaction, which sums them up with the rest. A model that cannot read images is refused, before any work.
   */
  images?: AgentImage[];
  /**
   * For an agent that writes and runs code: the harness's own run of the testing script, which an environment report it
   * makes is checked against before the pulse stops (checkAgainstScript). Only an agent given it has
   * report_environment_error at all.
   */
  checkEnvironment?: { run: () => Promise<{ exitCode: number; output: string }>; script: string; kind: ScriptKind };
  /**
   * What the agent does: its role's model, thinking and turn limit in the config (`models:`) apply - the model over
   * `model`, unless the config names none for the role.
   */
  role?: AgentRole;
}): Promise<AgentSession> {
  // Saved to disk, in the project, for an agent picked back up after the process that ran it is gone - a skill's run -
  // and in debug mode, as the record of what each did. Nothing else reads one back: the rest are kept in memory.
  const project = projectRootOf(opts.cwd);
  const sessionManager =
    opts.resumeFrom !== undefined
      ? SessionManager.open(opts.resumeFrom)
      : opts.saveSession === true || debugMode(project)
        ? SessionManager.create(opts.cwd, sessionsDir(project))
        : SessionManager.inMemory(opts.cwd);
  // An agent that writes and runs code - given the harness's run its reports are checked against - can say the machine
  // lacks what the work needs: its turn ends, and the pulse stops with it. Observers, reviewers and judges cannot.
  const hasShell = opts.customTools.some((tool) => tool.name === "bash") && opts.checkEnvironment !== undefined;
  const reported: { report?: EnvironmentReport } = {};
  const check =
    opts.checkEnvironment !== undefined ? checkAgainstScript(opts.checkEnvironment.run, opts.checkEnvironment.script, opts.checkEnvironment.kind) : undefined;
  const withEnvironmentErrors = hasShell ? [...opts.customTools, environmentErrorTool((report) => (reported.report = report), check)] : opts.customTools;
  const { session } = await createAgentSession({
    cwd: opts.cwd,
    modelRuntime: await subAgentModelRuntime(),
    tools: hasShell ? [...opts.tools, ENVIRONMENT_ERROR_TOOL] : opts.tools,
    // What an agent is shown never holds a credential the project passed: each value is its name (masking.ts).
    customTools: guardRepeats(maskToolResults(withListArguments(withEnvironmentErrors)), () => session, opts.budget),
    sessionManager,
    resourceLoader: await subAgentResources(
      opts.cwd,
      opts.rules ?? false,
      [opts.system, opts.task].filter((part) => part !== undefined && part !== "").join("\n\n") || undefined,
    ),
  });
  if (opts.task !== undefined) pendingTask.set(session, opts.task);
  if (hasShell) environmentReports.set(session, { cwd: opts.cwd, reported });
  if (opts.compaction !== undefined)
    keepCompacted(session, { instructions: opts.compaction.instructions, atTokens: opts.compaction.atTokens ?? compactAtFor(opts.cwd) });

  // Its role's own model and thinking, where the config names them; otherwise what it was given.
  const config = opts.role !== undefined ? configForCwd(opts.cwd) : undefined;
  const fromRole = config !== undefined && opts.role !== undefined ? roleModel(config, opts.role) : undefined;
  const chosen = fromRole !== undefined ? (inheritModel(fromRole, parseModelChoice(opts.model)) ?? {}) : parseModelChoice(opts.model);
  if (chosen.model !== undefined) {
    const model = findModel(session, chosen.model);
    if (model === undefined) {
      throw new Error(
        `Model '${chosen.model}' is not a model pi knows: no such id for that provider. \`turri --list-models <search>\` lists the ones it does; one of your own goes in ~/.pi/agent/models.json.`,
      );
    }
    await session.setModel(withCacheLifetimes(model));
  } else if (session.model !== undefined && withCacheLifetimes(session.model) !== session.model) {
    await session.setModel(withCacheLifetimes(session.model));
  }

  // After the model: switching models picks a thinking level of its own.
  const thinking = agentThinking(chosen.thinking, opts.role, inheritedThinkingLevel);
  if (thinking !== undefined) session.setThinkingLevel(thinking);

  if (opts.images !== undefined && opts.images.length > 0) {
    refuseIfBlind(session.model, opts.images.length);
    sessionImages.set(session, { images: opts.images, sent: false });
  }

  // After both, so the log's header says what it really runs on.
  if (opts.label !== undefined) startDebugLog(session, { cwd: opts.cwd, label: opts.label, tools: opts.tools });
  // An agent a pulse starts - it has a label - has its turns timed: as long as its role's turns may take.
  // Coding and conformance agents keep working past their soft limit while tokens stream or tools run, stopping early
  // after TURN_SILENCE_MS of silence and yielding cleanly at TURN_OUTER_CAP_MS.
  if (opts.label !== undefined) {
    const configured = config !== undefined ? roleTurnLimitMs(config, opts.role) : undefined;
    const effective = configured ?? DEFAULT_TURN_LIMIT_MS;
    const liveness = effective > 0 && (opts.role === "coding" || opts.role === "conformance");
    timeTurns(session, effective, liveness ? { silenceMs: TURN_SILENCE_MS, maxMs: Math.max(effective, TURN_OUTER_CAP_MS) } : undefined);
  }
  sendReasoningEffort(session);
  // An agent given the rules shares them, and pi's prompt before them, with every agent like it: a cache point after
  // them, so its own sandbox, task and folder after are all it writes to the cache.
  const own = [opts.system, opts.task].filter((part) => part !== undefined && part !== "").join("\n\n");
  if (opts.rules !== undefined && opts.rules !== false && own !== "") shareCachedPrefix(session, own);
  identifyAgent(session, opts.label, opts.role);

  return session;
}

/** The config an agent working in `cwd` is under: the project's, with the pulse's module's own file over it. */
function configForCwd(cwd: string): ProjectConfig {
  try {
    const root = projectRootOf(cwd);
    return readProjectConfig(root, configModuleOf(root));
  } catch {
    return {};
  }
}

function findModel(session: AgentSession, modelId: string) {
  const slash = modelId.indexOf("/");
  if (slash === -1) throw new Error(`Model must be "provider/model-id", got "${modelId}"`);
  return new ModelRegistry(session.modelRuntime).find(modelId.slice(0, slash), modelId.slice(slash + 1));
}

/**
 * A judge. Fresh session, one tool, and - deliberately - no access to the
 * executor's transcript. A judge that inherits the actor's reasoning inherits
 * its rationalisations, so it gets the artifact and the rubric, nothing else.
 */
export async function createJudge(opts: {
  cwd: string;
  verdictTool: ToolDefinition;
  modelChoiceText?: string;
  borrowAuthFrom: AgentSession;
  /** Read-only tools the rubric needs. Empty keeps the judge unable to touch anything. */
  extraTools?: string[];
  /** What it judges and by which rubric: its instructions, as an executor's task is. Open the session with BEGIN. */
  task?: string;
}): Promise<{ session: AgentSession; modelNote: string }> {
  const modelRuntime = opts.borrowAuthFrom.modelRuntime;
  // The executor's model and level, unless the gate names a model pi knows - never pi's own default, which may be one
  // the person has no access to.
  let model = opts.borrowAuthFrom.model;
  let thinking: ThinkingLevel | undefined = opts.borrowAuthFrom.thinkingLevel;
  let modelNote = "executor model";

  if (opts.modelChoiceText) {
    // `provider/model-id:level`: the level is how hard it thinks, not part of the model's id.
    const chosen = parseModelChoice(opts.modelChoiceText);
    const modelId = chosen.model ?? "";
    const slash = modelId.indexOf("/");
    if (slash === -1) throw new Error(`gate model must be "provider/model-id", got "${opts.modelChoiceText}"`);
    const found = new ModelRegistry(modelRuntime).find(modelId.slice(0, slash), modelId.slice(slash + 1));
    if (found) {
      model = found;
      thinking = chosen.thinking;
      modelNote = opts.modelChoiceText;
    } else {
      modelNote = `executor model (${opts.modelChoiceText} not configured)`;
    }
  }

  const { session } = await createAgentSession({
    cwd: opts.cwd,
    model,
    modelRuntime,
    tools: [...(opts.extraTools ?? []), "submit_verdict"],
    customTools: withListArguments([opts.verdictTool]),
    sessionManager: SessionManager.inMemory(opts.cwd),
    // Judges assess mementos against the rules, so they have them too.
    resourceLoader: await subAgentResources(opts.cwd, true, opts.task),
  });
  // After the model: a model picks a thinking level of its own.
  if (thinking !== undefined) session.setThinkingLevel(thinking);
  if (opts.task !== undefined) pendingTask.set(session, opts.task);
  return { session, modelNote };
}
