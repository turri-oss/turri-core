import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Agent, type AgentTool } from "@earendil-works/pi-agent-core";
import { createWriteTool, wrapRegisteredTool, type ToolDefinition } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { writeTestScripts } from "../support/index.ts";

const capturedCustomTools: ToolDefinition[][] = [];
vi.mock("../../src/agent/pi.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/agent/pi.ts")>();
  return {
    ...actual,
    createExecutor: vi.fn(async (opts: { customTools: ToolDefinition[] }) => {
      capturedCustomTools.push(opts.customTools);
      return {
        model: undefined,
        thinkingLevel: undefined,
        subscribe: () => () => {},
        dispose: () => {},
        abort: async () => {},
      } as never;
    }),
    ask: vi.fn(async () => ""),
  };
});

const { createTurriCore } = await import("../../src/chat/extension.ts");
const { checkPlainTool } = await import("../../src/chat/parse-tool.ts");
const { doctorTool } = await import("../../src/chat/doctor-tool.ts");
const { runPulseCheckpoint, SUBMIT_PULSE_CHECKPOINT } = await import("../../src/chat/pulse-checkpoint.ts");
const { createAskUserTool, createEndQuestionsTool, createReviewTools, createVerdictTool, createWriteArtifactTool, withReviewNote } =
  await import("../../src/skills/tools.ts");
const { subagentTool, SUBMIT_SUBAGENT_RESULT } = await import("../../src/capture/subagent.ts");
const { createScriptTool } = await import("../../src/workbench/test-scripts.ts");
const { createCanItFailTool, createMyDiffTool } = await import("../../src/workbench/self-check.ts");
const { createWorkLedger } = await import("../../src/workbench/submit-work.ts");
const { createNotesTool, createMementoGapTool } = await import("../../src/workbench/notes.ts");
const { createServiceTools } = await import("../../src/agent/services.ts");
const { createWebTools } = await import("../../src/agent/web.ts");
const { readOutputTool } = await import("../../src/agent/outputs.ts");
const { environmentErrorTool } = await import("../../src/agent/environment-error-tool.ts");
const { createDeleteTool } = await import("../../src/agent/confine.ts");
const { withListArguments } = await import("../../src/agent/list-arguments.ts");
const { guardRepeats } = await import("../../src/agent/tool-guard.ts");
const { maskToolResults } = await import("../../src/context/masking.ts");
const { clearOfStop } = await import("../../src/context/activity.ts");
const { createCopyResourceTool } = await import("../../src/regenerate/resources.ts");
const { createSpecConflictTool } = await import("../../src/conformance/spec-conflict.ts");
const { chooseTestsFolder } = await import("../../src/conformance/tests-folder.ts");
const { createUnitReviewer } = await import("../../src/review/unit-review.ts");
const { createTestReviewer } = await import("../../src/review/conformance-review.ts");
const { arbitrateReview } = await import("../../src/review/arbiter.ts");
const { debugFailure } = await import("../../src/healing/debugger.ts");
const { diagnoseFailure } = await import("../../src/healing/diagnose.ts");
const { PACKAGE_ROOT } = await import("../../src/system/index.ts");
const { repairTestingScript } = await import("../../src/healing/script-repair.ts");
const { activateTool, stopLaunchedTool, runLaunchAgent } = await import("../../src/launch/launch-agent.ts");
const { launchTool } = await import("../../src/launch/launch-tools.ts");
const { concludeTool, keepGuidanceTool, notifyTool, resumeTool, whoHoldsTool } = await import("../../src/sentinel/sentinel.ts");
const { llmChunkAgents } = await import("../../src/plan/chunk-agents.ts");

let project: string;
let before: string;

beforeEach(() => {
  capturedCustomTools.length = 0;
  project = realpathSync(mkdtempSync(join(tmpdir(), "turri-tool-exec-")));
  writeFileSync(join(project, "config.turri.yaml"), "conformance-tests: false\n");
  before = process.cwd();
  process.chdir(project);
});

afterEach(() => {
  process.chdir(before);
  rmSync(project, { recursive: true, force: true });
});

