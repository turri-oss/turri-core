import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { writeTestScripts } from "../support/index.ts";
import type { AskUser, AskUserIO } from "../../src/agent/ask.ts";
import type { TurriHost } from "../../src/chat/chat-contracts.ts";
import type { SessionEvent, SkillProgress } from "../../src/chat/events.ts";

/**
 * The seams a front-end draws through (view.ts): each hook called where the terminal's drawing was, with what it read -
 * and turri behaving as it always has for a session with no view.
 */

// No test calls a model: a pulse that fails for good is diagnosed by an agent on the coding model - here, by none.
vi.mock("../../src/healing/diagnose.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/healing/diagnose.ts")>()),
  diagnoseFailure: async () => undefined,
}));

/** What cultivate runs, scripted: a skill whose interview asks one question, its answer its artifact. */
vi.mock("../../src/skills/genome.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/skills/genome.ts")>()),
  runSkill: vi.fn(async (options: { askUser: AskUser }) => ({
    ok: true,
    artifacts: {},
    output: await options.askUser({ question: "Which stack?", options: ["Flask", "Django"] }),
  })),
}));

/** What each chat's subagent tool is given: its sub-agents' model among it. */
const subagentDeps: Array<{ cwd: string; model: (ctx: never) => string | undefined }> = [];
vi.mock("../../src/capture/subagent.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/capture/subagent.ts")>();
  return { ...actual, subagentTool: (deps: (typeof subagentDeps)[number]) => (subagentDeps.push(deps), actual.subagentTool(deps as never)) };
});

const { askUserVia, createTurriCore } = await import("../../src/chat/extension.ts");
const { DECLINED } = await import("../../src/agent/ask.ts");

