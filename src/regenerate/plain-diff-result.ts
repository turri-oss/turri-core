import type { TestRun, TestRemoval, MissingToolchain, SpecGap } from "../workbench/index.ts";
import { describeStop } from "./stop-report.ts";

export interface regeneratePlainDiffResult {
  /** The codebase regenerated for this change. */
  moduleName: string;
  buildDir: string;
  diff: "applied" | "already applied";
  response: string;
  runs: TestRun[];
  /** How many times the harness ran the unit testing script on it: the attempts it judged. */
  attempts: number;
  testRemovals: TestRemoval[];
  files: { added: string[]; changed: string[]; removed: string[] };
  passed: boolean;
  stoppedAt: "unit tests" | null;
  /** Stopped because the unit testing script cannot run: what it needs is not installed where it runs. */
  missingToolchain?: MissingToolchain;
  /** Stopped with the unit tests passing and the unit testing script's static checks not. */
  staticChecks?: boolean;
  /** What the spec changed while it regenerated that its agent was told - a line each. */
  steered?: string[];
  /** The specs were only restructured: the new layout was recorded without regenerating code. */
  restructured?: boolean;
  /** A dry run: the task the coding agent would be given. */
  task?: string;
  /** Spec gaps its agents reported: what the spec should say and does not, for the person to decide. */
  specGaps?: SpecGap[];
  /** What the debugger found, each time it was asked - its root cause. */
  diagnosed?: string[];
}

/** Spec gaps a pulse's agents met, as its report says them: for the conversation to put to the person. */
export function specGapsText(gaps: SpecGap[] | undefined): string[] {
  if (gaps === undefined || gaps.length === 0) return [];
  return [
    "",
    "Spec gaps its agents met - the spec does not say, so they decided, each as an assumption in the codebase's notes. Put " +
      "each to the user, and write the ones they decide into the spec - the pulse that builds it is told the assumption " +
      "it replaces:",
    ...gaps.map((gap) => `- ${gap.question} Meanwhile: ${gap.assumption}`),
  ];
}

/** What regeneration did, for the agent and the person. */
export function describePlainDiff(result: regeneratePlainDiffResult): string {
  const { added, changed, removed } = result.files;
  if (result.restructured === true) {
    return `The specs were only restructured: ${result.moduleName}'s code (${result.buildDir}) is already built from the same spec, so nothing was regenerated - the spec is recorded as it is now laid out.`;
  }
  return [
    result.passed
      ? `Regenerated ${result.moduleName}'s codebase for the spec change (${result.buildDir}).`
      : describeStop({
          moduleName: result.moduleName,
          at: result.stoppedAt!,
          runs: result.runs,
          attempts: result.attempts,
          ...(result.missingToolchain !== undefined ? { missingToolchain: result.missingToolchain } : {}),
          ...(result.staticChecks === true ? { staticChecks: true } : {}),
        }),
    result.diff === "applied" ? "The diff was applied to the .plain files." : "The diff was already applied.",
    `Files: ${added.length} added, ${changed.length} changed, ${removed.length} removed.`,
    result.testRemovals.length > 0 ? `Unit tests removed and justified: ${result.testRemovals.map((r) => r.file).join(", ")}.` : "",
    ...(result.steered !== undefined
      ? [`Steered while it ran - the spec changed inside what it was regenerating, and its agent was told: ${result.steered.join("; ")}.`]
      : []),
    ...specGapsText(result.specGaps),
    "",
    result.response,
  ]
    .filter((line) => line !== "")
    .join("\n");
}
