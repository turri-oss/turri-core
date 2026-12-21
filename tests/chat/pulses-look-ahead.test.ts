import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { writeTestScripts } from "../support/index.ts";

// The planner's agents, counted: no test calls a model. Hello and goodbye go together, counting alone.
const planned = vi.hoisted(() => ({ calls: 0 }));
vi.mock("../../src/plan/index.ts", async (original) => ({
  ...(await original<typeof import("../../src/plan/index.ts")>()),
  llmChunkAgents: () => ({
    group: async (specs: Array<{ number: number }>) => {
      planned.calls += 1;
      return specs.length === 3
        ? {
            groups: [
              { specs: [1, 2], title: "Greetings" },
              { specs: [3], title: "Counting" },
            ],
          }
        : undefined;
    },
    place: async () => undefined,
  }),
}));

const { createTurriCore } = await import("../../src/chat/extension.ts");

type Tool = { execute: (...args: unknown[]) => Promise<{ content: Array<{ text: string }> }> };

/** turri's extension built into a pi that keeps the tools it registers. */
async function chatTools() {
  const tools = new Map<string, Tool>();
  const commands = new Map<string, { handler(args: string, ctx: unknown): Promise<void> }>();
  const pi = new Proxy(
    {},
    {
      get: (_target, key) => {
        if (key === "registerCommand") return commands.set.bind(commands);
        if (key === "registerTool") return (tool: Tool & { name: string }) => tools.set(tool.name, tool);
        return () => undefined;
      },
    },
  ) as never;
  const core = createTurriCore();
  await core.extension(pi);
  const pulses = async (params: Record<string, unknown>) =>
    (await tools.get("pulses")!.execute("call", params, undefined, undefined, { hasUI: false })).content[0]!.text;
  return { core, tools, pulses, commands };
}

let dir: string;
let before: string;
beforeEach(() => {
  before = process.cwd();
  dir = mkdtempSync(join(tmpdir(), "turri-look-ahead-"));
  process.chdir(dir);
  planned.calls = 0;
});
afterEach(() => {
  process.chdir(before);
  rmSync(dir, { recursive: true, force: true });
});

function jobGate() {
  let resolve!: () => void;
  const promise = new Promise<void>((release) => (resolve = release));
  return { promise, resolve };
}

describe("a pulse in this session", () => {
  it("reports known ids for a miss and returns the final report when asked to wait", async () => {
    const { core, pulses } = await chatTools();
    expect(await pulses({ job_id: "missing" })).toBe("No pulse missing. No pulses have been started.");
    const gate = jobGate();
    const job = core.jobs.start({ kind: "check", summary: "Checking", lanes: ["app"], run: async () => (await gate.promise, { report: "Checks passed" }) });
    try {
      expect(await pulses({ job_id: "missing" })).toBe(`No pulse missing. Known pulses: ${job.id}.`);
      expect(await pulses({ job_id: job.id })).toContain("<latest output>");
      const report = pulses({ job_id: job.id, wait: true });
      gate.resolve();
      expect(await report).toMatch(/succeeded, .*\n\nChecks passed$/);
    } finally {
      gate.resolve();
      await core.jobs.wait(job.id);
    }
  });

  it("leaves the queue intact on cancellation and halts only the selected pulse", async () => {
    const { core, commands, pulses } = await chatTools();
    const gate = jobGate();
    const first = core.jobs.start({ kind: "check", summary: "First", lanes: ["app"], run: async () => (await gate.promise, { report: "done" }) });
    const second = core.jobs.start({ kind: "check", summary: "Second", lanes: ["app"], run: async () => ({ report: "done" }) });
    const select = vi.fn((_title: string, _labels: string[]): string | undefined => undefined);
    const notify = vi.fn();
    const halt = () => commands.get("halt")!.handler("", { hasUI: true, ui: { select, notify } });
    try {
      await halt();
      expect(select).toHaveBeenCalledWith("Halt which?", [`${second.id}  queued   Second`, `${first.id}  running  First`]);
      expect(notify).not.toHaveBeenCalled();
      expect(await pulses({ job_id: second.id })).toBe(`Second: queued behind pulse ${first.id}. It starts when that finishes.`);
      select.mockImplementationOnce((_, labels) => labels[0]);
      await halt();
      expect(notify).toHaveBeenCalledWith(`Stopped Second (${second.id}) before it started.`, "info");
      expect(second.status).toBe("stopped");
      expect(first.status).toBe("running");
    } finally {
      gate.resolve();
      await Promise.all([core.jobs.wait(first.id), core.jobs.wait(second.id)]);
    }
  });
});

describe("the pulses tool's look ahead", () => {
  it("is the chat's one tool for what runs next - there is no glimpse", async () => {
    const { tools } = await chatTools();
    expect(tools.has("pulses")).toBe(true);
    expect(tools.has("glimpse")).toBe(false);
  });

  it("plans a module with plain_file, starts nothing, and shows the next pulse's prompt from the plan kept for a planned row's id", async () => {
    writeTestScripts(dir);
    writeFileSync(
      join(dir, "app.plain"),
      "***implementation reqs***\n\n- :Implementation: is Python.\n\n***functional specs***\n\n# say-hello\nSay hello.\n\n# say-goodbye\nSay goodbye.\n\n# count-to-ten\nCount to ten.\n",
    );
    const { core, pulses } = await chatTools();
    const looked = await pulses({ plain_file: "app.plain" });
    expect(looked).toContain("planned-app-1  app.plain Greetings");
    expect(looked).toContain("planned-app-2  app.plain Counting");
    expect(looked).toContain("Nothing was started.");
    expect(core.jobs.list()).toEqual([]);
    expect(existsSync(join(dir, "plain_modules", "app"))).toBe(false);

    // Listed with the rest, marked as waiting for regenerate.
    expect(await pulses({})).toMatch(/planned-app-1 +planned .*looked ahead: waits for regenerate/);

    const next = await pulses({ job_id: "planned-app-1" });
    expect(next).toContain("Planned by a look ahead");
    expect(next).toContain("<prompt>");
    expect(next).toContain("Say hello.");
    expect(next).toContain("Say goodbye.");
    const later = await pulses({ job_id: "planned-app-2" });
    expect(later).not.toContain("<prompt>");
    expect(later).toContain("its prompt depends on what that one lands");
    // Told from the plan kept: the planner ran once.
    expect(planned.calls).toBe(1);
  });

  it("refuses plain_file and job_id together", async () => {
    const { pulses } = await chatTools();
    expect(await pulses({ plain_file: "app.plain", job_id: "planned-app-1" })).toContain("Pass job_id or plain_file, not both");
  });
});