let project: string;
let before: string;
beforeEach(() => {
  project = realpathSync(mkdtempSync(join(tmpdir(), "turri-view-")));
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
type Tool = { name: string; execute: (...args: unknown[]) => Promise<{ content: Array<{ text: string }>; details?: unknown }> };

/** pi as a chat's extension is built into it: what is registered and appended kept, in order, and nothing else done. */
function recordingPi(own: Record<string, unknown> = {}) {
  const order: string[] = [];
  const entries: Array<{ type: string; data: unknown }> = [];
  const messages: Array<{ customType: string; content: string; details?: unknown; display?: boolean }> = [];
  const commands = new Map<string, Command>();
  const tools = new Map<string, Tool>();
  const handlers = new Map<string, Handler[]>();
  const pi = new Proxy(
    {},
    {
      get: (_target, key) => {
        if (key === "registerCommand")
          return (name: string, command: Command) => {
            order.push(`/${name}`);
            commands.set(name, command);
          };
        if (key === "registerTool") return (tool: Tool) => void tools.set(tool.name, tool);
        if (key === "on") return (event: string, handler: Handler) => handlers.set(event, [...(handlers.get(event) ?? []), handler]);
        if (key === "appendEntry") return (type: string, data: unknown) => (order.push(`entry ${type}`), entries.push({ type, data }));
        if (typeof key === "string" && Object.hasOwn(own, key)) return own[key];
        if (key === "sendMessage")
          return (message: { customType: string; content: string; details?: unknown; display?: boolean }) => void messages.push(message);
        return () => undefined;
      },
    },
  ) as never;
  /** The chat's session started, its handlers run in order as pi runs them. */
  const start = async (ctx: unknown) => {
    for (const handler of handlers.get("session_start") ?? []) await handler({}, ctx);
  };
  return { pi, order, entries, messages, commands, tools, handlers, start };
}

/** A session whose chats are opened by a driver of the test's: each built into a pi of its own, kept in `pis`. */
function withChats(host: TurriHost = {}, options: Parameters<typeof createTurriCore>[1] = {}) {
  const session = createTurriCore(host, options);
  const pis: Array<ReturnType<typeof recordingPi>> = [];
  session.setDriver({
    create: async () => {
      const made = recordingPi();
      pis.push(made);
      await session.extension(made.pi);
    },
    dispose: async () => {},
  });
  return { session, pis };
}

/** A chat's context, as pi hands it to the extension's handlers. */
const contextOf = (hasUI: boolean, ui: Record<string, unknown> = {}) => ({
  hasUI,
  cwd: project,
  model: undefined,
  sessionManager: { getBranch: () => [], getEntries: () => [] },
  ui: { notify: () => {}, setWorkingMessage: () => {}, ...ui },
});

const settled = () => new Promise((resolve) => setTimeout(resolve, 60));

describe("work shared by the session's chats", () => {
  it("changes chat activity before reporting the first pulse running and the last pulse ending", async () => {
    writeFileSync(join(project, "config.turri.yaml"), "parallel-jobs: 2\nsentinel: false\n");
    const order: string[] = [];
    const session = createTurriCore({ onJobChange: (job) => order.push(`${job.kind} ${job.status}`) });
    session.onChats(() => order.push("activity"));
    let release!: () => void;
    const blocked = new Promise<void>((resolve) => {
      release = resolve;
    });
    try {
      const first = session.jobs.start({
        kind: "regenerate",
        summary: "first",
        run: async () => {
          await blocked;
          return { report: "done" };
        },
      });
      const second = session.jobs.start({ kind: "conformance", summary: "second", run: async () => ({ report: "done" }) });
      await session.jobs.wait(second.id);
      release();
      await session.jobs.wait(first.id);
      expect(order.filter((entry) => !entry.endsWith("queued"))).toEqual([
        "activity",
        "regenerate running",
        "conformance running",
        "conformance succeeded",
        "activity",
        "regenerate succeeded",
      ]);
    } finally {
      release();
      await session.dispose();
    }
  });

  it("stops forwarding incidents and counting agent calls when the session closes", async () => {
    const { reportModelEvent } = await import("../../src/context/activity.ts");
    const events: SessionEvent[] = [];
    const session = createTurriCore({ onEvent: (event) => events.push(event) });
    const report = () => {
      reportModelEvent({ kind: "provider_stall", role: "planner" });
      reportModelEvent({ kind: "call", role: "planner", usage: { input: 1, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0.25 } });
    };
    report();
    await session.dispose();
    report();
    expect(events).toEqual([expect.objectContaining({ type: "incident" }), { type: "agentCost", role: "planner", cost: 0.25, total: 0.25 }]);
  });
});

describe("the banner of each chat", () => {
  it("names in the banner who runs turri - the front end as it said it, else the core", async () => {
    const { coreIdentity } = await import("../../src/system/environment.ts");
    for (const client of [undefined, { name: "turri", version: "9.9.9", commit: "abcdef1234", changed: true }]) {
      const session = createTurriCore({}, client !== undefined ? { client } : {});
      const { pi, start, entries } = recordingPi();
      try {
        await session.extension(pi);
        await start(contextOf(false));
        const banner = entries.find((entry) => entry.type === "turri_banner")?.data;
        expect(banner).toMatchObject(
          client !== undefined
            ? { name: "turri", version: "9.9.9", commit: "abcdef1", changed: true }
            : { name: "@turri-dev/core", version: coreIdentity().version },
        );
        expect(banner).not.toHaveProperty("versions");
      } finally {
        await session.dispose();
      }
    }
  });
  it("is appended once a chat, however often the chat starts again", async () => {
    const { session, pis } = withChats();
    await session.open({ hidden: true });
    await pis[0]!.start(contextOf(false));
    await pis[0]!.start(contextOf(false));
    expect(pis[0]!.order.filter((step) => step === "entry turri_banner")).toHaveLength(1);
  });
});

describe("what the model reads of a chat", () => {
  it("recovers a saved image read on the rejecting model and keeps it visible on another provider", async () => {
    const { session, pis } = withChats();
    try {
      await session.open({ hidden: true });
      const model = { provider: "amazon-bedrock", id: "example", input: ["text", "image"] };
      const text = { type: "text", text: "Screenshot.png" };
      const image = { type: "image", data: "original", mimeType: "image/png" };
      const read = { role: "toolResult", toolCallId: "call", toolName: "read", content: [text, image] };
      const error = {
        role: "assistant",
        stopReason: "error",
        provider: model.provider,
        model: model.id,
        errorMessage: "This model doesn't support the image field for user messages.",
      };
      const next = { role: "user", content: "ignore the image then?" };
      const context = pis[0]!.handlers.get("context")![0]!;
      const send = (messages: unknown[], current = model) => context({ type: "context", messages }, { ...contextOf(false), model: current });
      const saved = [read, error, next];
      const placeholder = { type: "text", text: expect.stringContaining("Image omitted") };
      const omitted = { ...read, content: [text, placeholder] };
      expect(await send(saved)).toEqual({ messages: [omitted, error, next] });
      expect(await send(saved, { ...model, provider: "other" })).toEqual({ messages: saved });
      expect(await send([read], { ...model, input: ["text"] })).toEqual({ messages: [omitted] });
      const invalid = [read, { ...error, errorMessage: "Invalid image dimensions" }, next];
      expect(await send(invalid)).toEqual({ messages: invalid });
      expect(read.content[1]).toBe(image);
    } finally {
      await session.dispose();
    }
  });

  it("reads each of turri's own messages inside a note, and the person's next message beside it as theirs", async () => {
    const { session, pis } = withChats();
    try {
      await session.open({ hidden: true });
      // A conclusion told with no turn of its own, then the person's next message: one turn as the model reads it.
      const concluded = {
        role: "custom",
        customType: "turri_sentinel_concluded",
        content: "The sentinel is done with tidy pulse 1: it holds.",
        display: false,
        timestamp: 1,
      };
      const person = { role: "user", content: [{ type: "text", text: ".json goes under documents, not code." }], timestamp: 2 };
      const theirs = { role: "custom", customType: "another_extension", content: "Not turri's.", display: false, timestamp: 3 };
      const parts = { role: "custom", customType: "turri_job_landed", content: [{ type: "text", text: "Pulse 1 landed." }], display: false, timestamp: 4 };
      const [handler] = pis[0]!.handlers.get("context") ?? [];
      const { messages } = (await handler!({ type: "context", messages: [concluded, person, theirs, parts] }, contextOf(false))) as { messages: unknown[] };
      expect(messages).toEqual([
        { ...concluded, content: "<turri-note>\nThe sentinel is done with tidy pulse 1: it holds.\n</turri-note>" },
        person,
        theirs,
        {
          ...parts,
          content: [
            { type: "text", text: "<turri-note>" },
            { type: "text", text: "Pulse 1 landed." },
            { type: "text", text: "</turri-note>" },
          ],
        },
      ]);
      // As it was sent, in the transcript.
      expect(concluded.content).toBe("The sentinel is done with tidy pulse 1: it holds.");
    } finally {
      await session.dispose();
    }
  });
});

describe("/pulses", () => {
  it("asks the front end to show the pulses, and lists them in the chat when it shows none", async () => {
    const revealed: Array<[unknown, unknown]> = [];
    for (const reveal of [(target: unknown, context: unknown) => (revealed.push([target, context]), true), undefined]) {
      const { session, pis } = withChats(reveal !== undefined ? { reveal } : {});
      try {
        await session.open({ hidden: true });
        await pis[0]!.commands.get("pulses")!.handler("", contextOf(true));
        expect(pis[0]!.order.filter((step) => step === "entry turri_command_outcome").length).toBe(reveal !== undefined ? 0 : 1);
      } finally {
        await session.dispose();
      }
    }
    expect(revealed).toEqual([[{ kind: "pulses" }, { chat: expect.any(String) }]]);
  });
});

describe("/capture", () => {
  /** A chat whose messages to its agent are kept: what /capture sends, and with which options. */
  const captureChat = async (options: Parameters<typeof createTurriCore>[1] = {}) => {
    const sent: Array<{ message: { customType: string; content: string; details?: unknown }; options?: { triggerTurn?: boolean } }> = [];
    const progress: unknown[] = [];
    const done: unknown[] = [];
    const session = createTurriCore(
      {
        onEvent: (event) => {
          if (event.type === "captureProgress") progress.push(event.progress);
          if (event.type === "captureDone") done.push(event);
        },
      },
      options,
    );
    const chat = recordingPi({ sendMessage: (message: never, options: never) => void sent.push({ message, options }) });
    await session.extension(chat.pi);
    const capture = (args: string, ctx: Record<string, unknown> = {}) =>
      chat.commands.get("capture")!.handler(args, { ...contextOf(true), mode: "tui", ...ctx });
    const briefs = () => sent.filter((each) => each.message.customType === "turri_capture");
    return { session, chat, sent, capture, briefs, progress, done };
  };
  const codebase = () => {
    const root = join(project, "app");
    mkdirSync(join(root, "src"), { recursive: true });
    writeFileSync(join(root, "src", "main.py"), "import sys\n\nprint(sys.argv)\n");
    writeFileSync(join(root, "README.md"), "# app\n");
    return root;
  };

  it("makes the project it writes - the config in use, conformance tests on - and briefs the chat's agent with the codebase counted", async () => {
    writeFileSync(
      join(project, "config.turri.yaml"),
      "conformance-tests: false\nmodule: old.plain\nharness-model: p/talk:high\n# Try each pulse.\nrelease-after-pulse: true\ntest-advisor:\n  on: true\n",
    );
    const root = codebase();
    const { session, capture, briefs } = await captureChat();
    try {
      await capture("./app");
      const plainDir = join(root, "plain");
      const config = readFileSync(join(plainDir, "config.turri.yaml"), "utf8");
      expect(config).toContain("conformance-tests: true");
      expect(config).toContain("harness-model: p/talk:high");
      expect(config).not.toContain("module:");
      // Only what turri reads, by the names it reads them by: the captured project's banner says nothing of its config.
      expect(config).toContain("# Try each pulse.\nlaunch-after-pulse: true\n");
      expect(config).not.toMatch(/release-after-pulse|test-advisor|on: true/);
      // The codebase it is captured from, and the resources turri copied into base/.
      expect(config).toContain("capture-from: ..");
      expect(config).toContain("base-folder: base");
      expect(readFileSync(join(plainDir, "base", "README.md"), "utf8")).toBe("# app\n");
      expect(existsSync(join(plainDir, "base", "src"))).toBe(false);
      expect(readFileSync(join(plainDir, ".turri", "capture", "map.md"), "utf8")).toContain("### src/main.py - 3 lines, python");
      expect(existsSync(join(plainDir, ".turri", "capture", "map.json"))).toBe(true);
      expect(briefs()).toHaveLength(1);
      const [{ message, options }] = briefs() as [ReturnType<typeof briefs>[number]];
      expect(message.details).toEqual({ root, plainDir, started: expect.any(Number), piece: 1 });
      expect(options).toEqual({ triggerTurn: true, deliverAs: "followUp" });
      expect(message.content).toContain(`Capture the codebase at ${root} into ***plain, in the project ${plainDir}`);
      expect(message.content).toContain("Code: 1 file, 3 lines");
      expect(message.content).toContain("- slice 1, ~3 lines: src/main.py (3)");
      expect(message.content).not.toMatch(/budget|about \d+ (module|functional spec)/i);
      expect(message.content).toContain("README.md");
      expect(message.content).toContain("The person is here: ask only what the code cannot tell you");
      expect(message.content).not.toContain("never ask");
      expect(message.content).not.toContain("This capture was started before");
    } finally {
      await session.dispose();
    }
  });

  it("goes on with a capture started before, and refuses a folder that holds something else", async () => {
    const root = codebase();
    const { session, chat, capture, briefs } = await captureChat();
    try {
      mkdirSync(join(root, "plain"));
      writeFileSync(join(root, "plain", "notes.txt"), "mine\n");
      await capture("./app");
      expect(briefs()).toHaveLength(0);
      expect(chat.entries.at(-1)).toMatchObject({
        type: "turri_command_outcome",
        data: { level: "error", text: expect.stringContaining("holds notes.txt and no capture of turri's") },
      });
      await capture("./app --into elsewhere");
      expect(briefs()).toHaveLength(1);
      expect(briefs()[0]!.message.details).toEqual({ root, plainDir: join(project, "elsewhere"), started: expect.any(Number), piece: 1 });
      await capture("./app --into elsewhere");
      expect(briefs()[1]!.message.content).toContain("This capture was started before");
      // With no plan given before, none is shown again: the agent is asked for one.
      expect(briefs()[1]!.message.content).toContain("No plan of an earlier run is shown");
      await capture("./nowhere");
      expect(chat.entries.at(-1)).toMatchObject({ data: { level: "error", text: `${join(project, "nowhere")} is not a folder. Nothing was started.` } });
      expect(briefs()).toHaveLength(2);
    } finally {
      await session.dispose();
    }
  });

  it("says a refusal on standard error and exits 1 when nobody sees the chat - turri capture, pi's print mode", async () => {
    const root = codebase();
    const { session, capture, briefs } = await captureChat();
    const written: string[] = [];
    const stderr = vi.spyOn(process.stderr, "write").mockImplementation((text) => (written.push(String(text)), true));
    const exitCode = process.exitCode;
    try {
      mkdirSync(join(root, "plain"));
      writeFileSync(join(root, "plain", "notes.txt"), "mine\n");
      await capture("./app", { hasUI: false, mode: "print" });
      expect(briefs()).toHaveLength(0);
      expect(written.join("")).toContain("holds notes.txt and no capture of turri's");
      expect(process.exitCode).toBe(1);
    } finally {
      stderr.mockRestore();
      process.exitCode = exitCode;
      await session.dispose();
    }
  });

  it("keeps a refusal in the chat alone in the terminal, where the person reads it", async () => {
    const root = codebase();
    const { session, capture } = await captureChat();
    const stderr = vi.spyOn(process.stderr, "write");
    try {
      mkdirSync(join(root, "plain"));
      writeFileSync(join(root, "plain", "notes.txt"), "mine\n");
      await capture("./app");
      expect(stderr.mock.calls.map(([text]) => String(text)).join("")).not.toContain("notes.txt");
      expect(process.exitCode ?? 0).toBe(0);
    } finally {
      stderr.mockRestore();
      await session.dispose();
    }
  });

  it("captures the piece the person names, with their guide, then the next one built on it - going on with one stopped before it was done", async () => {
    const root = codebase();
    writeFileSync(join(project, "guide.md"), "Name the modules after what a person does with the app: src/main.py starts it.\n");
    const { session, chat, capture, briefs, done } = await captureChat();
    try {
      await capture("./app the billing functionality --guide missing.md");
      expect(chat.entries.at(-1)).toMatchObject({
        data: { level: "error", text: `--guide names a file of guidance for the capture, and ${join(project, "missing.md")} is not one. Nothing was started.` },
      });

      await capture("./app the billing functionality --guide guide.md");
      const plainDir = join(root, "plain");
      const work = join(plainDir, ".turri", "capture");
      expect(chat.entries.at(-1)).toMatchObject({
        data: {
          level: "info",
          text: expect.stringContaining(
            `Capturing piece 1 of ${root} - "the billing functionality" - into ${plainDir}, with the guide guide.md. The chat's agent finds it from a map of the whole codebase - 1 code files, 3 lines of code`,
          ),
        },
      });
      const billing = briefs()[0]!.message;
      expect(billing.details).toEqual({ root, plainDir, started: expect.any(Number), piece: 1, what: "the billing functionality" });
      expect(billing.content).toContain(
        `Capture a piece of the codebase at ${root} into ***plain, in the project ${plainDir}: what the person asked for, in\ntheir words:\n\nthe billing functionality\n\n`,
      );
      expect(billing.content).toContain("this is piece 1: the rest of it is for the\npieces to come");
      expect(billing.content).toContain(
        "The person gave a guide for this piece, from guide.md:\n\nName the modules after what a person does with the app: src/main.py starts it.\n\n",
      );
      expect(billing.content).toContain(`- ${join(work, "pieces", "1", "request.md")}: the person's request for this piece`);
      expect(billing.content).toContain("- The code of this piece is accounted for");
      expect(billing.content).not.toContain("All the code is accounted for");
      expect(billing.content).not.toContain("The pieces of this codebase captured before this one");
      expect(readFileSync(join(work, "pieces", "1", "request.md"), "utf8")).toContain("the billing functionality");

      // The person's request names code, and is not the capture's account of it; the piece's code is asked about alone.
      const branch = [{ type: "custom_message", ...billing }];
      const ctx = { ...contextOf(true), mode: "tui", sessionManager: { getBranch: () => branch, getEntries: () => branch } } as never;
      const coverage = async (params: { files?: string[]; code?: string[] }) =>
        (await chat.tools.get("capture_coverage")!.execute("id", params, undefined, undefined, ctx)).content[0]!.text;
      expect(await coverage({})).toContain("No working file in");
      writeFileSync(join(work, "pieces", "1", "plan.md"), "billing: src/main.py\n");
      expect(await coverage({ code: ["src/"] })).toBe("Named in 1 working file (pieces/1/plan.md): all 3 lines of code in src.");
      expect(await coverage({ code: ["lib"] })).toContain("No code of the codebase is in lib");

      // Done: the next /capture is a new piece, on top of it.
      writeFileSync(
        join(plainDir, "billing.plain"),
        "***implementation reqs***\n\n- :Implementation: is Python.\n\n***functional specs***\n\n# print-arguments\nPrint the arguments it was given.\n",
      );
      writeFileSync(join(work, "report.md"), "# Captured billing\n");
      writeTestScripts(plainDir);
      const submitted = (await chat.tools.get("submit_capture")!.execute("id", { summary: "Billing: one module." }, undefined, undefined, ctx)).content[0]!
        .text;
      expect(submitted).toContain("This piece of the capture is done - piece 1");
      expect(submitted).toContain("/capture alone the rest of the codebase");
      for (const handler of chat.handlers.get("agent_settled") ?? []) await handler({}, ctx);
      expect(done).toEqual([expect.objectContaining({ type: "captureDone", plainDir, what: "the billing functionality" })]);

      await capture("./app the authoring functionality");
      expect(chat.entries.at(-1)).toMatchObject({
        data: {
          text: expect.stringContaining(`Capturing piece 2 of ${root} - "the authoring functionality" - into ${plainDir}, building on the piece before it.`),
        },
      });
      const authoring = briefs()[1]!.message;
      expect(authoring.details).toMatchObject({ piece: 2, what: "the authoring functionality" });
      expect(authoring.content).toContain(
        "The pieces of this codebase captured before this one, as the person asked for them:\n1. the billing functionality - done\n\nWhat they wrote",
      );
      expect(authoring.content).toContain("Its modules continue their chain: the first sets its `base` to the\nlast module of the pieces before");
      expect(authoring.content).not.toContain("The person gave a guide");
      expect(authoring.content).not.toContain("This piece was started before");

      // Stopped before it was done, and asked for again: gone on with.
      await capture("./app");
      expect(briefs()[2]!.message.details).toMatchObject({ piece: 2, what: "the authoring functionality" });
      expect(briefs()[2]!.message.content).toContain("This piece was started before.");

      // Something else asked for instead: a new piece, the one stopped left as it was.
      await capture("./app exports");
      expect(chat.entries.at(-1)).toMatchObject({
        data: { text: expect.stringContaining("Stopped before it was done, and left as it was: piece 2, the authoring functionality.") },
      });
      expect(briefs()[3]!.message.content).toContain("1. the billing functionality - done\n2. the authoring functionality - stopped before it was done\n");
    } finally {
      await session.dispose();
    }
  });

  it("captures the rest of the codebase when nothing is asked for after its pieces", async () => {
    const root = codebase();
    const { session, capture, briefs } = await captureChat();
    const { finishPiece } = await import("../../src/capture/pieces.ts");
    try {
      await capture("./app billing");
      finishPiece(join(root, "plain"), 1);
      await capture("./app");
      const rest = briefs()[1]!.message.content;
      expect(rest).toContain(`Capture the rest of the codebase at ${root} into ***plain`);
      expect(rest).toContain("1. billing - done");
      expect(rest).toContain("- All the code is accounted for: captured - by this piece or the ones before - or left out with why.");
    } finally {
      await session.dispose();
    }
  });

  it("goes on capturing from the project a capture wrote - the next piece of its codebase, into it - and says so as it opens", async () => {
    const root = codebase();
    const plainDir = join(root, "plain");
    const { finishPiece } = await import("../../src/capture/pieces.ts");
    const { capturedText } = await import("../../src/capture/capture.ts");
    const first = await captureChat();
    try {
      await first.capture("./app the billing functionality");
      finishPiece(plainDir, 1);
    } finally {
      await first.session.dispose();
    }
    writeFileSync(join(plainDir, ".turri", "capture", "report.md"), "# Captured billing\n");
    // Opened in the captured project: its first chat says the capture goes on from there.
    const opened = capturedText(plainDir, "Billing.");
    expect(opened).toContain("Piece 1 of the capture that writes this project - the billing functionality - is done. Its report, .turri/capture/report.md:");
    expect(opened).toContain(`The rest of ${root} is still to capture, and the capture goes on from here: /capture with what to capture next`);

    process.chdir(plainDir);
    const { session, chat, capture, briefs } = await captureChat();
    try {
      await capture("the authoring functionality");
      expect(chat.entries.at(-1)).toMatchObject({
        data: {
          level: "info",
          text: expect.stringContaining(`Capturing piece 2 of ${root} - "the authoring functionality" - into ${plainDir}, building on the piece before it.`),
        },
      });
      const authoring = briefs()[0]!.message;
      expect(authoring.details).toEqual({ root, plainDir, started: expect.any(Number), piece: 2, what: "the authoring functionality" });
      expect(authoring.content).toContain("1. the billing functionality - done");

      // Done here: regenerated, and gone on with, here.
      writeFileSync(
        join(plainDir, "app.plain"),
        "***implementation reqs***\n\n- :Implementation: is Python.\n\n***functional specs***\n\n# print-arguments\nPrint the arguments it was given.\n",
      );
      writeFileSync(join(plainDir, ".turri", "capture", "report.md"), "# Captured billing and authoring\n");
      writeTestScripts(plainDir);
      const branch = [{ type: "custom_message", ...authoring }];
      const ctx = { ...contextOf(true), mode: "tui", sessionManager: { getBranch: () => branch, getEntries: () => branch } } as never;
      const submitted = (await chat.tools.get("submit_capture")!.execute("id", { summary: "Authoring." }, undefined, undefined, ctx)).content[0]!.text;
      expect(submitted).toContain("/capture alone the rest of the codebase - here - and that /regenerate, here, regenerates what is captured so far");

      // The captured project is not a codebase to capture.
      await capture(".");
      expect(chat.entries.at(-1)).toMatchObject({
        data: {
          level: "error",
          text: `${plainDir} is the project a capture of ${root} wrote, not a codebase: /capture there, with no path, goes on capturing ${root} into it. Nothing was started.`,
        },
      });
    } finally {
      await session.dispose();
    }
  });

  it("captures the codebase a project is captured from, into that project, from there with no path - building into nothing", async () => {
    const root = codebase();
    const plainDir = join(root, "plain");
    mkdirSync(plainDir);
    writeFileSync(join(plainDir, "config.turri.yaml"), "capture-from: ..\n");
    process.chdir(plainDir);
    const { session, capture, briefs } = await captureChat();
    try {
      await capture("");
      expect(briefs()).toHaveLength(1);
      const brief = briefs()[0]!.message;
      expect(brief.details).toEqual({ root, plainDir, started: expect.any(Number), piece: 1 });
      expect(brief.content).not.toContain("builds into this codebase");
      expect(brief.content).toContain("The regenerated code starts from that folder.");
      const config = readFileSync(join(plainDir, "config.turri.yaml"), "utf8");
      expect(config).toContain("capture-from: ..");
      expect(config).toContain("base-folder: base");
      expect(config).not.toContain("build-into:");
      expect(readFileSync(join(plainDir, "base", "README.md"), "utf8")).toBe("# app\n");
      // Capturing a subfolder path inside the codebase from plain/ writes into plain/, never <subfolder>/plain.
      mkdirSync(join(root, "src", "sp_ui", "sandworm"), { recursive: true });
      writeFileSync(join(root, "src", "sp_ui", "sandworm", "worm.py"), "WORM = 1\n");
      await capture("../src/sp_ui/sandworm");
      expect(existsSync(join(root, "src", "sp_ui", "sandworm", "plain"))).toBe(false);
      expect(briefs().at(-1)!.message.details).toMatchObject({
        root,
        plainDir,
        what: "src/sp_ui/sandworm",
      });
    } finally {
      await session.dispose();
    }
  });

  it("refuses to capture another codebase into a project captured from one", async () => {
    const root = codebase();
    const other = join(project, "other");
    mkdirSync(other);
    writeFileSync(join(other, "main.py"), "print(1)\n");
    const plainDir = join(root, "plain");
    mkdirSync(plainDir);
    writeFileSync(join(plainDir, "config.turri.yaml"), "capture-from: ..\n");
    const { session, chat, capture, briefs } = await captureChat();
    try {
      await capture(`./other --into ${plainDir}`);
      expect(briefs()).toHaveLength(0);
      expect(chat.entries.at(-1)).toMatchObject({
        data: {
          level: "error",
          text: `${plainDir} is captured from ${root} (capture-from:), so a capture into it is of that codebase: /capture there with no path - or name another folder with --into. Nothing was started.`,
        },
      });
    } finally {
      await session.dispose();
    }
  });

  it("captures the codebase a project builds into, into that project - its config kept, conformance tests on - and goes on there", async () => {
    const root = codebase();
    const plainDir = join(root, "plain");
    mkdirSync(plainDir);
    writeFileSync(join(plainDir, "config.turri.yaml"), "# The person's own.\nconformance-tests: false\nbuild-into: ..\n");
    writeFileSync(join(plainDir, ".gitignore"), "/.turri/*\n");
    process.chdir(plainDir);
    const { session, chat, capture, briefs, done } = await captureChat();
    try {
      // The project is no codebase of its own: its code is the folder it builds into.
      await capture(".");
      expect(chat.entries.at(-1)).toMatchObject({
        data: {
          level: "error",
          text: `${plainDir} is a project that builds into ${root} (build-into:), not a codebase: /capture there, with no path, captures ${root} into it. Nothing was started.`,
        },
      });
      expect(briefs()).toHaveLength(0);

      await capture("only the /links, leave the rest");
      expect(chat.entries.at(-1)).toMatchObject({
        data: { level: "info", text: expect.stringContaining(`Capturing piece 1 of ${root} - "only the /links, leave the rest" - into ${plainDir}.`) },
      });
      const brief = briefs()[0]!.message;
      expect(brief.details).toEqual({ root, plainDir, started: expect.any(Number), piece: 1, what: "only the /links, leave the rest" });
      expect(brief.content).toContain(
        `${plainDir} builds into this codebase (\`build-into:\` in its config): turri regenerates the code in the codebase itself`,
      );
      expect(brief.content).toContain("the base folder is not used while");
      // The codebase mapped without the project in it - turri's folder at the codebase's root - and the project's config
      // kept, conformance tests turned on.
      const map = readFileSync(join(root, ".turri", "capture", "map.md"), "utf8");
      expect(existsSync(join(plainDir, ".turri", "capture"))).toBe(false);
      expect(map).toContain("### src/main.py - 3 lines, python");
      expect(map).not.toContain("config.turri.yaml");
      const config = readFileSync(join(plainDir, "config.turri.yaml"), "utf8");
      expect(config).toContain("# The person's own.");
      expect(config).toContain("build-into: ..");
      // base/ written and named, and ignored: build-into: names the codebase capture-from: does.
      expect(config).toContain("capture-from: ..");
      expect(config).toContain("base-folder: base");
      expect(existsSync(join(plainDir, "base", "README.md"))).toBe(true);
      const { buildIntoProblem } = await import("../../src/project/place.ts");
      expect(buildIntoProblem(plainDir)).toBeUndefined();
      expect(config).toContain("conformance-tests: true");
      expect(config).not.toContain("conformance-tests: false");
      expect(readFileSync(join(plainDir, ".gitignore"), "utf8")).toBe("/.turri/*\n");

      // Done here: regenerated here, into the codebase - no project of its own to open.
      writeFileSync(
        join(plainDir, "links.plain"),
        "***implementation reqs***\n\n- :Implementation: is Python.\n\n***functional specs***\n\n# print-arguments\nPrint the arguments it was given.\n",
      );
      writeFileSync(join(root, ".turri", "capture", "report.md"), "# Captured /links\n");
      writeTestScripts(plainDir);
      const branch = [{ type: "custom_message", ...brief }];
      const ctx = { ...contextOf(true), mode: "tui", sessionManager: { getBranch: () => branch, getEntries: () => branch } } as never;
      const submitted = (await chat.tools.get("submit_capture")!.execute("id", { summary: "/links." }, undefined, undefined, ctx)).content[0]!.text;
      expect(submitted).toContain("This piece of the capture is done - piece 1");
      expect(submitted).toContain("/regenerate, here, regenerates what is captured so far");
      for (const handler of chat.handlers.get("agent_settled") ?? []) await handler({}, ctx);
      expect(done).toEqual([expect.objectContaining({ type: "captureDone", root, plainDir: process.cwd() })]);

      // The next piece goes on there too: the codebase, holding the project's .turri - the capture's records in it - at
      // its root, is no captured project for that.
      await capture("the rest of the endpoints");
      expect(chat.entries.at(-1)).toMatchObject({ data: { level: "info", text: expect.stringContaining(`Capturing piece 2 of ${root}`) } });
      expect(briefs()).toHaveLength(2);
    } finally {
      await session.dispose();
    }
  });

  it("runs its sub-agents on the chat's own model", async () => {
    writeFileSync(join(project, "config.turri.yaml"), "coding-model: p/project-coder:low\n");
    const session = createTurriCore({});
    const chat = recordingPi();
    await session.extension(chat.pi);
    try {
      const { model } = subagentDeps.at(-1)!;
      expect(model({ ...contextOf(true), model: { provider: "p", id: "talker" } } as never)).toBe("p/talker");
    } finally {
      await session.dispose();
    }
  });

  it("says what code the capture's working files do not name yet - all of them but the map, or the ones it names", async () => {
    const root = codebase();
    writeFileSync(join(root, "src", "greet.py"), "def hello():\n    return 'hello'\n\n\ndef bye():\n    return 'bye'\n");
    const { session, chat, capture, briefs } = await captureChat();
    try {
      await capture("./app");
      const plainDir = join(root, "plain");
      const work = join(plainDir, ".turri", "capture");
      const coverage = async (branch: unknown[], params: { files?: string[] } = {}) => {
        const ctx = { ...contextOf(true), sessionManager: { getBranch: () => branch, getEntries: () => branch } } as never;
        return (await chat.tools.get("capture_coverage")!.execute("id", params, undefined, undefined, ctx)).content[0]!.text;
      };
      expect(await coverage([])).toBe("This chat is capturing no codebase: /capture starts one.");
      const briefed = [{ type: "custom_message", ...briefs()[0]!.message }];
      expect(await coverage(briefed)).toContain("No working file in");
      writeFileSync(join(work, "plan.md"), "## 1. greet\ncode: src/greet.py, src/main.py\n");
      mkdirSync(join(work, "chapters", "1"), { recursive: true });
      writeFileSync(join(work, "chapters", "1", "sources.md"), "greet/say-hello: /tmp/copy/code/src/greet.py:1-2\n");
      expect(await coverage(briefed)).toBe("Named in 2 working files (chapters/1/sources.md, plan.md): all 9 lines of code.");
      const written = await coverage(briefed, { files: ["chapters", "notes.md"] });
      expect(written).toContain("Not found in");
      expect(written).toContain("Named in 1 working file (chapters/1/sources.md): 2 of 9 lines of code. Not yet:");
      expect(written).toContain("- src/greet.py: bye (5-6)");
      expect(written).not.toContain("hello (1-2)");
    } finally {
      await session.dispose();
    }
  });

  it("shows the person the agent's plan and how far through it the capture is, as the agent says it - its spinner still while its turn is over", async () => {
    const root = codebase();
    const { session, chat, capture, briefs, progress } = await captureChat();
    try {
      await capture("./app");
      const plainDir = join(root, "plain");
      expect(progress).toEqual([expect.objectContaining({ root, plainDir, phases: [], current: -1, fraction: 0, working: true })]);
      const call = async (branch: unknown[], params: object) => {
        const ctx = { ...contextOf(true), sessionManager: { getBranch: () => branch, getEntries: () => branch } } as never;
        return chat.tools.get("capture_progress")!.execute("id", params, undefined, undefined, ctx);
      };
      expect((await call([], { phase: 1 })).content[0]!.text).toBe("This chat is capturing no codebase: /capture starts one.");
      const briefed = [{ type: "custom_message", ...briefs()[0]!.message }];

      const planned = await call(briefed, {
        phases: [{ title: "Plan the modules" }, { title: "Write the modules", share: 3 }],
        phase: 1,
        doing: "reading the map",
      });
      expect(planned.content[0]!.text).toBe("Shown to the person: phase 1 of 2, Plan the modules - 0% of the capture.");
      expect(planned.details).toEqual({ plan: ["Plan the modules", "Write the modules"], started: { phase: 1, of: 2, title: "Plan the modules" } });
      expect(progress.at(-1)).toMatchObject({ current: 0, doing: "reading the map", working: true });

      const wrong = await call(briefed, { phase: 3 });
      expect(wrong).toMatchObject({
        details: { failed: true },
        content: [{ text: expect.stringContaining("`phase` 3 is not in the plan: it numbers the phases from 1 to 2. The bar is as it was.") }],
      });
      expect(progress).toHaveLength(2);

      const moved = await call(briefed, { phase: 2, done: 2, total: 4, doing: "module 3, orders" });
      expect(moved.content[0]!.text).toBe("Shown to the person: phase 2 of 2, Write the modules - 2 of 4 - 62% of the capture.");
      expect((await call(briefed, { done: 3 })).details).toEqual({});
      expect(progress.at(-1)).toMatchObject({ current: 1, done: 3, total: 4, fraction: 0.8125 });
      expect(JSON.parse(readFileSync(join(plainDir, ".turri", "capture", "progress.json"), "utf8"))).toMatchObject({ current: 1, done: 3, total: 4 });

      // The agent's turn over - asking the person, or stopped - and back at it.
      for (const handler of chat.handlers.get("agent_settled") ?? []) await handler({}, contextOf(true));
      expect(progress.at(-1)).toMatchObject({ current: 1, working: false });
      for (const handler of chat.handlers.get("agent_start") ?? []) await handler({}, contextOf(true));
      expect(progress.at(-1)).toMatchObject({ current: 1, working: true });

      // Going on with it, in a session of its own: where it was is shown again.
      await capture("./app");
      expect(progress.at(-1)).toMatchObject({
        phases: [
          { title: "Plan the modules", share: 1 },
          { title: "Write the modules", share: 3 },
        ],
        current: 1,
        done: 3,
        working: true,
      });
      expect(briefs()[1]!.message.content).toContain("The plan you last gave capture_progress is still shown");
    } finally {
      await session.dispose();
    }
  });

  it("resumes the brief's saved plan when the chat last showed another capture", async () => {
    const root = codebase();
    const { session, chat, capture, briefs, progress } = await captureChat();
    try {
      await capture("./app");
      const branch = [{ type: "custom_message", ...briefs()[0]!.message }];
      const ctx = { ...contextOf(true), sessionManager: { getBranch: () => branch, getEntries: () => branch } };
      const update = (params: object) => chat.tools.get("capture_progress")!.execute("id", params, undefined, undefined, ctx);
      await update({ phases: [{ title: "Write" }], phase: 1, total: 4, done: 1 });
      mkdirSync(join(project, "other"));
      writeFileSync(join(project, "other", "main.py"), "print(1)\n");
      await capture("./other");
      expect(progress.at(-1)).toMatchObject({ root: join(project, "other"), phases: [] });
      expect((await update({ done: 2 })).content[0]!.text).toBe("Shown to the person: phase 1 of 1, Write - 2 of 4 - 50% of the capture.");
      expect(progress.at(-1)).toMatchObject({ root, fraction: 0.5, working: true });
    } finally {
      await session.dispose();
    }
  });

  it("reports an interrupted wait for a testing script without ending the capture", async () => {
    const { writingScript } = await import("../../src/pulses/scripts-being-written.ts");
    const plainDir = join(codebase(), "plain");
    const { session, chat, capture, briefs, progress, done } = await captureChat();
    const stop = writingScript({ project: plainDir, kind: "unit" });
    try {
      await capture("./app");
      const branch = [{ type: "custom_message", ...briefs()[0]!.message }];
      const ctx = { ...contextOf(true), sessionManager: { getBranch: () => branch, getEntries: () => branch } };
      const controller = new AbortController();
      const update = vi.fn();
      const waiting = chat.tools.get("submit_capture")!.execute("id", { summary: "App" }, controller.signal, update, ctx);
      controller.abort();
      expect(await waiting).toEqual({
        content: [
          { type: "text", text: "Stopped while the unit testing script was being written: the capture is not done. Call submit_capture again to wait for it." },
        ],
        details: { failed: true },
      });
      expect(update).toHaveBeenCalledWith({
        content: [{ type: "text", text: "Waiting for the unit testing script, being written in the background." }],
        details: {},
      });
      for (const handler of chat.handlers.get("agent_settled") ?? []) await handler({}, ctx);
      expect(progress.at(-1)).toMatchObject({ plainDir, fraction: 0, working: false });
      expect(done).toEqual([]);
    } finally {
      stop();
      await session.dispose();
    }
  });

  it("ends only once the testing scripts being written are on disk and the project checks out - this run's report written - then tells the front ends", async () => {
    const root = codebase();
    const { session, chat, capture, briefs, progress, done } = await captureChat();
    const { writingScript } = await import("../../src/pulses/scripts-being-written.ts");
    try {
      await capture("./app");
      const plainDir = join(root, "plain");
      const report = join(plainDir, ".turri", "capture", "report.md");
      const branch = [{ type: "custom_message", ...briefs()[0]!.message }];
      const ctx = { ...contextOf(true), mode: "tui", sessionManager: { getBranch: () => branch, getEntries: () => branch } } as never;
      const summary = "One module, app.plain: print-arguments.";
      const submit = async () => (await chat.tools.get("submit_capture")!.execute("id", { summary }, undefined, undefined, ctx)).content[0]!.text;

      const notYet = await submit();
      expect(notYet).toContain("The capture is not done yet:");
      expect(notYet).toContain(`There is no report: write ${report}.`);
      expect(notYet).toContain(`${plainDir} holds no module`);

      writeFileSync(
        join(plainDir, "app.plain"),
        "***implementation reqs***\n\n- :Implementation: is Python.\n\n***functional specs***\n\n# print-arguments\nPrint the arguments it was given.\n",
      );
      // An earlier run's report - a capture gone on with after one that finished - is not this run's.
      writeFileSync(report, "# Captured app, before\n");
      const before = new Date(Date.now() - 60 * 60 * 1000);
      utimesSync(report, before, before);
      expect(await submit()).toContain(`The report in ${report} is an earlier run's: write this run's.`);
      writeFileSync(report, "# Captured app\n");
      const config = readFileSync(join(plainDir, "config.turri.yaml"), "utf8");
      writeFileSync(
        join(plainDir, "config.turri.yaml"),
        `${config}# prepare-environment-script: test_scripts/prepare.sh\n when none is named.\nmodule: app.plain\n`,
      );
      const broken = await submit();
      expect(broken).toContain("config.turri.yaml, line");
      expect(broken).toContain("is read as empty while it does not parse");
      writeFileSync(join(plainDir, "config.turri.yaml"), config);
      expect(await submit()).toContain("There is no unit testing script for app.plain: cultivate implement-unit-testing-script");

      // Both being written in the background: it waits for them, whatever else is done.
      const unit = writingScript({ project: plainDir, kind: "unit" });
      const conformance = writingScript({ project: plainDir, kind: "conformance" });
      let ended: string | undefined;
      const waiting = submit().then((text) => (ended = text));
      await settled();
      expect(ended).toBeUndefined();
      writeTestScripts(plainDir);
      unit();
      await settled();
      expect(ended).toBeUndefined();
      conformance();
      await waiting;
      expect(ended).toContain(`The capture is done: every testing script is on disk, and the project in ${plainDir} checks out.`);
      expect(ended).toContain(`\`cd ${join("app", "plain")}\`, then \`turri\`, then /regenerate`);
      // Its progress at the end - with no plan given, as here - and taken off as the turn is over.
      expect(progress.at(-1)).toMatchObject({ current: 0, fraction: 1, working: false });

      // Told once the turn that ended it is over, never before - and once.
      expect(done).toEqual([]);
      for (const handler of chat.handlers.get("agent_settled") ?? []) await handler({}, ctx);
      expect(progress.at(-1)).toBeNull();
      expect(done).toEqual([{ type: "captureDone", chat: expect.any(String), root, plainDir, summary, report }]);
      for (const handler of chat.handlers.get("agent_settled") ?? []) await handler({}, ctx);
      expect(done).toHaveLength(1);
    } finally {
      await session.dispose();
    }
  });

  it("shows the capture's report in the first chat of a session opened in the project it wrote - its agent reading it too - or its summary when there is none", async () => {
    mkdirSync(join(project, ".turri", "capture"), { recursive: true });
    const report = join(project, ".turri", "capture", "report.md");
    writeFileSync(report, "# Captured app\n\nOne module, app.plain.\n");
    const opened = async (summary: string) => {
      const { session, pis } = withChats({}, { captured: { summary } });
      try {
        for (const _ of [1, 2]) await session.open({ hidden: true });
        for (const made of pis) await made.start(contextOf(true));
        await settled();
        return pis.map((made) => made.messages.filter((message) => message.customType === "turri_capture_report"));
      } finally {
        await session.dispose();
      }
    };
    const told = await opened("One module, app.plain: print-arguments.");
    expect(told[0]).toEqual([
      {
        customType: "turri_capture_report",
        content:
          "The capture that wrote this project is done. Its report, .turri/capture/report.md:\n\n# Captured app\n\nOne module, app.plain.\n\nThe ***plain here is the source of truth now: /regenerate builds it, its first module first.",
        display: true,
        details: { report },
      },
    ]);
    expect(told[1]).toEqual([]);
    rmSync(report);
    expect((await opened("One module, app.plain: print-arguments."))[0]![0]!.content).toBe(
      "Capture finished: One module, app.plain: print-arguments.\n\nThe ***plain here is the source of truth now: /regenerate builds it, its first module first.",
    );
  });

  it("waits for the agent to end when nobody is there to answer, and tells it never to ask", async () => {
    codebase();
    const { session, capture, briefs } = await captureChat();
    try {
      const waitForIdle = vi.fn(async () => {});
      await capture("app", { mode: "print", hasUI: false, waitForIdle });
      expect(waitForIdle).toHaveBeenCalledOnce();
      expect(briefs()[0]!.message.content).toContain("Nobody is here to answer: never ask.");
      expect(briefs()[0]!.message.content).not.toContain("The person is here");
      await capture("app", { waitForIdle });
      expect(waitForIdle).toHaveBeenCalledOnce();
    } finally {
      await session.dispose();
    }
  });

  it("skips test reqs, scenarios and the conformance testing script when capture-conformance is false or --skip-capture-conformance overrides it", async () => {
    const { setConfigOverrides } = await import("../../src/project/config.ts");
    const root = codebase();
    setConfigOverrides(project, { captureConformance: false });
    const { session, capture, briefs } = await captureChat();
    try {
      await capture("./app");
      const plainDir = join(root, "plain");
      const config = readFileSync(join(plainDir, "config.turri.yaml"), "utf8");
      expect(config).toContain("conformance-tests: false");
      expect(config).toContain("capture-conformance: false");
      const content = briefs()[0]!.message.content;
      expect(content).toContain("Conformance is off for this capture");
      expect(content).toContain("write NO\n  `***test reqs***`");
      expect(content).toContain("never call `implement-conformance-testing-script`");
      expect(content).not.toContain("implement-unit-testing-script and\n  implement-conformance-testing-script side by side");
    } finally {
      setConfigOverrides(project, undefined);
      await session.dispose();
    }
  });
});

it("keeps a typed command through refusals and the interrupted-run choice, then spends it on resume", async () => {
  const { skillRunDir } = await import("../../src/project/paths.ts");
  const { loadSkill } = await import("../../src/skills/skill.ts");
  const { runSkill } = await import("../../src/skills/genome.ts");
  const dir = join(project, ".turri", "skills", "probe");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "SKILL.md"), "---\nname: probe\ndescription: Check.\nmetadata:\n  command-only: true\n---\n\n## Steps\n\n### look\n\nLook.\n");
  const runDir = skillRunDir(project, "probe");
  mkdirSync(runDir, { recursive: true });
  const interrupted = { step: "look", updatedAt: "2026-01-01" };
  writeFileSync(join(runDir, "run.json"), JSON.stringify({ skill: "probe", status: "running", ...interrupted }));
  const sendUserMessage = vi.fn();
  const { pi, commands, tools } = recordingPi({ sendUserMessage });
  const session = createTurriCore({});
  try {
    await session.extension(pi);
    const call = (params = {}) => tools.get("cultivate")!.execute("id", { skill: "probe", ...params }, undefined, undefined, contextOf(false));
    const refused = await call();
    expect(refused.details).toEqual({ notStarted: true });
    await commands.get("probe")!.handler("  check it  ", contextOf(false));
    expect(sendUserMessage).toHaveBeenCalledWith("/probe check it", { deliverAs: "followUp" });
    expect((await call({ plainFile: "absent.plain" })).content[0]!.text).toContain("There is no absent.plain");
    expect((await call()).details).toEqual({ interrupted });
    vi.mocked(runSkill).mockImplementationOnce(async ({ messages, skillDir }) => {
      messages!.read("  add\n   details ");
      writeFileSync(join(project, "app.plain"), "***plain\n");
      return { skill: loadSkill(skillDir), ok: true, output: "done", artifacts: { look: "done" } };
    });
    const result = await call({ resume: true });
    expect(vi.mocked(runSkill).mock.calls.at(-1)![0]).toMatchObject({ resume: true, runDir });
    expect(result.details).toEqual({ ok: true, artifacts: { look: "done" } });
    expect(result.content[0]!.text).toBe(
      [
        "probe: finished. It has no review gates, so nothing checked its work: read what it changed before you report it.",
        "It changed 1 file in the project: app.plain.",
        "app.plain changed, and nothing is regenerated from that yet: call regenerate for its module, and the code and its conformance tests are brought up to the memento.",
        "",
        "While it ran, the person said to it - its agent read and acted on each:",
        "- add details",
        "",
        "<artifact>",
        "done",
        "</artifact>",
        "",
        "<trace>",
        "skill: probe",
        "  look -> no gate",
        "</trace>",
      ].join("\n"),
    );
    expect(await call({ fresh: true })).toEqual(refused);
  } finally {
    await session.dispose();
  }
});

