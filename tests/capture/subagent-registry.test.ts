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
  const assignment = { name: "reader", task: "Read the engine.", folders: ["src"], shell: false };

  it("forwards trimmed progress before recording it and keeps working when a change observer throws", () => {
    const events: string[] = [];
    const registry = createSubagentRegistry({
      onChange(run, final) {
        events.push(`${run.status}:${run.activity.length}:${final}`);
        throw new Error("panel closed");
      },
    });
    const run = registry.enqueue(assignment);
    const onActivity = (line: string) => events.push(`progress:${line}:${run.activity.length}`);
    const sink = registry.sink(run.id, { onActivity });
    registry.start(run.id);
    registry.start(run.id);
    registry.recordActivity(run.id, "  first ");
    sink.activity("  second ");
    sink.activity("  ");
    registry.sink("unknown", { onActivity }).activity(" other ");
    registry.finish(run.id, "succeeded");
    expect(run.activity).toEqual(["first", "second"]);
    expect(events).toEqual([
      "queued:0:false",
      "running:0:false",
      "running:1:false",
      "progress:second:1",
      "running:2:false",
      "progress::2",
      "progress:other:2",
      "succeeded:2:true",
    ]);
  });

  it("keeps the latest 300 activity lines across both sources and the latest 200 transcript entries", () => {
    const registry = createSubagentRegistry();
    const run = registry.enqueue(assignment);
    const sink = registry.sink(run.id);
    const lines = Array.from({ length: 304 }, (_, i) => `step ${i}`);
    for (const [i, line] of lines.entries()) {
      if (i % 2 === 0) registry.recordActivity(run.id, line);
      else sink.activity(line);
      sink.transcript({ kind: "text", text: line });
    }
    expect(run.activity).toEqual(lines.slice(-300));
    expect(run.transcript.map((entry) => entry.text)).toEqual(lines.slice(-200));
  });

  it("retains a step's start on relabelling and totals repeated reports for that run alone", () => {
    using clock = vi.spyOn(Date, "now").mockReturnValue(100);
    const registry = createSubagentRegistry();
    const run = registry.enqueue(assignment);
    const waiting = registry.enqueue(assignment);
    registry.start(run.id);
    const signal = new AbortController().signal;
    const sink = registry.sink(run.id, { signal });
    expect(sink.signal).toBe(signal);
    sink.now("reading");
    clock.mockReturnValue(200);
    sink.now("reading engine", { keepSince: true });
    expect(run.now).toEqual({ label: "reading engine", since: 100 });
    sink.now(undefined);
    sink.now("writing", { keepSince: true });
    expect(run.now).toEqual({ label: "writing", since: 200 });
    const spent = { input: 1, output: 2, cacheRead: 3, cacheWrite: 4, cost: 0.25 };
    sink.usage(spent);
    sink.usage(spent);
    sink.agent?.({ label: "reader", turns: 1, model: "resolved" });
    sink.agent?.({ label: "reader", turns: 2, compactions: 1 });
    expect(run.usage).toEqual({ input: 2, output: 4, cacheRead: 6, cacheWrite: 8, cost: 0.5 });
    expect(run.agents).toMatchObject([{ turns: 3, compactions: 1 }]);
    expect(run.model).toBe("resolved");
    registry.finish(run.id, "succeeded");
    expect(run.now).toBeUndefined();
    expect(registry.busy()).toBe(true);
    registry.finish(waiting.id, "stopped", "cancelled");
    expect(waiting).toMatchObject({ startedAt: 100, finishedAt: 200, error: "cancelled", agents: [], usage: { cost: 0 } });
    expect(registry.busy()).toBe(false);
  });

  it("tracks a sub-agent from queued to running to succeeded, recording its trace, model, time and cost", async () => {
    const events: Array<{ status: string; final: boolean }> = [];
    const registry = createSubagentRegistry({
      onChange: (subagent, final) => events.push({ status: subagent.status, final }),
    });
    const tool = subagentTool({ cwd: root, model: () => "anthropic/claude-sonnet-4-6:high", registry });

    await tool.execute("call-1", { name: "slice-1", task: "Write slice 1.", folders: ["src"], writes: "drafts/slice-1" }, undefined, undefined, {} as never);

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
