import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { reportActivity, reportAgent, reportNow, reportUsage } from "../../src/context/activity.ts";

let failRun = false;

vi.mock("../../src/agent/pi.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/agent/pi.ts")>();
  return {
    ...actual,
    createExecutor: vi.fn(async (opts: { customTools: Array<{ name: string; execute: (...args: unknown[]) => Promise<unknown> }>; model?: string }) => ({
      tools: opts.customTools,
      model: { provider: "anthropic", id: "claude-sonnet-4-6" },
      thinkingLevel: "high",
      abort: async () => {},
      dispose: () => {},
    })),
    ask: vi.fn(async (session: { tools: Array<{ name: string; execute: (...args: unknown[]) => Promise<unknown> }> }) => {
      reportAgent({ label: "subagent slice-1", model: "anthropic/claude-sonnet-4-6:high", turns: 1 });
      reportNow("reading src/engine");
      reportActivity("📖 read src/engine/game.ts");
      reportActivity("✎ write slice-1/engine.plain");
      reportUsage({ input: 12_000, output: 3_400, cacheRead: 20_000, cacheWrite: 0, cost: 0.14 });
      if (failRun) throw new Error("provider connection dropped");
      const submit = session.tools.find((tool) => tool.name === "submit_subagent_result");
      await submit?.execute("c1", { result: "Captured slice 1." });
      return "done";
    }),
  };
});

const { createSubagentRegistry, listSubagents, subagentTool } = await import("../../src/capture/subagent.ts");

let root: string;
beforeEach(() => {
  failRun = false;
  root = realpathSync(mkdtempSync(join(tmpdir(), "turri-subagent-reg-")));
  mkdirSync(join(root, "src"), { recursive: true });
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("the session's sub-agents registry", () => {
  it("tracks a sub-agent from queued to running to succeeded, recording its trace, model, time and cost", async () => {
    const events: Array<{ status: string; final: boolean }> = [];
    const registry = createSubagentRegistry({
      onChange: (subagent, final) => events.push({ status: subagent.status, final }),
    });
    const tool = subagentTool({ cwd: root, model: () => "anthropic/claude-sonnet-4-6:high", registry });

    await tool.execute(
      "call-1",
      { name: "slice-1", task: "Write slice 1.", folders: ["src"], writes: "drafts/slice-1" },
      undefined,
      undefined,
      {} as never,
    );

    expect(events[0]).toEqual({ status: "queued", final: false });
    expect(events.some((event) => event.status === "running" && !event.final)).toBe(true);
    expect(events.at(-1)).toEqual({ status: "succeeded", final: true });

    const [run] = registry.list();
    expect(run).toMatchObject({
      name: "slice-1",
      model: "anthropic/claude-sonnet-4-6:high",
      status: "succeeded",
      folders: ["src"],
      writes: "drafts/slice-1",
      shell: false,
    });
    expect(run!.activity).toContain("📖 read src/engine/game.ts");
    expect(run!.activity).toContain("✎ write slice-1/engine.plain");
    expect(run!.usage.cost).toBeCloseTo(0.14, 5);
    expect(run!.agents[0]?.turns).toBe(1);
    expect(registry.busy()).toBe(false);
    expect(listSubagents(registry)).toContain("✓ slice-1 · anthropic/claude-sonnet-4-6:high · ");
    expect(listSubagents(registry)).toContain("$0.14");
  });

  it("records failure status and error while keeping the trace collected before it failed", async () => {
    failRun = true;
    const registry = createSubagentRegistry();
    const tool = subagentTool({ cwd: root, model: () => "anthropic/claude-sonnet-4-6:high", registry });

    await tool.execute("call-2", { name: "slice-2", task: "Write slice 2.", folders: ["src"] }, undefined, undefined, {} as never);

    const [run] = registry.list();
    expect(run?.status).toBe("failed");
    expect(run?.error).toContain("provider connection dropped");
    expect(run?.activity).toContain("📖 read src/engine/game.ts");
  });
});