it("keeps a review gate without a UI and reports the trace without disclosing a rejected artifact", async () => {
  const { loadSkill } = await import("../../src/skills/skill.ts");
  const { runSkill } = await import("../../src/skills/genome.ts");
  vi.mocked(runSkill).mockImplementationOnce(async ({ skillDir, escalate }) => {
    const ok = await escalate({ step: "review", question: "Accept?", critique: "Incomplete", artifact: "draft" });
    return { skill: loadSkill(skillDir), ok, artifacts: {}, output: "draft" };
  });
  const session = createTurriCore({});
  const { pi, tools } = recordingPi();
  try {
    await session.extension(pi);
    const result = await tools.get("cultivate")!.execute("id", { skill: "debug-memento" }, undefined, undefined, contextOf(false));
    expect(result.details).toEqual({ ok: false, artifacts: {} });
    expect(result.content[0]!.text).toContain("stopped at a gate. No approved artifact.");
    expect(result.content[0]!.text).toContain("  no UI available for human review - gate stands\n</trace>");
    expect(result.content[0]!.text).not.toContain("<artifact>");
  } finally {
    await session.dispose();
  }
});

it("releases a stopped script before ending side questions and clearing the chat's progress", async () => {
  const { runningSkill } = await import("../../src/chat/btw.ts");
  const { JobStoppedError } = await import("../../src/context/activity.ts");
  const { scriptBeingWritten, onScriptRunEnded } = await import("../../src/pulses/scripts-being-written.ts");
  const name = "implement-unit-testing-script";
  const order: unknown[] = [];
  const record = (event: string) => order.push([event, scriptBeingWritten(project, "unit"), runningSkill()?.skill]);
  const stop = onScriptRunEnded(() => record("released"));
  const session = createTurriCore({
    onEvent: (e) => {
      if (e.type === "skillProgress") record(e.progress ? "started" : "cleared");
    },
  });
  const { pi, tools } = recordingPi();
  try {
    await session.extension(pi);
    vi.mocked((await import("../../src/skills/genome.ts")).runSkill).mockRejectedValueOnce(new JobStoppedError());
    const result = await tools.get("cultivate")!.execute("id", { skill: name }, undefined, undefined, { ...contextOf(false), mode: "print" });
    expect(result.details).toEqual({ stopped: true });
    expect(result.content[0]!.text).toContain("stopped by the person, in its first step. It can be continued with resume: true.");
    expect(order).toEqual([
      ["started", true, name],
      ["released", false, name],
      ["cleared", false, undefined],
    ]);
  } finally {
    stop();
    await session.dispose();
  }
});

