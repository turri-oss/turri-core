import type { TestRun, TestRemoval, MissingToolchain, MementoGap } from "../workbench/index.ts";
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
  /** What the memento changed while it regenerated that its agent was told - a line each. */
  steered?: string[];
  /** The memento was only restructured: the new layout was recorded without regenerating code. */
  restructured?: boolean;
  /** A dry run: the task the coding agent would be given. */
  task?: string;
  /** Memento gaps its agents reported: what the memento should say and does not, for the person to decide. */
  mementoGaps?: MementoGap[];
  /** What the debugger found, each time it was asked - its root cause. */
  diagnosed?: string[];
}

/** Memento gaps a pulse's agents met, as its report says them: for the conversation to put to the person. */
export function mementoGapsText(gaps: MementoGap[] | undefined): string[] {
  if (gaps === undefined || gaps.length === 0) return [];
  return [
    "",
    "Memento gaps its agents met - the memento does not say, so they decided, each as an assumption in the codebase's notes. Put " +
      "each to the user, and write the ones they decide into the memento - the pulse that builds it is told the assumption " +
      "it replaces:",
    ...gaps.map((gap) => `- ${gap.question} Meanwhile: ${gap.assumption}`),
  ];
}

/** What regeneration did, for the agent and the person. */
export function describePlainDiff(result: regeneratePlainDiffResult): string {
  const { added, changed, removed } = result.files;
  if (result.restructured === true) {
    return `The memento was only restructured: ${result.moduleName}'s code (${result.buildDir}) is already built from the same memento, so nothing was regenerated - the memento is recorded as it is now laid out.`;
  }
  return [
    result.passed
      ? `Regenerated ${result.moduleName}'s codebase for the memento change (${result.buildDir}).`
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
      ? [`Steered while it ran - the memento changed inside what it was regenerating, and its agent was told: ${result.steered.join("; ")}.`]
      : []),
    ...mementoGapsText(result.mementoGaps),
    "",
    result.response,
  ]
    .filter((line) => line !== "")
    .join("\n");
}