type Handler = (event: unknown, ctx: unknown) => unknown;
type Command = { handler: (args: string, ctx: unknown) => Promise<unknown> };

function recordingPi() {
  const entries: Array<{ type: string; data: unknown }> = [];
  const messages: Array<{ customType: string; content: string; details?: unknown; display?: boolean }> = [];
  const commands = new Map<string, Command>();
  const tools = new Map<string, ToolDefinition>();
  const handlers = new Map<string, Handler[]>();
  const pi = new Proxy(
    {},
    {
      get: (_target, key) => {
        if (key === "registerCommand") return (name: string, command: Command) => void commands.set(name, command);
        if (key === "registerTool") return (tool: ToolDefinition) => void tools.set(tool.name, tool);
        if (key === "on") return (event: string, handler: Handler) => handlers.set(event, [...(handlers.get(event) ?? []), handler]);
        if (key === "appendEntry") return (type: string, data: unknown) => void entries.push({ type, data });
        if (key === "sendMessage")
          return (message: { customType: string; content: string; details?: unknown; display?: boolean }) => void messages.push(message);
        return () => undefined;
      },
    },
  ) as never;
  const start = async (ctx: unknown) => {
    for (const handler of handlers.get("session_start") ?? []) await handler({}, ctx);
  };
  return { pi, entries, messages, commands, tools, handlers, start };
}

function wrapDefinition(definition: ToolDefinition, ctx: unknown): AgentTool<any, any> {
  return wrapRegisteredTool(
    { definition, sourceInfo: { source: "test", scope: "project", origin: "top-level" } } as never,
    { createToolContext: () => ctx } as never,
  );
}

const EMPTY_USAGE = {
  input: 0,
  output: 0,
  cacheRead: 0,
  cacheWrite: 0,
  totalTokens: 0,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
};

function scriptedStream(batches: Array<Array<{ id: string; name: string; arguments: Record<string, unknown> }>>) {
  let turn = 0;
  return async (model: { api: string; provider: string; id: string }) => {
    const calls = batches[turn++];
    const message =
      calls !== undefined
        ? {
            role: "assistant" as const,
            content: calls.map((call) => ({ type: "toolCall" as const, ...call })),
            api: model.api,
            provider: model.provider,
            model: model.id,
            usage: EMPTY_USAGE,
            stopReason: "toolUse" as const,
            timestamp: Date.now(),
          }
        : {
            role: "assistant" as const,
            content: [{ type: "text" as const, text: "Done." }],
            api: model.api,
            provider: model.provider,
            model: model.id,
            usage: EMPTY_USAGE,
            stopReason: "stop" as const,
            timestamp: Date.now(),
          };
    return {
      async *[Symbol.asyncIterator]() {
        yield { type: "done" as const, reason: message.stopReason, message };
      },
      result: async () => message,
    };
  };
}

