import { describe, expect, it } from "vitest";
import {
  JobStoppedError,
  addAgentReport,
  clearOfStop,
  currentJob,
  currentPlace,
  currentStopSignal,
  describeAgents,
  describeToolCall,
  describeToolResult,
  describeTurnIncident,
  describeUsage,
  onModelEvent,
  reportActivity,
  reportAgent,
  reportLogNote,
  reportModelEvent,
  reportNote,
  reportNow,
  reportSpec,
  reportSpecConflict,
  reportStage,
  reportTranscript,
  reportUsage,
  unitOf,
  withActivity,
  withPlace,
  withStopSignal,
  type ActivitySink,
  type AgentTally,
  type BuildingSpec,
  type ModelEvent,
  type SpecConflict,
  type TranscriptEntry,
  type UsageReport,
} from "../../src/context/index.ts";
import { withinModules } from "../../src/context/activity.ts";

function makeSink(overrides: Partial<ActivitySink> = {}): {
  sink: ActivitySink;
  events: Array<{ method: string; args: unknown[] }>;
} {
  const events: Array<{ method: string; args: unknown[] }> = [];
  const sink: ActivitySink = {
    stage(label) {
      events.push({ method: "stage", args: [label] });
    },
    activity(line) {
      events.push({ method: "activity", args: [line] });
    },
    note(line) {
      events.push({ method: "note", args: [line] });
    },
    now(label, options) {
      events.push({ method: "now", args: [label, options] });
    },
    usage(usage) {
      events.push({ method: "usage", args: [usage] });
    },
    agent(tally) {
      events.push({ method: "agent", args: [tally] });
    },
    transcript(entry) {
      events.push({ method: "transcript", args: [entry] });
    },
    spec(spec) {
      events.push({ method: "spec", args: [spec] });
    },
    specConflict(conflict) {
      events.push({ method: "specConflict", args: [conflict] });
    },
    ...overrides,
  };
  return { sink, events };
}