it("reports a foreground skill's phases and retry in its own chat and clears its progress on failure", async () => {
  const dir = join(project, ".turri", "skills", "probe");
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, "SKILL.md"),
    "---\nname: probe\ndescription: Check.\nmetadata:\n  phases:\n    stack: chooses\n    product: writes\n---\n\n## Steps\n\n### stack\n\nChoose.\n\n### product\n\nWrite.\n",
  );
  vi.mocked((await import("../../src/skills/genome.ts")).runSkill).mockImplementationOnce(async ({ report }) => {
    report.step("stack", 1);
    report.step("stack", 2);
    throw new Error("interrupted test run");
  });
  const events: SessionEvent[] = [];
  const session = createTurriCore({ onEvent: (e) => events.push(e) });
  const { pi, tools } = recordingPi();
  await session.extension(pi);
  try {
    await expect(tools.get("cultivate")!.execute("id", { skill: "probe" }, undefined, undefined, contextOf(true))).rejects.toThrow("interrupted test run");
    const progress: Array<SkillProgress | null> = [
      { skill: "probe", phases: ["stack", "product"], current: -1, attempt: 1 },
      { skill: "probe", phases: ["stack", "product"], current: 0, attempt: 1, about: "chooses" },
      { skill: "probe", phases: ["stack", "product"], current: 0, attempt: 2, about: "chooses" },
      null,
    ];
    expect(events.filter((e) => e.type === "skillProgress")).toEqual(
      progress.map((step) => ({ type: "skillProgress", chat: session.chats()[0]!.id, progress: step })),
    );
  } finally {
    await session.dispose();
  }
});