describe("tool execution mode declarations", () => {
  it("marks chat verification, mutation and submission tools sequential while keeping fan-out tools parallel", async () => {
    const session = createTurriCore({}, {});
    const chats: Array<ReturnType<typeof recordingPi>> = [];
    session.setDriver({
      create: async () => {
        const made = recordingPi();
        chats.push(made);
        await session.extension(made.pi);
      },
      dispose: async () => {},
    });
    try {
      await session.open();
      await session.open({ hidden: true, role: "sentinel" });
      const [person, sentinel] = chats;

      for (const name of [
        "parse",
        "settings",
        "cultivate",
        "regenerate",
        "drift",
        "conform",
        "halt",
        "pulses",
        "doctor",
        "launch",
        "capture_coverage",
        "submit_capture",
        "ask_user",
      ]) {
        expect(person!.tools.get(name), `chat tool ${name}`).toBeDefined();
        expect(person!.tools.get(name)!.executionMode, `chat tool ${name}`).toBe("sequential");
      }

      for (const name of ["subagent", "capture_progress", "web_search", "web_fetch"]) {
        expect(person!.tools.get(name), `chat parallel tool ${name}`).toBeDefined();
        expect(person!.tools.get(name)!.executionMode, `chat parallel tool ${name}`).toBeUndefined();
      }

      for (const name of ["notify_person", "conclude", "resume", "keep_guidance"]) {
        expect(sentinel!.tools.get(name), `sentinel tool ${name}`).toBeDefined();
        expect(sentinel!.tools.get(name)!.executionMode, `sentinel tool ${name}`).toBe("sequential");
      }
      expect(sentinel!.tools.get("who_holds")?.executionMode).toBeUndefined();
    } finally {
      await session.dispose();
    }
  });

  it("marks skill, agent, launch and submission tools sequential and preserves executionMode across wrappers", () => {
    const codeDir = join(project, "plain_modules", "app", "code");
    mkdirSync(codeDir, { recursive: true });

    const services = createServiceTools({ dir: codeDir });
    const web = createWebTools();
    const reviewTools = createReviewTools({
      notice: () => {},
      take: () => [],
      takeQuestions: () => [],
      reply: () => true,
      settle: async () => ({ clean: true, findings: [] }),
      history: () => [],
      passes: () => 0,
    });

    const sequentialTools: ToolDefinition[] = [
      checkPlainTool(project) as ToolDefinition,
      doctorTool({ cwd: project }),
      createWriteArtifactTool(join(project, "run")) as ToolDefinition,
      createVerdictTool(() => {}) as ToolDefinition,
      createAskUserTool(async () => "ok") as ToolDefinition,
      createEndQuestionsTool({ end: () => "ended" }) as ToolDefinition,
      ...reviewTools,
      createScriptTool({
        kind: "unit",
        script: "run_unittests.sh",
        run: async () => ({ command: "run", exitCode: 0, output: "", timeoutMs: 1000 }),
        runs: [],
      }) as ToolDefinition,
      createScriptTool({
        kind: "conformance",
        script: "run_conformance.sh",
        run: async () => ({ command: "run", exitCode: 0, output: "", timeoutMs: 1000 }),
        runs: [],
      }) as ToolDefinition,
      createMyDiffTool({ dir: codeDir, what: "code" }),
      createCanItFailTool({ buildDir: codeDir, script: join(project, "run_unittests.sh") }),
      createWorkLedger().tool,
      createNotesTool(codeDir, () => {}) as ToolDefinition,
      createMementoGapTool(codeDir) as ToolDefinition,
      services.tools.find((t) => t.name === "start_service")!,
      services.tools.find((t) => t.name === "stop_service")!,
      environmentErrorTool(() => {}),
      createDeleteTool(codeDir, [codeDir]),
      createCopyResourceTool({ resources: [], dir: codeDir }),
      createSpecConflictTool({ moduleName: "app", scope: { functionalities: [] }, onRaise: () => {} }),
      launchTool({ cwd: project, track: {} as never, defaultPlainFile: () => undefined, chat: () => undefined, ended: () => {} }) as ToolDefinition,
      activateTool({ codebase: "app", plainFile: join(project, "app.plain"), hostDir: project }, { dir: codeDir }),
      stopLaunchedTool({ codebase: "app", plainFile: join(project, "app.plain"), hostDir: project }),
      notifyTool(() => undefined),
      concludeTool(() => undefined),
      resumeTool(async () => "resumed"),
      keepGuidanceTool(project),
    ];

    for (const tool of sequentialTools) {
      expect(tool.executionMode, `tool ${tool.name}`).toBe("sequential");
    }

    expect(services.tools.find((t) => t.name === "service_logs")?.executionMode).toBeUndefined();
    expect(readOutputTool(codeDir).executionMode).toBeUndefined();
    expect(subagentTool({ cwd: project, model: () => undefined }).executionMode).toBeUndefined();
    expect(whoHoldsTool(project).executionMode).toBeUndefined();
    for (const tool of web) expect(tool.executionMode, `web tool ${tool.name}`).toBeUndefined();

    // Wrappers used by createExecutor, runSkill and chats must preserve executionMode.
    const wrapped = maskToolResults(withListArguments(guardRepeats([createWorkLedger().tool], () => undefined)));
    expect(wrapped[0]!.executionMode).toBe("sequential");
    expect(clearOfStop(checkPlainTool(project)).executionMode).toBe("sequential");
    expect(
      withReviewNote(checkPlainTool(project) as ToolDefinition, {
        notice: () => {},
        take: () => [],
        takeQuestions: () => [],
        reply: () => true,
        settle: async () => ({ clean: true, findings: [] }),
        history: () => [],
        passes: () => 0,
      }).executionMode,
    ).toBe("sequential");
  });

  it("marks inline submit_* tools in review, conformance, launch, planning, subagent and checkpoint sessions sequential", async () => {
    const codeDir = join(project, "plain_modules", "app", "code");
    const testsDir = join(project, "plain_modules", "app", "tests");
    mkdirSync(codeDir, { recursive: true });
    mkdirSync(testsDir, { recursive: true });

    await createUnitReviewer({ buildDir: codeDir, what: "add", memento: "memento", label: "app" });
    await createTestReviewer({
      buildDir: codeDir,
      conformanceDir: testsDir,
      memento: { moduleName: "app", text: "memento", definitions: [], implementationReqs: [], testReqs: [], resources: [] } as never,
      functionalities: [],
      label: "app",
    });
    await arbitrateReview({
      subject: "the unit tests of app",
      workdir: codeDir,
      read: [codeDir],
      uphold: "unit test rule",
      changed: ["a.py"],
      memento: "memento",
      problems: [{ file: "a.py", kind: "bad", what: "weak", blocking: true }],
      history: [],
      label: "app",
    });
    await debugFailure({ buildDir: codeDir, task: "memento", times: 3, script: "run_unittests.sh", failure: "boom", label: "app" });
    await diagnoseFailure({ job: { id: "j1", kind: "regenerate", summary: "app" }, failures: ["boom"], projectDir: project, harnessDir: project });
    await repairTestingScript({ job: { id: "j1", summary: "app" }, fault: { why: "boom" }, projectDir: project, harnessDir: PACKAGE_ROOT });
    await chooseTestsFolder({ place: { code: codeDir, plain: project, state: join(project, ".turri", "place") } as never, label: "app" });
    await runLaunchAgent({
      launch: {
        id: "l1",
        codebase: "app",
        plainFile: join(project, "app.plain"),
        hostDir: project,
        commit: "abc1234",
        short: "abc1234",
        status: "running",
        startedAt: Date.now(),
        cause: {},
      } as never,
      code: {
        plainFile: join(project, "app.plain"),
        dir: codeDir,
        buildDir: codeDir,
        moduleName: "app",
        commit: "abc1234",
        short: "abc1234",
        when: "now",
        subject: "built app",
        unfinished: false,
        inPlace: true,
      },
      cwd: project,
    });
    await runPulseCheckpoint({
      job: {
        id: "j1",
        sequence: 1,
        kind: "regenerate",
        module: "app",
        summary: "app",
        status: "running",
        startedAt: Date.now(),
        activity: [],
        transcript: [],
        agents: [],
      } as never,
      projectDir: project,
      model: "openai/gpt-5",
      reported: [],
    });
    await subagentTool({ cwd: project, model: () => "openai/gpt-5" }).execute(
      "id",
      { task: "Read the folder.", folders: ["."] },
      undefined,
      undefined,
      {} as never,
    );
    const planner = llmChunkAgents({ cwd: project, model: "openai/gpt-5" });
    await planner.group([{ number: 1, id: "a", text: "Do A." }], () => [], 5, []).catch(() => {});
    await planner.place(
      { groups: [{ number: 1, title: "A", specs: ["a"], definitions: [] }], implementationReqs: [{ number: 1, text: "Python" }], testReqs: [], built: false },
      () => [],
    );
    if (!planner.title) throw new Error("Expected the LLM planner to provide titles");
    await planner.title([{ number: 1, specs: ["a"] }], () => [], "code");

    const allRegistered = capturedCustomTools.flat();
    for (const expected of [
      "submit_review",
      "submit_ruling",
      "submit_diagnosis",
      "submit_script_repair",
      "submit_tests_folder",
      "submit_launch",
      SUBMIT_PULSE_CHECKPOINT,
      SUBMIT_SUBAGENT_RESULT,
      "submit_groups",
      "submit_placement",
      "submit_titles",
    ]) {
      const matching = allRegistered.filter((tool) => tool.name === expected);
      expect(matching.length, `expected ${expected} to be registered`).toBeGreaterThan(0);
      for (const tool of matching) {
        expect(tool.executionMode, `inline tool ${expected}`).toBe("sequential");
      }
    }
  });
});

