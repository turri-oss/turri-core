import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentSession, ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const executorCalls: Array<{
  cwd: string;
  tools: string[];
  system?: string;
  task?: string;
  customTools: Array<{ name: string; execute: (...args: unknown[]) => Promise<unknown> }>;
}> = [];
const events: string[] = [];
let afterSubmit: (reply: unknown) => void = () => {};
let scriptedSubmission: { status: "progressing" | "problem"; summary?: string; evidence?: string[]; suggestion?: string } = {
  status: "progressing",
};

vi.mock("../../src/agent/pi.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/agent/pi.ts")>();
  return {
    ...actual,
    createExecutor: vi.fn(async (opts: (typeof executorCalls)[number]) => {
      executorCalls.push(opts);
      return {
        tools: opts.customTools,
        abort: async () => {
          events.push("abort");
        },
        dispose: () => {
          events.push("dispose");
        },
      };
    }),
    ask: vi.fn(async (session: { tools: Array<{ name: string; execute: (...args: unknown[]) => Promise<unknown> }> }) => {
      const submit = session.tools.find((tool) => tool.name === "submit_pulse_checkpoint");
      const reply = await submit?.execute("c1", scriptedSubmission);
      events.push("submitted");
      afterSubmit(reply);
      return "done";
    }),
  };
});

const { checkpointDelivery, createPulseCheckpoints, runPulseCheckpoint, SUBMIT_PULSE_CHECKPOINT } = await import("../../src/chat/pulse-checkpoint.ts");
const { PULSE_CHECKPOINT_MESSAGE } = await import("../../src/chat/chat-entries.ts");
import type { Job } from "../../src/pulses/jobs.ts";
import type { ChatLink } from "../../src/chat/chat-contracts.ts";

let projectDir: string;
beforeEach(() => {
  executorCalls.length = 0;
  events.length = 0;
  afterSubmit = () => {};
  scriptedSubmission = { status: "progressing" };
  projectDir = realpathSync(mkdtempSync(join(tmpdir(), "turri-checkpoint-")));
  writeFileSync(join(projectDir, "config.turri.yaml"), "harness-model: p/chat\n");
});
afterEach(() => rmSync(projectDir, { recursive: true, force: true }));