it("runs a skill for a module of another project - a capture's - in that project", async () => {
  const dir = join(project, ".turri", "skills", "probe");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "SKILL.md"), "---\nname: probe\ndescription: Check.\n---\n\n## Steps\n\n### look\n\nLook.\n");
  const captured = join(project, "app", "plain");
  mkdirSync(captured, { recursive: true });
  writeFileSync(join(captured, "config.turri.yaml"), "conformance-tests: true\n");
  writeFileSync(join(captured, "app.plain"), "***plain\n");
  writeFileSync(join(project, "here.plain"), "***plain\n");
  const runSkill = vi.mocked((await import("../../src/skills/genome.ts")).runSkill);
  for (const _ of [1, 2]) runSkill.mockImplementationOnce(async () => ({ ok: true, artifacts: {}, output: "done" }) as never);
  const session = createTurriCore({});
  const { pi, tools } = recordingPi();
  await session.extension(pi);
  try {
    await tools.get("cultivate")!.execute("id", { skill: "probe", plainFile: "app/plain/app.plain" }, undefined, undefined, contextOf(true));
    expect(runSkill.mock.calls.at(-1)![0]).toMatchObject({ cwd: captured });
    await tools.get("cultivate")!.execute("id", { skill: "probe", plainFile: "here.plain", fresh: true }, undefined, undefined, contextOf(true));
    expect(runSkill.mock.calls.at(-1)![0]).toMatchObject({ cwd: project });
  } finally {
    await session.dispose();
  }
});