describe("single-turn write + verification/submission batches under pi's default parallel toolExecution", () => {
  it("completes write(file) before parse(file) in the same assistant batch without racing", async () => {
    const plainContent = [
      "***implementation reqs***",
      "",
      "- :Implementation: is Python.",
      "",
      "***functional specs***",
      "",
      "# greet-person",
      "Print a greeting for the named person.",
      "",
    ].join("\n");

    // Control: if parse lacked executionMode: "sequential", pi's parallel batch races async write against sync checkModules.
    const racyParse: ToolDefinition = { ...(checkPlainTool(project) as ToolDefinition), executionMode: undefined };
    const racyAgent = new Agent({
      initialState: {
        tools: [createWriteTool(project), wrapDefinition(racyParse, { cwd: project })],
      },
      streamFn: scriptedStream([
        [
          { id: "c1", name: "write", arguments: { path: "racy.plain", content: plainContent } },
          { id: "c2", name: "parse", arguments: { target: "racy.plain" } },
        ],
      ]) as never,
    });
    expect(racyAgent.toolExecution).toBe("parallel");
    await racyAgent.prompt("write and parse");
    const racyResult = racyAgent.state.messages.find((m) => m.role === "toolResult" && m.toolCallId === "c2");
    expect(racyResult?.role === "toolResult" ? racyResult.content[0] : undefined).toMatchObject({
      type: "text",
      text: expect.stringContaining("File does not exist"),
    });

    // Fix: checkPlainTool declares executionMode: "sequential", serializing the batch so write flushes before parse runs.
    const agent = new Agent({
      initialState: {
        tools: [createWriteTool(project), wrapDefinition(checkPlainTool(project) as ToolDefinition, { cwd: project })],
      },
      streamFn: scriptedStream([
        [
          { id: "c1", name: "write", arguments: { path: "foo.plain", content: plainContent } },
          { id: "c2", name: "parse", arguments: { target: "foo.plain" } },
        ],
      ]) as never,
    });
    expect(agent.toolExecution).toBe("parallel");
    await agent.prompt("write and parse");

    const parseResult = agent.state.messages.find((m) => m.role === "toolResult" && m.toolCallId === "c2");
    expect(parseResult).toBeDefined();
    expect(parseResult?.role === "toolResult" && parseResult.isError).toBe(false);
    const parseText = parseResult?.role === "toolResult" && parseResult.content[0]?.type === "text" ? parseResult.content[0].text : "";
    expect(parseText).toContain("PASS  foo.plain");
    expect(parseText).toContain("All functional specs valid.");
  });

  it("completes write(report.md) before submit_capture(...) in the same assistant batch without racing", async () => {
    const appDir = join(project, "app");
    mkdirSync(join(appDir, "src"), { recursive: true });
    writeFileSync(join(appDir, "src", "main.py"), "import sys\nprint(sys.argv[1:])\n");
    execFileSync("git", ["init", "-q"], { cwd: appDir });
    execFileSync("git", ["add", "."], { cwd: appDir });

    const session = createTurriCore({}, {});
    const chat = recordingPi();
    try {
      await session.extension(chat.pi);
      const baseCtx = {
        hasUI: true,
        mode: "tui",
        cwd: project,
        model: undefined,
        sessionManager: { getBranch: () => [], getEntries: () => [] },
        ui: { notify: () => {}, setWorkingMessage: () => {} },
      };
      await chat.start(baseCtx);
      await chat.commands.get("capture")!.handler("./app", baseCtx);

      const brief = chat.messages.find((m) => m.customType === "turri_capture")!;
      expect(brief).toBeDefined();
      const plainDir = join(appDir, "plain");
      const reportPath = join(plainDir, ".turri", "capture", "report.md");

      writeFileSync(join(plainDir, "config.turri.yaml"), "conformance-tests: false\nmodule: cli.plain\n");
      writeFileSync(
        join(plainDir, "cli.plain"),
        "***implementation reqs***\n\n- :Implementation: is Python.\n\n***functional specs***\n\n# print-arguments\nPrint the arguments passed on the command line.\n",
      );
      writeTestScripts(plainDir, { unit: "#!/bin/bash\nexit 0\n" });

      const branch = [{ type: "custom_message", ...brief }];
      const ctx = { ...baseCtx, sessionManager: { getBranch: () => branch, getEntries: () => branch } };

      const submitCapture = chat.tools.get("submit_capture")!;
      expect(submitCapture.executionMode).toBe("sequential");

      // Control: without executionMode: "sequential", submit_capture enters captureUnfinished on tick 0 before write flushes report.md.
      const racySubmit: ToolDefinition = { ...submitCapture, executionMode: undefined };
      const racyAgent = new Agent({
        initialState: {
          tools: [createWriteTool(project), wrapDefinition(racySubmit, ctx)],
        },
        streamFn: scriptedStream([
          [
            { id: "w0", name: "write", arguments: { path: reportPath, content: "# Capture report\n\nCaptured cli.plain.\n" } },
            { id: "s0", name: "submit_capture", arguments: { summary: "Captured cli.plain with one functional spec." } },
          ],
        ]) as never,
      });
      expect(racyAgent.toolExecution).toBe("parallel");
      await racyAgent.prompt("racy write report and submit capture");
      const racySubmitResult = racyAgent.state.messages.find((m) => m.role === "toolResult" && m.toolCallId === "s0");
      const racySubmitText = racySubmitResult?.role === "toolResult" && racySubmitResult.content[0]?.type === "text" ? racySubmitResult.content[0].text : "";
      expect(racySubmitText).toContain("There is no report");
      rmSync(reportPath, { force: true });

      const agent = new Agent({
        initialState: {
          tools: [createWriteTool(project), wrapDefinition(submitCapture, ctx)],
        },
        streamFn: scriptedStream([
          [
            { id: "w1", name: "write", arguments: { path: reportPath, content: "# Capture report\n\nCaptured cli.plain.\n" } },
            { id: "s1", name: "submit_capture", arguments: { summary: "Captured cli.plain with one functional spec." } },
          ],
        ]) as never,
      });
      expect(agent.toolExecution).toBe("parallel");
      await agent.prompt("write report and submit capture");

      const submitResult = agent.state.messages.find((m) => m.role === "toolResult" && m.toolCallId === "s1");
      expect(submitResult).toBeDefined();
      expect(submitResult?.role === "toolResult" && submitResult.isError).toBe(false);
      const submitText = submitResult?.role === "toolResult" && submitResult.content[0]?.type === "text" ? submitResult.content[0].text : "";
      expect(submitText).not.toContain("There is no report");
      expect(submitText).toContain("The capture is done");
    } finally {
      await session.dispose();
    }
  });

  it("keeps batches without sequential tools running concurrently in parallel", async () => {
    const events: string[] = [];
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });

    const probeTool: AgentTool<any, any> = {
      name: "probe",
      label: "Probe",
      description: "Parallel probe",
      parameters: Type.Object({ slot: Type.String() }),
      async execute(_id, params: { slot: string }) {
        events.push(`start:${params.slot}`);
        if (params.slot === "first") {
          await firstGate;
        } else {
          releaseFirst();
        }
        events.push(`end:${params.slot}`);
        return { content: [{ type: "text", text: params.slot }], details: {} };
      },
    };

    const agent = new Agent({
      initialState: { tools: [probeTool] },
      streamFn: scriptedStream([
        [
          { id: "p1", name: "probe", arguments: { slot: "first" } },
          { id: "p2", name: "probe", arguments: { slot: "second" } },
        ],
      ]) as never,
    });
    expect(agent.toolExecution).toBe("parallel");
    await agent.prompt("fan out");

    // "second" started while "first" was still awaiting firstGate - proving non-sequential batches stay parallel.
    expect(events.slice(0, 2)).toEqual(["start:first", "start:second"]);
  });
});