function runningJob(overrides: Partial<Job> = {}): Job {
  return {
    id: "p1",
    kind: "regenerate",
    summary: "app · regenerate pulse 1",
    module: "app",
    pulse: 1,
    status: "running",
    sequence: 1,
    queuedAt: 0,
    startedAt: 0,
    waitingOn: [],
    tail: "",
    stage: "running unit tests (attempt 4 of 20)",
    activity: ["$ run_unittests_node.sh exited 80"],
    usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0 },
    agents: [],
    transcript: [],
    ...overrides,
  };
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe("silent 5-minute pulse checkpoints", () => {
  it("asks for a summary without accepting a blank problem report", async () => {
    scriptedSubmission = { status: "problem", summary: "   " };
    afterSubmit = (reply) => expect(reply).toEqual({ content: [{ type: "text", text: "A problem report needs a summary line." }], details: {} });
    expect(await runPulseCheckpoint({ job: runningJob(), projectDir, model: "p/chat", reported: [] })).toBeUndefined();
    expect(events).toEqual(["submitted", "dispose"]);
  });

  it("shows recent activity and earlier reports in order and returns only non-blank evidence", async () => {
    const job = runningJob({ now: { label: "testing", since: 60000 }, activity: Array.from({ length: 21 }, (_, i) => `step ${i}`), diff: "  + change  " });
    scriptedSubmission = { status: "problem", summary: " stuck ", evidence: [" first ", " ", " second"], suggestion: " " };
    const finding = await runPulseCheckpoint({ job, projectDir, model: "p/chat", reported: ["missing file", "wrong version"], now: 300000 });
    expect(finding).toStrictEqual({ summary: "stuck", evidence: ["first", "second"], elapsed: "5m 0s" });
    const call = executorCalls[0]!;
    expect(call).toMatchObject({ role: "chat", model: "p/chat", budget: { calls: 20, finish: [SUBMIT_PULSE_CHECKPOINT] } });
    expect(call.task).toContain("Current step: testing (for 4m 0s)");
    expect(call.task).not.toContain("step 0");
    expect(call.task).toContain(job.activity.slice(1).join("\n"));
    expect(call.task).toContain("***plain diff:\n+ change");
    expect(call.task).toContain("- missing file\n- wrong version");
  });

  it.each(["abort", "finish", "failure"])("cleans up and drops a submitted finding on %s", async (outcome) => {
    const job = runningJob();
    const controller = new AbortController();
    const failure = new Error("checkpoint failed");
    scriptedSubmission = { status: "problem", summary: "stuck" };
    afterSubmit = () => {
      if (outcome === "failure") throw failure;
      if (outcome === "abort") controller.abort();
      else job.status = "succeeded";
    };
    const result = runPulseCheckpoint({ job, projectDir, model: "p/chat", reported: [], signal: controller.signal });
    if (outcome === "failure") await expect(result).rejects.toBe(failure);
    else await expect(result).resolves.toBeUndefined();
    controller.abort();
    expect(events).toEqual(outcome === "abort" ? ["submitted", "abort", "dispose"] : ["submitted", "dispose"]);
  });

  it("runs a read-only background check with no bash or write tools, staying silent when progressing and reporting when stuck", async () => {
    const job = runningJob();
    scriptedSubmission = { status: "progressing" };
    expect(await runPulseCheckpoint({ job, projectDir, model: "p/chat", reported: [], now: 5 * 60_000 })).toBeUndefined();

    expect(executorCalls).toHaveLength(1);
    const tools = executorCalls[0]!.tools;
    expect(tools).toContain(SUBMIT_PULSE_CHECKPOINT);
    expect(tools).toContain("read");
    expect(tools).not.toContain("write");
    expect(tools).not.toContain("edit");
    expect(tools).not.toContain("bash");

    scriptedSubmission = {
      status: "problem",
      summary: "run_unittests_node.sh runs tsc on worker/ before generating worker-configuration.d.ts",
      evidence: ["worker/tsconfig.json: Cannot find type definition file for './worker-configuration.d.ts'"],
      suggestion: "Run `npm run types:relay` before `tsc` in test_scripts/run_unittests_node.sh.",
    };
    const finding = await runPulseCheckpoint({ job, projectDir, model: "p/chat", reported: [], now: 5 * 60_000 });
    expect(finding).toEqual({
      summary: "run_unittests_node.sh runs tsc on worker/ before generating worker-configuration.d.ts",
      evidence: ["worker/tsconfig.json: Cannot find type definition file for './worker-configuration.d.ts'"],
      suggestion: "Run `npm run types:relay` before `tsc` in test_scripts/run_unittests_node.sh.",
      elapsed: "5m 0s",
    });
  });

  it("checks periodically while a pulse runs, passes earlier findings so they are not repeated, and stops as soon as the pulse ends", async () => {
    const job = runningJob();
    const seenReported: string[][] = [];
    const delivered: string[] = [];
    let count = 0;

    const checkpoints = createPulseCheckpoints({
      cwd: projectDir,
      intervalMs: 25,
      active: () => true,
      model: () => "p/chat",
      check: async ({ reported }) => {
        seenReported.push([...reported]);
        count += 1;
        if (count === 1) return undefined; // silent on first check
        if (count === 2) return { summary: "testing script fails on missing types", evidence: ["tsc exited 2"], elapsed: "10m 0s" };
        return undefined;
      },
      deliver: (_job, finding) => delivered.push(finding.summary),
    });

    checkpoints.watch(job);
    await wait(95);
    job.status = "succeeded";
    checkpoints.stop(job.id);
    const afterStop = count;
    await wait(50);

    expect(delivered).toEqual(["testing script fails on missing types"]);
    expect(seenReported[0]).toEqual([]);
    expect(seenReported[2]).toEqual(["testing script fails on missing types"]);
    expect(count).toBe(afterStop);
    checkpoints.dispose();
  });

  it("waits until the chat is idle (not streaming and nothing typed in the editor) before delivering, and drops stale findings if the pulse finishes meanwhile", async () => {
    const job = runningJob();
    const state = { streaming: true, draft: "thinking about the UI..." };
    const sent: Array<{ customType: string; content: string; options: unknown }> = [];
    const settledHandlers: Array<() => void> = [];

    const pi = {
      on: (event: string, handler: () => void) => {
        if (event === "agent_settled") settledHandlers.push(handler);
      },
      sendMessage: (message: { customType: string; content: string }, options: unknown) => {
        sent.push({ customType: message.customType, content: message.content, options });
      },
    } as unknown as ExtensionAPI;

    const link = {
      id: "c1",
      scope: { id: "c1", asking: new Set() },
      dialogs: undefined,
      role: undefined,
      session: () => ({ isStreaming: state.streaming, isCompacting: false, isRetrying: false }) as unknown as AgentSession,
      live: () => {},
    } as ChatLink;

    const delivery = checkpointDelivery(
      pi,
      link,
      () =>
        ({
          hasUI: true,
          isIdle: () => !state.streaming,
          hasPendingMessages: () => false,
          ui: { getEditorText: () => state.draft },
        }) as never,
      () => job,
    );

    delivery.put(job, {
      summary: "app.plain contradicts itself on max room players",
      evidence: ["room-join says 8, room-limits says 16"],
      suggestion: "Align max players in app.plain.",
      elapsed: "5m 0s",
    });

    // Busy streaming: nothing sent.
    expect(sent).toEqual([]);

    // Agent settles, but the person is still typing a draft: still waits silently!
    state.streaming = false;
    for (const handler of settledHandlers) handler();
    expect(sent).toEqual([]);

    // Person clears editor / finishes: delivered on settle!
    state.draft = "";
    for (const handler of settledHandlers) handler();
    expect(sent).toHaveLength(1);
    expect(sent[0]!.customType).toBe(PULSE_CHECKPOINT_MESSAGE);
    expect(sent[0]!.content).toContain("app.plain contradicts itself on max room players");
    expect(sent[0]!.content).toContain("Do not edit `***plain`, change the testing scripts, or halt the pulse until the person agrees.");
    expect(sent[0]!.options).toEqual({ triggerTurn: true, deliverAs: "followUp" });

    // A second finding queued while busy is dropped if the pulse finishes before the chat goes idle.
    state.streaming = true;
    delivery.put(job, { summary: "stale finding", evidence: [], elapsed: "10m 0s" });
    job.status = "succeeded";
    state.streaming = false;
    for (const handler of settledHandlers) handler();
    expect(sent).toHaveLength(1);
  });
});
