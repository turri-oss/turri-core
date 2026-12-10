import { dirname, join, resolve } from "node:path";
import { defineTool, type ExtensionAPI, type ExtensionContext, type ToolDefinition } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { PULSE_CHECKPOINT_MESSAGE, sendChatMessage } from "./chat-entries.ts";
import { chatBusy } from "./chat-idle.ts";
import type { ChatLink } from "./chats.ts";
import { ask, BEGIN, createExecutor } from "./pi.ts";
import { projectAgentsBlock, projectAgentsFiles } from "./project-agents.ts";
import { renderPrompt } from "./prompts.ts";
import { describeAgents, withActivity } from "./regenerate/activity.ts";
import { confinedTools } from "./regenerate/confine.ts";
import { failureEvidence } from "./regenerate/diagnose-job.ts";
import { formatDuration, pulseName, type Job } from "./regenerate/jobs.ts";
import { readLedger } from "./regenerate/ledger.ts";
import { describePulseView, pulseView } from "./regenerate/ledger-view.ts";
import { buildIntoOf } from "./regenerate/place.ts";
import { findTestScripts } from "./regenerate/test-scripts.ts";

/**
 * Silent 5-minute background checkpoint for running pulses.
 *
 * Every PULSE_CHECKPOINT_MS of a running regenerate or conformance pulse, an invisible read-only background session on the
 * chat's model inspects how the pulse is going - its stages, test runs, testing scripts and ***plain. When the pulse is
 * making normal progress, nothing is shown or sent. When it spots a real problem (a broken testing script, a ***plain
 * contradiction or gap, or an agent stuck in circles), it edits nothing itself and delivers a note to the chat once the
 * chat is idle, so the chat's agent brings it up to fix together with the person.
 */

export const PULSE_CHECKPOINT_MS = 5 * 60 * 1000;
export const SUBMIT_PULSE_CHECKPOINT = "submit_pulse_checkpoint";
export const CHECKPOINT_CALLS = 20;

const RECHECK_MS = 2000;
const RECENT_TRANSCRIPT_ENTRIES = 10;
const RECENT_ENTRY_CHARS = 800;

export interface PulseCheckpointFinding {
  summary: string;
  evidence: string[];
  suggestion?: string;
  elapsed: string;
}

export interface RunPulseCheckpointOptions {
  job: Job;
  projectDir: string;
  model?: string;
  reported: readonly string[];
  now?: number;
  signal?: AbortSignal;
}

function recentTranscriptTail(job: Job): string {
  const recent = job.transcript.slice(-RECENT_TRANSCRIPT_ENTRIES).map((entry) => {
    const who = entry.agent?.label !== undefined ? `[${entry.agent.label}] ` : "";
    const text = (entry.full ?? entry.text).replace(/\s+/g, " ").trim();
    const clipped = text.length > RECENT_ENTRY_CHARS ? `${text.slice(0, RECENT_ENTRY_CHARS)}…` : text;
    return `- (${entry.kind}${entry.error === true ? ", error" : ""}) ${who}${clipped}`;
  });
  return [failureEvidence(job), ...(recent.length > 0 ? ["<recent transcript>", ...recent, "</recent transcript>"] : [])]
    .filter((part) => part !== "")
    .join("\n\n");
}

function scriptsSummary(projectDir: string, moduleName: string | undefined): string {
  if (moduleName === undefined) return "";
  try {
    const scripts = findTestScripts(projectDir, join(projectDir, `${moduleName}.plain`));
    const lines: string[] = [];
    if (scripts.unit !== undefined) lines.push(`- unit: ${scripts.unit}`);
    if (scripts.conformance !== undefined) lines.push(`- conformance: ${scripts.conformance}`);
    if (scripts.prepare !== undefined) lines.push(`- prepare: ${scripts.prepare}`);
    if (scripts.notes?.unit !== undefined) lines.push(`- unit note: ${scripts.notes.unit}`);
    if (scripts.notes?.conformance !== undefined) lines.push(`- conformance note: ${scripts.notes.conformance}`);
    return lines.join("\n");
  } catch {
    return "";
  }
}

