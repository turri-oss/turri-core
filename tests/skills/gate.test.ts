import { describe, expect, it, vi } from "vitest";

/**
 * A gate's judges: a judge whose turn fails - its model refused, the provider down - gave no verdict, which counts as a
 * fail of the gate, never as the end of the run. Stopping the run still stops it.
 */

const turns: Array<() => Promise<void>> = [];

vi.mock("../../src/agent/pi.ts", () => ({
  BEGIN: "BEGIN",
  createJudge: async (options: { verdictTool: { execute: (id: string, params: unknown) => Promise<unknown> } }) => ({
    session: { dispose() {}, verdictTool: options.verdictTool },
    modelNote: "executor model",
  }),
  ask: async (session: { verdictTool: { execute: (id: string, params: unknown) => Promise<unknown> } }) => {
    const turn = turns.shift();
    if (turn !== undefined) return turn();
    await session.verdictTool.execute("1", { verdict: "pass", violations: [] });
  },
}));

const { runGate } = await import("../../src/skills/judge.ts");
const { JobStoppedError } = await import("../../src/context/activity.ts");

const gate = (judges: number) =>
  runGate({
    cwd: process.cwd(),
    review: { judges, quorum: "all" } as never,
    rubric: "Every functional spec has a func-id.",
    artifactPath: "app.plain",
    artifact: "# add-task\n\nAdd a task.\n",
    executor: {} as never,
  });

describe("a gate whose judge fails", () => {
  it("fails the gate - the judge gave no verdict, and the critique says why - rather than ending the run", async () => {
    turns.push(async () => {
      throw new Error("The provided model identifier is invalid.");
    });
    const outcome = await gate(2);
    expect(outcome.passed).toBe(false);
    expect(outcome.results.map((result) => [result.verdict?.verdict, result.error])).toEqual([
      [undefined, "The provided model identifier is invalid."],
      ["pass", undefined],
    ]);
    expect(outcome.critique).toBe(
      "- judge 1 returned no verdict - it failed: The provided model identifier is invalid.; treat as a failure and re-check the rubric yourself",
    );
  });

  it("is stopped with the run when the run is stopped", async () => {
    turns.push(async () => {
      throw new JobStoppedError();
    });
    await expect(gate(1)).rejects.toBeInstanceOf(JobStoppedError);
  });
});