async function cliRefusal(chat: ReturnType<typeof recordingPi>) {
  const call = { type: "tool_call", toolName: "bash", toolCallId: "cli", input: { command: "turri regenerate app.plain" } };
  for (const handler of chat.handlers.get("tool_call") ?? []) {
    const result = await handler(call, contextOf(false));
    if (result !== undefined) return result;
  }
  for (const handler of chat.handlers.get("tool_result") ?? []) await handler({ ...call, type: "tool_result", isError: false }, contextOf(false));
  return undefined;
}

it("honours a CLI request only in its chat until the next personal message, even across extension input", async () => {
  const { session, pis } = withChats();
  try {
    await session.open({ hidden: true });
    await session.open({ hidden: true });
    const send = async (source: string, text: string) => {
      for (const handler of pis[0]!.handlers.get("input") ?? []) await handler({ type: "input", source, text }, contextOf(false));
    };
    await send("interactive", "use the CLI for this");
    await send("extension", "build the module");
    expect(await cliRefusal(pis[1]!)).toMatchObject({ block: true });
    expect(await cliRefusal(pis[0]!)).toBeUndefined();
    await send("interactive", "build the module");
    expect(await cliRefusal(pis[0]!)).toMatchObject({ block: true });
  } finally {
    await session.dispose();
  }
});