/** Run one silent read-only background checkpoint on a running pulse. Returns undefined when progressing or aborted. */
export async function runPulseCheckpoint(options: RunPulseCheckpointOptions): Promise<PulseCheckpointFinding | undefined> {
  const { job, projectDir, model, reported, signal } = options;
  if (model === undefined || model.trim() === "" || signal?.aborted === true || job.status !== "running") return undefined;
  const at = options.now ?? Date.now();
  const elapsed = formatDuration({ ...job, finishedAt: at });
  const nowText =
    job.now !== undefined
      ? `${job.now.label} (for ${formatDuration({ ...job, startedAt: job.now.since, finishedAt: at })})`
      : "";
  const agents = describeAgents(job.agents).join("\n");
  const scripts = scriptsSummary(projectDir, job.module);
  const view = (() => {
    try {
      const found = pulseView(job.id, readLedger(projectDir, { job: job.id }));
      return found !== undefined ? describePulseView(found, { diff: false }) : "";
    } catch {
      return "";
    }
  })();
  const activity = job.activity.slice(-20).join("\n");
  const transcript = recentTranscriptTail(job);
  const diff = (job.diff ?? "").trim();
  const reportedList = reported.map((item) => `- ${item}`).join("\n");

  const readDirs = [resolve(projectDir)];
  const builtInto = buildIntoOf(projectDir);
  if (builtInto !== undefined) readDirs.push(resolve(builtInto.code));
  if (job.logFile !== undefined) readDirs.push(resolve(dirname(job.logFile)));

  const fence = confinedTools({ workdir: resolve(projectDir), read: [...new Set(readDirs)], write: [], noBash: true });
  const result: { submitted?: { status: "progressing" | "problem"; summary?: string; evidence?: string[]; suggestion?: string } } = {};
  const submit = defineTool({
    name: SUBMIT_PULSE_CHECKPOINT,
    label: "Submit pulse checkpoint",
    description:
      "Report how the running pulse is going. Use `status: \"progressing\"` when it is making normal headway (nothing is shown to the person), " +
      "or `status: \"problem\"` when something in `***plain` or the testing scripts looks stuck or broken and should be brought up to the person in the chat.",
    parameters: Type.Object({
      status: Type.Union([Type.Literal("progressing"), Type.Literal("problem")], {
        description: "progressing: making normal headway, stay silent; problem: stuck or broken, bring up in the chat.",
      }),
      summary: Type.Optional(Type.String({ description: "Required when status is problem: what is wrong, in one clear line." })),
      evidence: Type.Optional(Type.Array(Type.String(), { description: "Concrete lines from the test runs, testing scripts or ***plain that show the problem." })),
      suggestion: Type.Optional(Type.String({ description: "What the chat and the person could check or update in ***plain or the testing scripts." })),
    }),
    async execute(_id, given) {
      if (given.status === "problem" && (given.summary === undefined || given.summary.trim() === "")) {
        return { content: [{ type: "text" as const, text: "A problem report needs a summary line." }], details: {} };
      }
      result.submitted = {
        status: given.status,
        ...(given.summary !== undefined ? { summary: given.summary } : {}),
        ...(given.evidence !== undefined ? { evidence: given.evidence } : {}),
        ...(given.suggestion !== undefined ? { suggestion: given.suggestion } : {}),
      };
      return { content: [{ type: "text" as const, text: "Recorded." }], details: {}, terminate: true };
    },
  }) as ToolDefinition;

  const task = renderPrompt("regenerate/pulse-checkpoint", {
    id: job.id,
    pulse: pulseName(job),
    kind: job.kind,
    hasModule: job.module !== undefined && job.module !== "",
    module: job.module ?? "",
    elapsed,
    hasStage: job.stage !== undefined && job.stage.trim() !== "",
    stage: job.stage?.trim() ?? "",
    hasNow: nowText !== "",
    now: nowText,
    hasAgents: agents !== "",
    agents,
    hasScripts: scripts !== "",
    scripts,
    hasLog: job.logFile !== undefined,
    log: job.logFile ?? "",
    hasView: view !== "",
    view,
    hasActivity: activity !== "",
    activity,
    hasTranscript: transcript !== "",
    transcript,
    hasDiff: diff !== "",
    diff,
    hasReported: reportedList !== "",
    reported: reportedList,
    submit: SUBMIT_PULSE_CHECKPOINT,
  });

  const session = await createExecutor({
    cwd: resolve(projectDir),
    customTools: [...fence.tools, submit],
    tools: [...fence.names, submit.name],
    model,
    role: "chat",
    system: [fence.note, projectAgentsBlock(projectAgentsFiles(projectDir), { code: false })].filter((part) => part !== "").join("\n\n"),
    task,
    budget: { calls: CHECKPOINT_CALLS, finish: [SUBMIT_PULSE_CHECKPOINT] },
  });

  const abort = () => void session.abort();
  signal?.addEventListener("abort", abort, { once: true });
  try {
    await withActivity(
      {
        stage: () => {},
        activity: () => {},
        now: () => {},
        usage: () => {},
        transcript: () => {},
        ...(signal !== undefined ? { signal } : {}),
      },
      async () => {
        await ask(session, BEGIN);
      },
    );
  } finally {
    signal?.removeEventListener("abort", abort);
    session.dispose();
  }

  const isAborted = (): boolean => signal?.aborted === true;
  const currentStatus = (): Job["status"] => job.status;
  if (isAborted() || currentStatus() !== "running" || result.submitted?.status !== "problem") return undefined;
  const summary = (result.submitted.summary ?? "").trim();
  if (summary === "") return undefined;
  const evidence = (result.submitted.evidence ?? []).map((line) => line.trim()).filter((line) => line !== "");
  const suggestion = result.submitted.suggestion?.trim();
  return {
    summary,
    evidence,
    ...(suggestion !== undefined && suggestion !== "" ? { suggestion } : {}),
    elapsed,
  };
}

