import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * subagent: a sub-agent the chat starts - a coding agent with every ***plain rule, its tools fenced to the folders it is
 * back through submit_subagent_result. No model is called: the agent is a stub that uses the tools it was given.
 */

type StubTool = { name: string; execute: (id: string, params: Record<string, unknown>) => Promise<{ content: Array<{ text?: string }> }> };
type StubSession = { tools: StubTool[]; names: string[]; task: string; options: Record<string, unknown>; asks: number };

/** What the stub agent does with its session on each ask: given by each test. */
let agent: (session: StubSession, prompt: string) => Promise<void> = async () => {};
const sessions: StubSession[] = [];

vi.mock("../../src/agent/pi.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/agent/pi.ts")>();
  return {
    ...actual,
    createExecutor: vi.fn(async (opts: { customTools: StubTool[]; tools: string[]; task: string }) => {
      const session = {
        tools: opts.customTools,
        names: opts.tools,
        task: opts.task,
        options: opts as unknown as Record<string, unknown>,
        asks: 0,
        dispose: disposed,
        abort: aborted,
      };
      sessions.push(session);
      return session;
    }),
    timeTurns: () => {},
    ask: vi.fn(async (session: StubSession, prompt: string) => {
      session.asks += 1;
      await agent(session, prompt);
      return "Done.";
    }),
  };
});

const { subagentTool, createSubagentRegistry, MAX_AT_ONCE } = await import("../../src/capture/subagent.ts");
const disposed = vi.fn();
const aborted = vi.fn(async () => {});

let dir: string;
beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), "turri-subagent-test-")));
  mkdirSync(join(dir, "app", "src"), { recursive: true });
  writeFileSync(join(dir, "app", "src", "main.py"), "print('hello')\n");
  sessions.length = 0;
  disposed.mockClear();
  aborted.mockClear();
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const tool = (name: string, session: StubSession) => session.tools.find((candidate) => candidate.name === name)!;
const run = (params: Record<string, unknown>, signal?: AbortSignal) =>
  (
    subagentTool({ cwd: dir, model: () => "p/coder" }) as unknown as {
      execute: (...args: unknown[]) => Promise<{ content: Array<{ text: string }>; details: Record<string, unknown> }>;
    }
  ).execute("id", params, signal, undefined, {});