it("checks a config write even when the path has the chat's @ prefix", async () => {
  const session = createTurriCore({});
  const { pi, handlers } = recordingPi();
  try {
    await session.extension(pi);
    const input = { path: "@config.turri.yaml", content: "module: [" };
    const results = await Promise.all(
      (handlers.get("tool_call") ?? []).map((handler) => handler({ type: "tool_call", toolCallId: "cfg", toolName: "write", input }, contextOf(true))),
    );
    expect(results).toContainEqual(expect.objectContaining({ block: true, reason: expect.stringContaining("nothing was written") }));
  } finally {
    await session.dispose();
  }
});

it("refuses a missing module before starting the skill or showing progress", async () => {
  const events: SessionEvent[] = [];
  const session = createTurriCore({ onEvent: (event) => events.push(event) });
  const { pi, tools } = recordingPi();
  const { runSkill } = await import("../../src/skills/genome.ts");
  const count = vi.mocked(runSkill).mock.calls.length;
  try {
    await session.extension(pi);
    const result = await tools
      .get("cultivate")!
      .execute("id", { skill: "implement-unit-testing-script", plainFile: "missing.plain" }, undefined, undefined, contextOf(true));
    expect(result).toMatchObject({ details: { notStarted: true }, content: [{ text: "There is no missing.plain here. Nothing was started." }] });
    expect(vi.mocked(runSkill).mock.calls).toHaveLength(count);
    expect(events.some((event) => event.type === "skillProgress")).toBe(false);
  } finally {
    await session.dispose();
  }
});

it("never lets the chat's write or edit leave a config.turri.yaml that parsed not parsing - the edit is put back, and said", async () => {
  const config = "# Optional: the .plain file turri regenerate builds when none is named.\nmodule: app.plain\n";
  writeFileSync(join(project, "config.turri.yaml"), config);
  const session = createTurriCore({});
  const { pi, handlers } = recordingPi();
  await session.extension(pi);
  const call = async (toolCallId: string, toolName: string, input: object) => {
    for (const handler of handlers.get("tool_call") ?? []) {
      const result = await handler({ type: "tool_call", toolCallId, toolName, input }, contextOf(true));
      if (result !== undefined) return result;
    }
    return undefined;
  };
  const result = async (toolCallId: string, toolName: string, input: object) => {
    for (const handler of handlers.get("tool_result") ?? []) {
      const changed = await handler(
        { type: "tool_result", toolCallId, toolName, input, content: [{ type: "text", text: "Edited." }], isError: false },
        contextOf(true),
      );
      if (changed !== undefined) return changed;
    }
    return undefined;
  };
  try {
    const blocked = await call("w1", "write", { path: "config.turri.yaml", content: "module: app.plain\n  review: true\n" });
    expect(blocked).toMatchObject({ block: true, reason: expect.stringMatching(/^config\.turri\.yaml, line 2 does not parse: .* nothing was written/) });

    const cut = {
      path: "config.turri.yaml",
      edits: [{ oldText: "# Optional: the .plain file turri regenerate builds", newText: "review: true\n# a comment\n" }],
    };
    expect(await call("e1", "edit", cut)).toBeUndefined();
    writeFileSync(join(project, "config.turri.yaml"), "review: true\n# a comment\n when none is named.\nmodule: app.plain\n");
    expect(await result("e1", "edit", cut)).toMatchObject({
      isError: true,
      content: [{ type: "text", text: expect.stringContaining("config.turri.yaml is as it was") }],
    });
    expect(readFileSync(join(project, "config.turri.yaml"), "utf8")).toBe(config);

    const fine = { path: "config.turri.yaml", edits: [{ oldText: "module: app.plain", newText: "module: app.plain\nreview: true" }] };
    await call("e2", "edit", fine);
    writeFileSync(join(project, "config.turri.yaml"), `${config}review: true\n`);
    expect(await result("e2", "edit", fine)).toBeUndefined();
    expect(readFileSync(join(project, "config.turri.yaml"), "utf8")).toBe(`${config}review: true\n`);
  } finally {
    await session.dispose();
  }
});

describe("pi's own settings, last in /settings", () => {
  const pickPi = (notified: string[]) =>
    contextOf(true, { select: async (_title: string, lines: string[]) => lines[lines.length - 1], notify: (message: string) => void notified.push(message) });

  it("open where the front end has them", async () => {
    const opened: string[] = [];
    const notified: string[] = [];
    const { session, pis } = withChats({ openPiSettings: () => opened.push("pi") > 0 });
    await session.open({ hidden: true });
    await pis[0]!.commands.get("settings")!.handler("", pickPi(notified));
    expect(opened).toEqual(["pi"]);
    expect(notified).toEqual([]);
  });

  it("are said to open only where the front end has them, in one that has none", async () => {
    const notified: string[] = [];
    const { session, pis } = withChats();
    await session.open({ hidden: true });
    await pis[0]!.commands.get("settings")!.handler("", pickPi(notified));
    expect(notified).toEqual(["pi's own settings open only where the app you use has them."]);
  });
});