/** The hidden message sent to the chat's agent when a background checkpoint spots a problem. */
export function pulseCheckpointNote(job: Job, finding: PulseCheckpointFinding): string {
  const suggestion = (finding.suggestion ?? "").trim();
  return renderPrompt("chat/pulse-checkpoint-note", {
    id: job.id,
    pulse: pulseName(job),
    elapsed: finding.elapsed,
    summary: finding.summary,
    hasEvidence: finding.evidence.length > 0,
    evidence: finding.evidence.map((line) => `- ${line}`).join("\n"),
    hasSuggestion: suggestion !== "",
    suggestion,
  });
}

/** Holds checkpoint findings for a chat until it is idle (no turn running, nothing typed in the editor) so it never interrupts. */
export function checkpointDelivery(
  pi: ExtensionAPI,
  link: ChatLink,
  context: () => ExtensionContext | undefined,
  getJob: (id: string) => Job | undefined,
): { put(job: Job, finding: PulseCheckpointFinding): void } {
  const waiting: Array<{ job: Job; finding: PulseCheckpointFinding }> = [];
  let timer: ReturnType<typeof setTimeout> | undefined;

  const later = (ms: number) => {
    if (timer !== undefined) return;
    timer = setTimeout(() => {
      timer = undefined;
      deliver();
    }, ms);
    timer.unref?.();
  };

  const deliver = () => {
    // Drop any checkpoint whose pulse already finished while waiting for the chat to become idle.
    for (let index = waiting.length - 1; index >= 0; index -= 1) {
      const live = getJob(waiting[index]!.job.id) ?? waiting[index]!.job;
      if (live.status !== "running") waiting.splice(index, 1);
    }
    if (waiting.length === 0) return;
    if (chatBusy(link, context)) {
      later(RECHECK_MS);
      return;
    }
    const next = waiting.shift()!;
    try {
      sendChatMessage(
        pi,
        {
          customType: PULSE_CHECKPOINT_MESSAGE,
          content: pulseCheckpointNote(next.job, next.finding),
          display: false,
          details: { jobId: next.job.id, status: next.job.status },
        },
        { triggerTurn: true, deliverAs: "followUp" },
      );
      if (waiting.length > 0) later(RECHECK_MS);
    } catch {
      waiting.unshift(next);
      later(RECHECK_MS);
    }
  };

  pi.on("agent_settled", () => deliver());
  pi.on("session_start", () => later(0));

  return {
    put(job, finding) {
      if (job.status !== "running") return;
      waiting.push({ job, finding });
      later(0);
    },
  };
}

