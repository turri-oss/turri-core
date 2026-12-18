import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  captureProgressFile,
  finishedProgress,
  keepProgress,
  progressText,
  reportProgress,
  startedProgress,
  type CaptureProgress,
} from "../../src/capture/progress.ts";

let plainDir: string;
beforeEach(() => {
  plainDir = mkdtempSync(join(tmpdir(), "turri-capture-progress-"));
});
afterEach(() => rmSync(plainDir, { recursive: true, force: true }));

const PLAN = [
  { title: "Plan the modules", share: 1 },
  { title: "Write the modules", share: 6 },
  { title: "Check the scenarios", share: 2 },
  { title: "Testing scripts and report", share: 1 },
];

function reported(progress: CaptureProgress, ...reports: Parameters<typeof reportProgress>[1][]): CaptureProgress {
  return reports.reduce((now, report) => {
    const result = reportProgress(now, report);
    if ("problem" in result) throw new Error(result.problem);
    return result.progress;
  }, progress);
}

describe("a capture's progress", () => {
  it("starts with no plan, at nothing", () => {
    const progress = startedProgress("/code/app", plainDir, 1000);
    expect(progress).toEqual({ root: "/code/app", plainDir, phases: [], current: -1, fraction: 0, working: true, started: 1000 });
    expect(progressText(progress)).toBe("no plan yet");
  });

  it("moves the bar by the phases' shares and the current phase's items done", () => {
    let progress = reported(startedProgress("/code/app", plainDir), { phases: PLAN });
    expect(progress.fraction).toBe(0);
    expect(progressText(progress)).toBe("a plan of 4 phases, none started - 0% of the capture");
    progress = reported(progress, { phase: 1 }, { phase: 2, done: 3, total: 12, doing: "module 4, orders" });
    // Plan the modules behind it (1 of 10), and a quarter of Write the modules (6 of 10).
    expect(progress.fraction).toBeCloseTo(0.25);
    expect(progress).toMatchObject({ current: 1, done: 3, total: 12, doing: "module 4, orders" });
    expect(progressText(progress)).toBe("phase 2 of 4, Write the modules - 3 of 12 - 25% of the capture");
    // `done` alone goes on counting against the total given before.
    expect(reported(progress, { done: 12 }).fraction).toBeCloseTo(0.7);
  });

  it("forgets a phase's counts as the next one starts, and keeps the phase it is in when the plan changes around it", () => {
    let progress = reported(startedProgress("/code/app", plainDir), { phases: PLAN, phase: 2, done: 5, total: 10 });
    progress = reported(progress, { phase: 3 });
    expect(progress).not.toHaveProperty("done");
    expect(progress.fraction).toBeCloseTo(0.7);
    progress = reported(progress, { phases: [{ title: "Write the modules", share: 3 }, { title: "Check the scenarios" }] });
    expect(progress.current).toBe(1);
    expect(progress.fraction).toBeCloseTo(0.75);
    // A plan without the phase it was in starts before its first.
    expect(reported(progress, { phases: [{ title: "Something else" }] })).toMatchObject({ current: -1, fraction: 0 });
  });

  it("refuses what it cannot show - a phase outside the plan, a phase before any plan, items with no total - changing nothing", () => {
    const none = startedProgress("/code/app", plainDir);
    expect(reportProgress(none, { phase: 1 })).toEqual({ problem: expect.stringMatching(/No plan yet: give `phases` first/) });
    const planned = reported(none, { phases: PLAN });
    expect(reportProgress(planned, { phase: 5 })).toEqual({
      problem: expect.stringMatching(/`phase` 5 is not in the plan: it numbers the phases from 1 to 4/),
    });
    expect(reportProgress(planned, { phase: 1, done: 2 })).toEqual({ problem: expect.stringMatching(/`done` needs `total`/) });
    expect(reportProgress(planned, { phases: [{ title: " " }] })).toEqual({ problem: expect.stringMatching(/`phases` is empty/) });
    // More done than there are is all of them.
    expect(reported(planned, { phase: 1, done: 9, total: 4 })).toMatchObject({ done: 4, total: 4 });
  });

  it("is done with every phase behind it", () => {
    const progress = finishedProgress(reported(startedProgress("/code/app", plainDir), { phases: PLAN, phase: 4, done: 1, total: 2, doing: "the report" }));
    expect(progress).toMatchObject({ current: 4, fraction: 1, working: false });
    expect(progress).not.toHaveProperty("doing");
    expect(progressText(progress)).toBe("every phase done - 100% of the capture");
  });

  it("is kept in the capture's working files, so a capture that goes on shows where it was - and one that does not read is none", () => {
    keepProgress(reported(startedProgress("/code/app", plainDir), { phases: PLAN, phase: 2, done: 3, total: 12, doing: "module 4" }));
    const again = startedProgress("/code/app", plainDir, 5000);
    expect(again).toMatchObject({ phases: PLAN, current: 1, done: 3, total: 12, started: 5000, working: true });
    expect(again).not.toHaveProperty("doing");
    expect(again.fraction).toBeCloseTo(0.25);
    writeFileSync(captureProgressFile(plainDir), "{ not json");
    expect(startedProgress("/code/app", plainDir)).toMatchObject({ phases: [], current: -1 });
  });

  it("starts with no plan after a run that finished its own - a capture gone on with again gives its plan for what is left", () => {
    keepProgress(finishedProgress(reported(startedProgress("/code/app", plainDir), { phases: PLAN, phase: 2 })));
    expect(startedProgress("/code/app", plainDir, 5000)).toMatchObject({ phases: [], current: -1, fraction: 0, started: 5000 });
  });
});