describe("route-job-activity", () => {
  it("combines sink and place locations across async boundaries and routes notes in order", async () => {
    expect(currentJob()).toBeUndefined();
    expect(currentPlace()).toEqual({});

    const { sink, events } = makeSink({
      job: { id: "J", kind: "pulse", summary: "app" },
      project: "Q",
    });

    const result = await withPlace({ project: "P", module: "M" }, async () => {
      expect(currentPlace()).toEqual({ project: "P", module: "M" });
      return withActivity(sink, async () => {
        await Promise.resolve();
        expect(currentJob()).toEqual({ id: "J", kind: "pulse", summary: "app" });
        expect(currentPlace()).toEqual({ job: "J", project: "Q", module: "M" });
        reportNote("ready");
        reportLogNote("done");
        return 42;
      });
    });

    expect(result).toBe(42);
    expect(events).toEqual([
      { method: "activity", args: ["ready"] },
      { method: "note", args: ["ready"] },
      { method: "note", args: ["done"] },
    ]);
    expect(currentJob()).toBeUndefined();
    expect(currentPlace()).toEqual({});
  });

  it("forwards all reports synchronously, passes undefined spec and now options, and isolates nested sinks", async () => {
    // Outside a sink all reports are no-ops.
    const usage: UsageReport = { input: 10, output: 5, cacheRead: 0, cacheWrite: 0, cost: 0.01 };
    const transcript: TranscriptEntry = { kind: "stage", text: "build" };
    const building: BuildingSpec = {
      spec: { module: "app", funcId: "go" },
      label: "app:go",
      text: "Do it.",
    };
    const conflict: SpecConflict = {
      moduleName: "app",
      plainFile: "app.plain",
      specs: [{ module: "app", funcId: "go", plainFile: "app.plain", text: "Do it." }],
      reasons: ["clash"],
    };
    reportStage("ignored");
    reportActivity("ignored");
    reportNote("ignored");
    reportLogNote("ignored");
    reportNow("ignored");
    reportUsage(usage);
    reportAgent({ label: "coder", turns: 1 });
    reportTranscript(transcript);
    reportSpec(building);
    reportSpecConflict(conflict);

    const outer = makeSink({ job: { id: "outer", kind: "pulse", summary: "s" }, project: "P1", module: "M1" });
    const innerEvents: Array<{ method: string; args: unknown[] }> = [];
    const minimalInner: ActivitySink = {
      stage: (l) => innerEvents.push({ method: "stage", args: [l] }),
      activity: (l) => innerEvents.push({ method: "activity", args: [l] }),
      now: (l, o) => innerEvents.push({ method: "now", args: [l, o] }),
      usage: (u) => innerEvents.push({ method: "usage", args: [u] }),
      transcript: (e) => innerEvents.push({ method: "transcript", args: [e] }),
    };

    await withActivity(outer.sink, async () => {
      reportStage("s1");
      reportActivity("a1");
      reportNow("thinking", { keepSince: true });
      reportNow(undefined);
      reportUsage(usage);
      reportAgent({ label: "coder", turns: 1 });
      reportTranscript(transcript);
      reportSpec(building);
      reportSpec(undefined);
      reportSpecConflict(conflict);

      await withActivity(minimalInner, async () => {
        expect(currentJob()).toBeUndefined();
        expect(currentPlace()).toEqual({});
        reportNote("inner-note");
        reportLogNote("inner-log-only");
        reportAgent({ label: "coder", turns: 2 });
        reportSpec(building);
        reportSpecConflict(conflict);
      });
    });

    expect(outer.events).toEqual([
      { method: "stage", args: ["s1"] },
      { method: "activity", args: ["a1"] },
      { method: "now", args: ["thinking", { keepSince: true }] },
      { method: "now", args: [undefined, undefined] },
      { method: "usage", args: [usage] },
      { method: "agent", args: [{ label: "coder", turns: 1 }] },
      { method: "transcript", args: [transcript] },
      { method: "spec", args: [building] },
      { method: "spec", args: [undefined] },
      { method: "specConflict", args: [conflict] },
    ]);
    // Inner sink without optional callbacks does not fall back to outer sink.
    expect(innerEvents).toEqual([{ method: "activity", args: ["inner-note"] }]);
  });

  it("propagates synchronous exceptions thrown by a sink", async () => {
    const { sink } = makeSink({
      stage() {
        throw new Error("boom");
      },
    });
    await withActivity(sink, async () => {
      expect(() => reportStage("x")).toThrow("boom");
    });
  });
});

describe("scope-stop-signals", () => {
  it("isolates work signal via clearOfStop while respecting sink signals", async () => {
    const err = new JobStoppedError();
    expect(err).toBeInstanceOf(Error);
    expect(err.name).toBe("JobStoppedError");
    expect(err.message).toBe("Stopped on request.");

    const acA = new AbortController();
    const acB = new AbortController();
    const target = {
      tag: "orig",
      get label() {
        return `${this.tag}:getter`;
      },
      read(prefix: string) {
        return { self: this === target, prefix, signal: currentStopSignal() };
      },
    };
    const wrapped = clearOfStop(target);
    expect(wrapped.tag).toBe("orig");
    expect(wrapped.label).toBe("orig:getter");
    expect(wrapped.read).not.toBe(wrapped.read);

    expect(currentStopSignal()).toBeUndefined();

    await withStopSignal(acA.signal, async () => {
      expect(target.read("plain")).toEqual({ self: true, prefix: "plain", signal: acA.signal });
      expect(wrapped.read("clear")).toEqual({ self: true, prefix: "clear", signal: undefined });

      const noSigSink = makeSink().sink;
      await withActivity(noSigSink, async () => {
        expect(target.read("no-sig").signal).toBeUndefined();
        expect(wrapped.read("no-sig").signal).toBeUndefined();
      });

      const sigBSink = makeSink({ signal: acB.signal }).sink;
      await withActivity(sigBSink, async () => {
        expect(target.read("sig-b").signal).toBe(acB.signal);
        expect(wrapped.read("sig-b").signal).toBe(acB.signal);
      });

      expect(currentStopSignal()).toBe(acA.signal);
    });

    expect(currentStopSignal()).toBeUndefined();
  });
});