export interface PulseCheckpointsOptions {
  cwd: string;
  intervalMs?: number;
  /** Whether checkpoints should run now (e.g. a person's interactive chat is open). */
  active: () => boolean;
  /** The model a checkpoint runs on (the chat's harness model). */
  model: (job: Job) => string | undefined;
  /** Injectable runner for tests; defaults to `runPulseCheckpoint`. */
  check?: (options: RunPulseCheckpointOptions) => Promise<PulseCheckpointFinding | undefined>;
  /** Deliver a problem finding to the appropriate chat. */
  deliver: (job: Job, finding: PulseCheckpointFinding) => void;
}

export interface PulseCheckpoints {
  watch(job: Job): void;
  stop(jobId: string): void;
  dispose(): void;
}

interface WatchedPulse {
  job: Job;
  controller: AbortController;
  reported: string[];
  timer?: ReturnType<typeof setTimeout>;
}

/** Watches running regenerate and conformance pulses and runs a silent background checkpoint every `intervalMs` (5m). */
export function createPulseCheckpoints(options: PulseCheckpointsOptions): PulseCheckpoints {
  const intervalMs = options.intervalMs ?? PULSE_CHECKPOINT_MS;
  const runCheck = options.check ?? runPulseCheckpoint;
  const watched = new Map<string, WatchedPulse>();
  let disposed = false;

  const schedule = (entry: WatchedPulse) => {
    if (disposed || entry.controller.signal.aborted || entry.job.status !== "running") return;
    entry.timer = setTimeout(() => {
      entry.timer = undefined;
      void tick(entry);
    }, intervalMs);
    entry.timer.unref?.();
  };

  const tick = async (entry: WatchedPulse): Promise<void> => {
    if (disposed || entry.controller.signal.aborted || entry.job.status !== "running") {
      stop(entry.job.id);
      return;
    }
    if (options.active()) {
      try {
        const finding = await runCheck({
          job: entry.job,
          projectDir: options.cwd,
          model: options.model(entry.job),
          reported: entry.reported,
          signal: entry.controller.signal,
        });
        if (finding !== undefined && !disposed && !entry.controller.signal.aborted && entry.job.status === "running") {
          entry.reported.push(finding.summary);
          options.deliver(entry.job, finding);
        }
      } catch {
        /* a silent background checkpoint never disturbs the pulse or the chat when its model call fails */
      }
    }
    if (!disposed && !entry.controller.signal.aborted && entry.job.status === "running") {
      schedule(entry);
    }
  };

  const stop = (jobId: string) => {
    const entry = watched.get(jobId);
    if (entry === undefined) return;
    watched.delete(jobId);
    if (entry.timer !== undefined) clearTimeout(entry.timer);
    entry.controller.abort();
  };

  return {
    watch(job) {
      if (disposed || (job.kind !== "regenerate" && job.kind !== "conformance")) return;
      if (job.status !== "running") {
        stop(job.id);
        return;
      }
      if (watched.has(job.id)) return;
      const entry: WatchedPulse = { job, controller: new AbortController(), reported: [] };
      watched.set(job.id, entry);
      schedule(entry);
    },
    stop,
    dispose() {
      disposed = true;
      for (const id of [...watched.keys()]) stop(id);
    },
  };
}
