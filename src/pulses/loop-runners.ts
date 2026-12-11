import { describeSpecDiffConformance, renderSpecDiffConformance } from "../conformance/index.ts";
import type { JobCases, TouchedSpec } from "../plan/index.ts";
import type { PulseCases } from "./jobs.ts";
import { landWork } from "../project/index.ts";
import type { JobRunner } from "./loop-types.ts";
import { describeSpecChange } from "../regenerate/index.ts";
import { writeTestsRecord } from "../project/index.ts";
import { describeSpecDiff, renderSpecDiff } from "../regenerate/index.ts";

export const defaultConformanceRunner: JobRunner = async (job, onDelta) => {
  const result = await renderSpecDiffConformance({
    plainFile: job.plainFile,
    diff: job.planned.step.textDiff,
    change: describeSpecChange(job.planned.step.changes, job.moduleName),
    cwd: job.cwd,
    applied: "already applied",
    spec: job.spec,
    cases: job.planned.cases,
    recorded: job.planned.step.tree,
    ...(job.model !== undefined ? { model: job.model } : {}),
    onDelta,
  });
  if (result.passed) {
    writeTestsRecord(result.conformanceDir, job.planned.step.tree);
    landWork(job.buildDir, `conformance tests: ${job.planned.title}`);
  }
  return {
    landed: result.passed,
    report: describeSpecDiffConformance(result),
    ...(result.specGaps !== undefined ? { specGaps: result.specGaps } : {}),
    ...(result.stoppedAt !== null ? { stoppedAt: result.stoppedAt } : {}),
  };
};

/** The functional specs a pulse covers, by case, each with the module whose spec it is: a host's to light and mark. */
export function pulseCases(cases: JobCases, moduleName: string): PulseCases {
  const of = (specs: TouchedSpec[]) => specs.map((spec) => ({ module: spec.module ?? moduleName, funcId: spec.funcId }));
  return { add: of(cases.add), patch: of(cases.patch), again: of(cases.again), delete: of(cases.delete) };
}

export function skipsReview(cases: JobCases): boolean {
  return cases.fresh && cases.add.length <= 1 && cases.patch.length === 0 && cases.again.length === 0 && cases.delete.length === 0;
}

export const defaultRunner: JobRunner = async (job, onDelta) => {
  const result = await renderSpecDiff({
    plainFile: job.plainFile,
    diff: job.planned.step.textDiff,
    cwd: job.cwd,
    applied: "already applied",
    spec: job.spec,
    cases: job.planned.cases,
    ...(skipsReview(job.planned.cases) ? { unitReview: false } : {}),
    ...(job.model !== undefined ? { model: job.model } : {}),
    ...(job.steering !== undefined ? { steering: job.steering } : {}),
    onDelta,
  });
  return {
    landed: result.passed,
    report: describeSpecDiff(result),
    story: codeStory(result),
    ...(result.specGaps !== undefined ? { specGaps: result.specGaps } : {}),
    ...(result.stoppedAt !== null ? { stoppedAt: result.stoppedAt } : {}),
  };
};

export function codeStory(result: { attempts?: number; runs?: unknown[]; diagnosed?: string[]; restructured?: boolean }): string | undefined {
  if (result.restructured === true) return "only restructured, nothing regenerated";
  const attempts = result.attempts ?? 0;
  const runs = result.runs?.length ?? 0;
  const rounds = `${attempts} round${attempts === 1 ? "" : "s"} of the unit tests, ${runs} test run${runs === 1 ? "" : "s"}`;
  const found = (result.diagnosed ?? []).map((cause) => `the debugger: ${cause}`);
  return [rounds, ...found].join("; ");
}