describe("subagent", () => {
  it("runs on the chat's model and thinking, with every ***plain rule, reads the folders it is given and hands its result back and to the file named", async () => {
    agent = async (session) => {
      const read = await tool("read", session).execute("id", { path: "src/main.py" });
      await tool("submit_subagent_result", session).execute("id", { result: `main.py: ${read.content[0]!.text!.trim()}` });
    };
    const result = await run({ task: "What does it print?", folders: ["app"], result_file: "plain/.turri/capture/chapters/app/note.md" });
    expect(result.content[0]!.text).toBe("The result of sub-agent app, saved to plain/.turri/capture/chapters/app/note.md:\n\nmain.py: print('hello')");
    expect(readFileSync(join(dir, "plain", ".turri", "capture", "chapters", "app", "note.md"), "utf8")).toBe("main.py: print('hello')\n");
    const [session] = sessions;
    expect(session!.options).toMatchObject({ cwd: join(dir, "app"), model: "p/coder", label: "subagent app", rules: true });
    // No role: it thinks as the chat does.
    expect(session!.options.role).toBeUndefined();
    // It reads and writes nothing: no write, no edit, no shell.
    expect(session!.names).not.toEqual(expect.arrayContaining(["write"]));
    expect(session!.names).not.toContain("edit");
    expect(session!.names).not.toContain("bash");
    expect(session!.task).toContain("What does it print?");
    expect(session!.task).toContain("You read; you write nothing and run nothing.");
  });

  it("writes ***plain in the folder it writes, and nowhere else", async () => {
    const refused: string[] = [];
    agent = async (session) => {
      const draft = join(dir, "plain", ".turri", "capture", "chapters", "app");
      await tool("write", session).execute("id", { path: join(draft, "app.plain"), content: "***functional specs***\n" });
      await tool("write", session).execute("id", { path: join(draft, "tests", "app", "greet.plain"), content: "---\n" });
      for (const path of ["src/new.py", join(dir, "plain", "app.plain")]) {
        await tool("write", session)
          .execute("id", { path, content: "x\n" })
          .catch((error: Error) => refused.push(error.message));
      }
      await tool("submit_subagent_result", session).execute("id", { result: "Drafted app.plain and its test plain file." });
    };
    const result = await run({ task: "Draft the app module.", folders: ["app"], writes: "plain/.turri/capture/chapters/app" });
    expect(result.content[0]!.text).toBe("Drafted app.plain and its test plain file.");
    expect(readFileSync(join(dir, "plain", ".turri", "capture", "chapters", "app", "app.plain"), "utf8")).toBe("***functional specs***\n");
    expect(existsSync(join(dir, "plain", ".turri", "capture", "chapters", "app", "tests", "app", "greet.plain"))).toBe(true);
    expect(refused).toHaveLength(2);
    expect(existsSync(join(dir, "app", "src", "new.py"))).toBe(false);
    expect(sessions[0]!.task).toContain(`You write in ${join(dir, "plain", ".turri", "capture", "chapters", "app")}, and nowhere else`);
  });

  it("fences what it reads to its folders", async () => {
    writeFileSync(join(dir, "secret.txt"), "no\n");
    let refused = "";
    agent = async (session) => {
      await tool("read", session)
        .execute("id", { path: join(dir, "secret.txt") })
        .catch((error: Error) => (refused = error.message));
      await tool("submit_subagent_result", session).execute("id", { result: "nothing" });
    };
    await run({ task: "Look around.", folders: ["app"] });
    expect(refused).not.toBe("");
  });

  it("tells one that ended its turn without a result to go on, and says when it never gave one", async () => {
    agent = async () => {};
    const result = await run({ task: "Look.", folders: ["app"], name: "quiet" });
    expect(result.content[0]!.text).toBe(
      "Sub-agent quiet ended without a result: it never called submit_subagent_result. Start it again with a narrower task.",
    );
    expect(sessions[0]!.asks).toBeGreaterThan(1);
    expect(sessions[0]!.asks).toBe(7);
  });

  it("stops a queued writer without starting a session or creating its drafts", async () => {
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    agent = async (session) => {
      await held;
      await tool("submit_subagent_result", session).execute("id", { result: "done" });
    };
    const running = Array.from({ length: MAX_AT_ONCE }, () => run({ task: "Look." }));
    const registry = createSubagentRegistry();
    const controller = new AbortController();
    const writer = subagentTool({ cwd: dir, model: () => undefined, registry });
    try {
      const queued = writer.execute("q", { task: "Write.", writes: " drafts " }, controller.signal, undefined, {} as never);
      expect(registry.list()[0]?.status).toBe("queued");
      controller.abort();
      const text = "Sub-agent drafts was stopped before it started.";
      expect(await queued).toEqual({ content: [{ type: "text", text }], details: { failed: true } });
      expect(registry.list()[0]).toMatchObject({ status: "stopped", error: text });
      expect(existsSync(join(dir, "drafts"))).toBe(false);
    } finally {
      release();
      await Promise.all(running);
    }
    expect(sessions).toHaveLength(MAX_AT_ONCE);
  });

  it("aborts a running session, discards a late submission and removes its copy after disposal", async () => {
    const controller = new AbortController();
    let copy = "";
    let presentAtDisposal = false;
    disposed.mockImplementationOnce(() => {
      presentAtDisposal = existsSync(copy);
    });
    agent = async (session) => {
      copy = String(session.options.cwd);
      controller.abort();
      await tool("submit_subagent_result", session).execute("id", { result: "late" });
    };
    const result = await run({ task: "Run.", folders: ["app"], shell: true, result_file: "notes/report.md" }, controller.signal);
    expect(result.content[0]!.text).toBe("Sub-agent notes was stopped.");
    expect(aborted).toHaveBeenCalledTimes(1);
    expect(disposed).toHaveBeenCalledTimes(1);
    expect(presentAtDisposal).toBe(true);
    expect(existsSync(copy)).toBe(false);
    expect(existsSync(join(dir, "notes"))).toBe(false);
  });

  it("lets a shell writer read a second folder but only persist drafts, even when the turn fails", async () => {
    const reference = join(dir, "reference", "facts.txt");
    mkdirSync(join(dir, "reference"));
    writeFileSync(reference, "facts");
    const draft = join(dir, "drafts", "app.plain");
    agent = async (session) => {
      const read = tool("read", session);
      const write = tool("write", session);
      await expect(read.execute("id", { path: join(dir, "app", "src", "main.py") })).rejects.toThrow();
      await expect(write.execute("id", { path: reference, content: "changed" })).rejects.toThrow();
      const facts = await read.execute("id", { path: reference });
      await write.execute("id", { path: draft, content: facts.content[0]!.text });
      throw new Error("turn failed");
    };
    const result = await run({ task: "Draft.", folders: ["app", "reference"], shell: true, writes: "drafts" });
    expect(result.content[0]!.text).toBe("Sub-agent drafts failed: turn failed");
    expect(readFileSync(draft, "utf8")).toBe("facts");
    expect(disposed).toHaveBeenCalledTimes(1);
    expect(existsSync(String(sessions[0]!.options.cwd))).toBe(false);
  });

  it("gives a shell in a copy of the codebase - never the original - and removes the copy when it ends", async () => {
    let copy = "";
    writeFileSync(join(dir, "app", "fixture.plain"), "***plain\n");
    let afterCommand = "";
    agent = async (session) => {
      copy = String(session.options.cwd);
      await tool("write", session).execute("id", { path: "src/main.py", content: "changed\n" });
      // A .plain file in the copy is its own, as the code is: a command leaves it, and one may make one to run a parser on.
      afterCommand = (await tool("bash", session).execute("id", { command: "printf '***plain\\n' > made.plain && ls" })).content
        .map((part) => part.text ?? "")
        .join("");
      await tool("submit_subagent_result", session).execute("id", { result: "ran it" });
    };
    const result = await run({ task: "Run its tests.", folders: ["app"], shell: true });
    expect(result.content[0]!.text).toBe("ran it");
    expect(afterCommand).toContain("fixture.plain");
    expect(afterCommand).toContain("made.plain");
    expect(afterCommand).not.toContain("put back");
    expect(sessions[0]!.names).toContain("bash");
    expect(sessions[0]!.task).toContain(`a copy of ${join(dir, "app")} made for you`);
    // Outside the codebase: no tool finds the original's manifest above it.
    expect(copy.startsWith(join(tmpdir(), "turri-subagent"))).toBe(true);
    expect(readFileSync(join(dir, "app", "src", "main.py"), "utf8")).toBe("print('hello')\n");
    expect(existsSync(copy)).toBe(false);
    expect(existsSync(join(dir, ".turri"))).toBe(false);
  });

  it("refuses a folder that is not there, and starts nothing", async () => {
    const result = await run({ task: "Look.", folders: ["missing"] });
    expect(result.content[0]!.text).toBe(`${join(dir, "missing")} is not a folder: the sub-agent was not started. Give the folders it may read.`);
    expect(sessions).toEqual([]);
  });

  it(`runs ${MAX_AT_ONCE} at once, the rest waiting for one to end`, async () => {
    let now = 0;
    let most = 0;
    agent = async (session) => {
      now += 1;
      most = Math.max(most, now);
      await new Promise((resolve) => setTimeout(resolve, 10));
      now -= 1;
      await tool("submit_subagent_result", session).execute("id", { result: "done" });
    };
    const results = await Promise.all(Array.from({ length: MAX_AT_ONCE + 3 }, (_, at) => run({ task: "Look.", folders: ["app"], name: `part-${at}` })));
    expect(results.every((result) => result.content[0]!.text === "done")).toBe(true);
    expect(most).toBe(MAX_AT_ONCE);
  });
});