describe("summarize-agents", () => {
  it("accumulates spending and formats summaries and usage scales", () => {
    const tallies: AgentTally[] = [];
    addAgentReport(tallies, {
      label: "writer",
      model: "m",
      turns: 1,
      usage: { input: 700, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0.1 },
    });
    const firstUsageRef = tallies[0]?.usage;
    addAgentReport(tallies, { label: "reader", turns: 1 });
    addAgentReport(tallies, {
      label: "writer",
      turns: 1,
      compactions: 1,
      usage: { input: 0, output: 0, cacheRead: 300, cacheWrite: 0, cost: 0.2 },
    });

    expect(tallies[0]?.usage).not.toBe(firstUsageRef);
    expect(describeAgents(tallies)).toEqual(["writer · 2 turns · 1 compaction · 1.0k tok · $0.30 · m", "reader · 1 turn"]);

    expect(describeUsage(undefined)).toBe("");
    expect(describeUsage({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 5 })).toBe("");
    expect(describeUsage({ input: 500, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0 })).toBe("500 tok");
    expect(describeUsage({ input: 1_500_000, output: 0, cacheRead: 0, cacheWrite: 0, cost: 1.5 })).toBe("1.5M tok · $1.50");
  });
});

describe("report-model-events", () => {
  it("delivers once per listener with fresh job copies, isolates errors, and formats incidents", async () => {
    const received: ModelEvent[] = [];
    const listener = (ev: ModelEvent) => {
      received.push(ev);
    };
    const throwing = () => {
      throw new Error("listener failed");
    };
    const uThrow = onModelEvent(throwing);
    const u1 = onModelEvent(listener);
    const u2 = onModelEvent(listener);

    try {
      const { sink } = makeSink({ job: { id: "J", kind: "pulse", summary: "app" } });
      const originalEvent: Omit<ModelEvent, "job"> = {
        kind: "provider_stall",
        waitMs: 60500,
        role: "writer",
        label: "W",
        model: "m",
      };
      await withActivity(sink, async () => {
        reportModelEvent(originalEvent);
      });

      u1();
      reportModelEvent({ kind: "turn", role: "writer" });

      expect(received).toHaveLength(1);
      expect(received[0]).toEqual({ ...originalEvent, job: "J" });
      expect(received[0]).not.toBe(originalEvent);
      expect(describeTurnIncident(received[0]!)).toBe("The model provider has sent nothing back to writer (m) for 1m 1s - still waiting.");
    } finally {
      uThrow();
      u1();
      u2();
    }

    // Outside a job, original record is passed directly.
    const direct: ModelEvent[] = [];
    const unsub = onModelEvent((ev) => direct.push(ev));
    try {
      const ev: Omit<ModelEvent, "job"> = { kind: "call", ms: 12 };
      reportModelEvent(ev);
      expect(direct[0]).toBe(ev);
    } finally {
      unsub();
    }

    // Incident message edge cases.
    const longErr = "x".repeat(200);
    expect(
      describeTurnIncident({
        kind: "provider_retry",
        error: longErr,
        waitMs: 2500,
        attempt: 2,
        of: 5,
        label: "coder",
      }),
    ).toBe(`The model provider failed: ${"x".repeat(160)} - trying coder's request again in 3s (2 of 5).`);
    expect(describeTurnIncident({ kind: "provider_retry", model: "p/m" })).toBe(
      "The model provider failed (p/m):  - trying an agent's request again in 0s (undefined of undefined).",
    );
    expect(describeTurnIncident({ kind: "provider_stall", waitMs: 59000 })).toBe(
      "The model provider has sent nothing back to an agent for 59s - still waiting.",
    );
    expect(describeTurnIncident({ kind: "provider_stall", waitMs: 120000 })).toBe(
      "The model provider has sent nothing back to an agent for 2m - still waiting.",
    );
    expect(describeTurnIncident({ kind: "call" })).toBeUndefined();
    expect(describeTurnIncident({ kind: "turn" })).toBeUndefined();
    expect(describeTurnIncident({ kind: "compaction" })).toBeUndefined();
    expect(describeTurnIncident({ kind: "stopped", reason: "timeout" })).toBeUndefined();
  });
});