describe("a question in a chat with a screen", () => {
  it("is put in pi's own dialogs with no front end's - what to read above the question", async () => {
    const asked: Array<{ title: string; options: string[] }> = [];
    const ctx = contextOf(true, {
      select: async (title: string, options: string[]) => {
        asked.push({ title, options });
        return options[1];
      },
    });
    const kept: string[] = [];
    const answer = await askUserVia(ctx as never, (question, answered) => kept.push(`${question} ${answered}`))({
      question: "Which CRM first?",
      options: ["HubSpot", "Salesforce"],
      context: "Both have an API.",
    });
    expect(answer).toBe("Salesforce");
    expect(asked[0]!.title).toBe("Both have an API.\n\nWhich CRM first?");
    expect(asked[0]!.options).toEqual(expect.arrayContaining(["HubSpot", "Salesforce"]));
    expect(kept).toEqual(["Which CRM first? Salesforce"]);
  });

  it("closes pi's dialog when the turn that asked it stops, and comes back declined", async () => {
    const turn = new AbortController();
    let dialog: AbortSignal | undefined;
    const ctx = {
      ...contextOf(true, {
        select: (_title: string, _options: string[], opts: { signal: AbortSignal }) => {
          dialog = opts.signal;
          return new Promise(() => {});
        },
      }),
      signal: turn.signal,
    };
    const asked = askUserVia(ctx as never, () => {})({ question: "Ship it?", options: ["Yes"] });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(dialog?.aborted).toBe(false);
    turn.abort();
    expect(await asked).toBe(DECLINED);
    expect(dialog?.aborted).toBe(true);
  });

  it("is put in the front end's dialogs over pi's", async () => {
    const events: string[] = [];
    const dialogs: AskUserIO = {
      select: async (title, options) => {
        events.push(`front end asked ${title}`);
        return options[1];
      },
      input: async () => undefined,
    };
    const ctx = contextOf(true, { select: async () => void events.push("pi's select"), setWorkingMessage: () => void events.push("working message") });
    const answer = await askUserVia(ctx as never, () => {}, undefined, dialogs)({ question: "Ship it?", options: ["Yes", "Not yet"] });
    expect(answer).toBe("Not yet");
    expect(events).toEqual(["front end asked Ship it?"]);
  });

  /** A chat's context with a screen whose own dialogs say so when they are opened. */
  const withPiDialogs = (events: string[]) =>
    contextOf(true, {
      select: async () => void events.push("pi's select"),
      input: async () => void events.push("pi's input"),
      setWidget: () => {},
    });

  /** A front end's dialogs for each chat, saying what they were asked and answering with the second option. */
  const frontEndDialogs = (events: string[]) => ({
    dialogs: (chat: string): AskUserIO => ({
      select: async (title, options) => (events.push(`${chat === "" ? "?" : "front end"} asked ${title}`), options[1]),
      input: async () => undefined,
    }),
  });

  it("is put in the front end's dialogs from the ask_user of a session's chat, never in pi's", async () => {
    const events: string[] = [];
    const { session, pis } = withChats({}, frontEndDialogs(events));
    await session.open({ hidden: true });
    const result = await pis[0]!.tools
      .get("ask_user")!
      .execute("id", { question: "Ship it?", options: ["Yes", "Not yet"] }, undefined, undefined, withPiDialogs(events));
    expect(result.content[0]!.text).toContain("Not yet");
    expect(events).toEqual(["front end asked Ship it?"]);
  });

  it("is put in the front end's dialogs from a skill's interview in a session's chat, never in pi's", async () => {
    const events: string[] = [];
    const { session, pis } = withChats({}, frontEndDialogs(events));
    await session.open({ hidden: true });
    const result = await pis[0]!.tools
      .get("cultivate")!
      .execute("id", { skill: "debug-memento", context: "The mementos disagree." }, undefined, undefined, withPiDialogs(events));
    expect(result.content[0]!.text).toContain("<artifact>\nDjango\n</artifact>");
    expect(events).toEqual(["front end asked Which stack?"]);
  });
});

describe("a person's chat and harness-model", () => {
  const model = (provider: string, id: string) => ({ provider, id });
  /** A chat of the person's on a pi whose models are `models`, signed in to `signedIn`: what it was put on, kept. */
  async function chatOn(models: Array<{ provider: string; id: string }>, signedIn: Set<string>) {
    const events: SessionEvent[] = [];
    const session = createTurriCore({ onEvent: (event) => events.push(event) });
    const put: string[] = [];
    let on: { provider: string; id: string } | undefined = model("amazon-bedrock", "us.anthropic.claude-sonnet");
    const made = recordingPi({
      setModel: async (chosen: { provider: string; id: string }) => (put.push(`${chosen.provider}/${chosen.id}`), (on = chosen), true),
      setThinkingLevel: (level: string) => void put.push(`:${level}`),
    });
    session.setDriver({ create: async () => void (await session.extension(made.pi)), dispose: async () => {} });
    await session.open({ hidden: true });
    const ctx = () => ({
      ...contextOf(false),
      model: on,
      modelRegistry: {
        find: (provider: string, id: string) => models.find((each) => each.provider === provider && each.id === id),
        hasConfiguredAuth: (found: { provider: string }) => signedIn.has(found.provider),
      },
    });
    /** Something sent to the chat: whether it went on to the model. */
    const send = async (text: string) => {
      for (const handler of made.handlers.get("input") ?? []) {
        const result = (await handler({ type: "input", text, source: "interactive" }, ctx())) as { action: string } | undefined;
        if (result?.action === "handled") return false;
      }
      return true;
    };
    return { session, events, put, send, made, start: () => made.start(ctx()), choose: (chosen: { provider: string; id: string }) => void (on = chosen) };
  }

  it("does not authorise a CLI call from input refused while the provider was signed out", async () => {
    writeFileSync(join(project, "config.turri.yaml"), "harness-model: openai/gpt-6-astra\n");
    const signedIn = new Set<string>();
    const { session, send, start, made } = await chatOn([model("openai", "gpt-6-astra")], signedIn);
    try {
      await start();
      expect(await send("use the CLI for this")).toBe(false);
      signedIn.add("openai");
      await start();
      expect(await cliRefusal(made)).toMatchObject({ block: true });
    } finally {
      await session.dispose();
    }
  });

  it("is put on harness-model as it starts, with its thinking", async () => {
    writeFileSync(join(project, "config.turri.yaml"), "harness-model: openai/gpt-6-astra:high\n");
    const { session, put, start } = await chatOn([model("openai", "gpt-6-astra")], new Set(["openai"]));
    try {
      await start();
      expect(put).toEqual(["openai/gpt-6-astra", ":high"]);
    } finally {
      await session.dispose();
    }
  });

  it("sends nothing to a model while harness-model's provider is not signed in - said, and heard - until it is", async () => {
    writeFileSync(join(project, "config.turri.yaml"), "harness-model: openai/gpt-6-astra\n");
    const signedIn = new Set<string>();
    const { session, events, put, send, start } = await chatOn([model("openai", "gpt-6-astra")], signedIn);
    try {
      await start();
      expect(put).toEqual([]);
      expect(await send("build the todo app")).toBe(false);
      const chat = session.chats()[0]!.id;
      expect(events).toContainEqual({ type: "outOfReach", chat, outOfReach: { model: "openai/gpt-6-astra", provider: "openai", why: "signed-out" } });
      expect(events).toContainEqual(
        expect.objectContaining({ type: "notification", chat, level: "error", text: expect.stringContaining("Nothing was sent: openai/gpt-6-astra") }),
      );
      expect(session.outOfReach(chat)?.why).toBe("signed-out");
      // Signed in: the chat is put on it, and what is sent goes on.
      signedIn.add("openai");
      await session.onHarnessModel();
      expect(put).toEqual(["openai/gpt-6-astra"]);
      expect(events.at(-1)).toEqual({ type: "outOfReach", chat, outOfReach: null });
      expect(await send("build the todo app")).toBe(true);
    } finally {
      await session.dispose();
    }
  });

  it("says a harness-model there is no such model of, as one it cannot reach", async () => {
    writeFileSync(join(project, "config.turri.yaml"), "harness-model: openai/gpt-9\n");
    const { session, send, start } = await chatOn([model("openai", "gpt-6-astra")], new Set(["openai"]));
    try {
      await start();
      expect(await send("hello")).toBe(false);
      expect(session.outOfReach(session.chats()[0]!.id)).toEqual({ model: "openai/gpt-9", provider: "openai", why: "unknown" });
    } finally {
      await session.dispose();
    }
  });

  it("keeps a model the person chose until harness-model changes, then goes with it", async () => {
    writeFileSync(join(project, "config.turri.yaml"), "harness-model: openai/gpt-6-astra\n");
    const models = [model("openai", "gpt-6-astra"), model("openai", "gpt-6-luna"), model("anthropic", "claude-opus-5-5")];
    const { session, put, send, start, choose } = await chatOn(models, new Set(["openai", "anthropic"]));
    try {
      await start();
      choose(model("openai", "gpt-6-luna"));
      expect(await send("go on")).toBe(true);
      expect(put).toEqual(["openai/gpt-6-astra"]);
      writeFileSync(join(project, "config.turri.yaml"), "harness-model: anthropic/claude-opus-5-5\n");
      expect(await send("go on")).toBe(true);
      expect(put).toEqual(["openai/gpt-6-astra", "anthropic/claude-opus-5-5"]);
    } finally {
      await session.dispose();
    }
  });

  it("leaves a chat on pi's own choice when harness-model is unset", async () => {
    const { session, put, send, start } = await chatOn([], new Set());
    try {
      await start();
      expect(await send("hello")).toBe(true);
      expect(put).toEqual([]);
    } finally {
      await session.dispose();
    }
  });
});
