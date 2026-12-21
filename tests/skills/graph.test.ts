import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Command, MemorySaver } from "@langchain/langgraph";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { LiveReviewer } from "../../src/skills/live-review.ts";
import type { OnFail, Skill } from "../../src/skills/skill.ts";

vi.mock("../../src/agent/pi.ts", () => ({ ask: vi.fn() }));
vi.mock("../../src/skills/judge.ts", () => ({ runGate: vi.fn() }));
const { compileSkill } = await import("../../src/skills/graph.ts");
const { ask } = await import("../../src/agent/pi.ts");
const { runGate } = await import("../../src/skills/judge.ts");

let dir: string;
const thread = { configurable: { thread_id: "graph" } };
beforeEach(() => {
  vi.resetAllMocks();
  dir = mkdtempSync(join(tmpdir(), "turri-graph-"));
  writeFileSync(join(dir, "rubric.md"), "Check scope.\n");
  vi.mocked(ask).mockResolvedValue("  reply  ");
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function graph(onFail: OnFail, startAt?: string) {
  const review = { rubric: "rubric.md", judges: 1, quorum: "all" as const, judgeTools: [], onFail, maxRetries: 2 };
  const skill: Skill = {
    name: "demo",
    description: "",
    dir,
    allowedTools: [],
    questioning: [],
    commandOnly: false,
    background: false,
    steps: [
      { name: "intent", instructions: "Find intent." },
      { name: "plan", instructions: "Make a plan.", gate: { after: "plan", review } },
      { name: "summary", instructions: "Summarise." },
    ],
  };
  const events: string[] = [];
  const liveReviewers = new Map<string, LiveReviewer>();
  const app = compileSkill({
    skill,
    cwd: dir,
    runDir: dir,
    executor: {} as never,
    model: "default",
    startAt,
    liveReviewers,
    context: "Prior answer",
    onStepStart: (name, state) => events.push(`start ${name} ${state.attempts[name] ?? 0}`),
    beforeStep: async (name) => {
      events.push(`before ${name}`);
    },
    stepNote: (name) => `Note for ${name}`,
    report: {
      step: (name, n) => events.push(`${name} ${n}`),
      artifact: (path, body) => events.push(`${path}: ${body}`),
      liveReview: (_, passes, findings) => events.push(`live ${passes} ${findings}`),
      gate: (_, n) => events.push(`gate ${n}`),
      judge: (...args) => events.push(args.join(" ")),
      outcome: (_, decision) => events.push(decision),
    },
  }).compile({ checkpointer: new MemorySaver() });
  return { app, events, liveReviewers };
}

it("charges live findings and a silent judge to the resumed step's remaining retries before asking the person", async () => {
  const { app, events, liveReviewers } = graph("retry", "plan");
  const finding = { scope: "app", criterion: "scope", evidence: "missing", fix: "add scope" };
  const settle = vi
    .fn<LiveReviewer["settle"]>()
    .mockResolvedValueOnce({ clean: false, findings: [finding] })
    .mockResolvedValue({ clean: true, findings: [] });
  liveReviewers.set("plan", {
    settle,
    passes: () => settle.mock.calls.length,
    notice() {},
    take: () => [],
    takeQuestions: () => [],
    reply: () => false,
    history: () => [],
  });
  writeFileSync(join(dir, "plan.md"), "  draft\n");
  vi.mocked(runGate).mockResolvedValue({ passed: false, results: [{ index: 1, model: "judge", verdict: undefined }], critique: "No verdict." });
  const paused = await app.invoke({ attempts: { plan: 1 }, artifacts: { intent: "saved" } }, thread);
  expect(events).toEqual([
    "start plan 1",
    "plan 2",
    "before plan",
    "plan.md: draft",
    "live 1 1",
    "retry",
    "start plan 2",
    "plan 3",
    "before plan",
    "plan.md: draft",
    "live 2 0",
    "gate 1",
    "1 judge no verdict 0",
    "escalate",
  ]);
  expect(runGate).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ defaultModel: "default", rubric: "Check scope.", artifactPath: "plan.md", artifact: "draft" }),
  );
  expect(paused.__interrupt__[0].value).toEqual({
    step: "plan",
    artifact: "draft",
    critique: "No verdict.",
    question: "Review gate on 'plan' could not be satisfied. Accept the artifact anyway?",
  });
  const result = await app.invoke(new Command({ resume: { approved: false } }), thread);
  expect(result).toMatchObject({ decision: "abort", critique: "No verdict.", artifacts: { intent: "saved", plan: "draft" } });
  const prompts = vi.mocked(ask).mock.calls.map(([, text]) => text);
  expect(prompts).toEqual([expect.stringContaining("interrupted during step 'plan'"), expect.stringContaining("[app] scope: missing -> add scope")]);
  expect(prompts[0]).toContain("Note for plan");
  expect(prompts[1]).not.toContain("Note for plan");
});

it("rejects a reply without a file, then judges the replacement and starts the next step fresh", async () => {
  const { app, events } = graph("retry", "unknown");
  vi.mocked(ask).mockImplementation(async (_, prompt) => {
    if (prompt.includes("rejected by review")) writeFileSync(join(dir, "plan.md"), "fixed");
    return "reply";
  });
  vi.mocked(runGate).mockResolvedValue({ passed: true, results: [], critique: "" });
  const result = await app.invoke({}, thread);
  expect(result).toMatchObject({
    decision: "advance",
    critique: "",
    attempts: { intent: 1, plan: 2, summary: 1 },
    artifacts: { intent: "reply", plan: "fixed", summary: "reply" },
  });
  expect(events.filter((e) => e.startsWith("gate"))).toEqual(["gate 0", "gate 1"]);
  const prompts = vi.mocked(ask).mock.calls.map(([, text]) => text);
  expect(prompts.filter((p) => p.includes("Prior answer"))).toEqual([prompts[0]]);
  expect(prompts[2]).toContain('never called write_artifact with path "plan.md"');
  expect(prompts[3]).toContain("Summarise.");
});

it("ends immediately on an abort gate even with retries available", async () => {
  const { app, events } = graph("abort", "plan");
  const result = await app.invoke({}, thread);
  expect(result).toMatchObject({ decision: "abort", artifacts: { plan: "" }, attempts: { plan: 1 } });
  expect(events).toEqual(["start plan 0", "plan 1", "before plan", "gate 0", "abort"]);
  expect(runGate).not.toHaveBeenCalled();
});