describe("describe-work", () => {
  it("labels units, shortens module paths, formats all tools and results", () => {
    expect(unitOf("app")).toBe("module app");
    expect(unitOf("app", "save")).toBe("functional spec app:save");

    expect(withinModules("/p/plain_modules/app/code/a")).toBe("app/code/a");
    expect(withinModules("~/work/plain_modules/app/code/a")).toBe("app/code/a");
    expect(withinModules("plain_modules/app/code/a")).toBe("app/code/a");
    expect(withinModules("my_plain_modules/app/code/a")).toBe("my_plain_modules/app/code/a");

    expect(describeToolCall("write", { path: "/p/plain_modules/app/code/a" })).toBe("✎ write app/code/a");
    expect(describeToolCall("edit", { path: "" })).toBe("✎ edit");
    expect(describeToolCall("read", { path: "/p/plain_modules/app/code/a" })).toBe("○ read app/code/a");
    expect(describeToolCall("ls", { path: "/p/plain_modules/app" })).toBe("⌕ ls app");
    expect(describeToolCall("find", { pattern: 123, path: "src" })).toBe("⌕ find src");
    expect(describeToolCall("grep", { pattern: "a   b\n\tc" })).toBe("⌕ grep a b c");
    expect(describeToolCall("web_search", { query: "  hello   world  " })).toBe("⇢ web_search hello world");
    expect(describeToolCall("web_fetch", { url: "https://example.com/" + "a".repeat(60) })).toBe(
      `⇢ web_fetch ${("https://example.com/" + "a".repeat(60)).slice(0, 59)}…`,
    );
    expect(describeToolCall("bash", { command: "echo   hi" })).toBe("$ echo hi");
    expect(describeToolCall("bash", undefined)).toBe("$ ");
    expect(describeToolCall("run_unit_tests", undefined)).toBe("▶ unit tests: the project's script");
    expect(describeToolCall("run_conformance_tests", undefined)).toBe("▶ conformance tests: the project's script");
    expect(describeToolCall("read_output", undefined)).toBe("○ read_output");
    expect(describeToolCall("my_diff", undefined)).toBe("± my_diff");
    expect(describeToolCall("update_notes", undefined)).toBe("✐ update_notes");
    expect(describeToolCall("report_memento_gap", { question: "Which?" })).toBe("? memento gap: Which?");
    expect(describeToolCall("copy_resource", { to: "/p/plain_modules/app/r" })).toBe("⎘ copy_resource app/r");
    expect(describeToolCall("can_it_fail", undefined)).toBe("? can_it_fail");
    expect(
      describeToolCall("report_spec_conflict", {
        functional_specs: ["/p/plain_modules/a:1", 2],
      }),
    ).toBe("? memento conflict: /p/plain_modules/a:1 & 2");
    expect(describeToolCall("report_spec_conflict", { functional_specs: "not-array" })).toBe("? memento conflict:");
    expect(describeToolCall("submit_work", undefined)).toBe("✓ submit_work");
    expect(describeToolCall("custom_tool", undefined)).toBe("• custom_tool");
    expect(describeToolCall("toString", undefined)).toBe("• toString");

    expect(describeToolResult("run_unit_tests", { details: { exitCode: 0 } }, true)).toBe("  ✓ passing");
    expect(describeToolResult("run_unit_tests", { details: { exitCode: 2 } }, false)).toBe("  ✗ failing (exit 2)");
    expect(describeToolResult("run_conformance_tests", { details: { exitCode: "2" } }, true)).toBeUndefined();
    expect(describeToolResult("run_conformance_tests", null, true)).toBeUndefined();
    expect(describeToolResult("bash", {}, true)).toBe("  ✗ bash failed");
    expect(describeToolResult("bash", {}, false)).toBeUndefined();
  });
});
