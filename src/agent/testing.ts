import { readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { renderPrompt } from "../project/index.ts";
import { hasFiles, listFiles, NOT_CODE } from "../project/index.ts";
import { keepFullOutput, keepOutput, keepTestOutput, keptShellOutput, outputsDir, readOutputTool, shownOutput, shownTestOutput, truncateOutput } from "./outputs.ts";
import { missingToolchain, runUnitScript, scriptFailure, type ScriptRun } from "./test-scripts.ts";

export { hasFiles, keepFullOutput, keepOutput, keepTestOutput, keptShellOutput, listFiles, NOT_CODE, outputsDir, readOutputTool, shownOutput, shownTestOutput, truncateOutput };

/** Shared test-running and test-preservation machinery for both render tools. */

export interface TestRun {
  command: string;
  exitCode: number;
}

/** A tool that runs the tests and lets the harness see the result, rather than taking the agent's word. */
export const TEST_FILE_PATTERN = /(^|[._/-])(test|spec)|test[._-]|Test\.|\.test\.|_test\./i;
const TEST_CASE_PATTERN = /\bdef\s+test\w*|\bit\s*\(|\btest\s*\(|@Test\b|\bfunc\s+Test\w*/g;

/**
 * Which files look like tests, and roughly how many cases each holds.
 *
 * The count is a heuristic over common test idioms across languages. It is not a parser -
 * it exists to notice that tests went missing between one turn and the next, which is a
 * question worth asking even when the estimate is a case or two off.
 */
export function inventoryTests(root: string): Map<string, number> {
  const inventory = new Map<string, number>();
  for (const file of listFiles(root)) {
    if (!TEST_FILE_PATTERN.test(basename(file))) continue;
    let content: string;
    try {
      content = readFileSync(join(root, file), "utf8");
    } catch {
      continue;
    }
    inventory.set(file, (content.match(TEST_CASE_PATTERN) ?? []).length);
  }
  return inventory;
}

export interface TestRemoval {
  file: string;
  before: number;
  after: number;
  deleted: boolean;
}

/** Test files that disappeared, or lost cases, between two inventories. */
export function findTestRemovals(
  before: Map<string, number>,
  after: Map<string, number>,
): TestRemoval[] {
  const removals: TestRemoval[] = [];
  for (const [file, count] of before) {
    const now = after.get(file);
    if (now === undefined) removals.push({ file, before: count, after: 0, deleted: true });
    else if (now < count) removals.push({ file, before: count, after: now, deleted: false });
  }
  return removals;
}

export function describeRemovals(removals: TestRemoval[]): string {
  return removals
    .map((removal) =>
      removal.deleted
        ? `- ${removal.file} was deleted (it held ~${removal.before} tests)`
        : `- ${removal.file} went from ~${removal.before} to ~${removal.after} tests`,
    )
    .join("\n");
}

/**
 * A deleted test is a silent way to make a suite pass. The rule is narrow on purpose:
 * a test may go only when it asserts nothing meaningful, never because it is failing.
 */
export function removalChallengePrompt(removals: TestRemoval[], subject: string): string {
  return renderPrompt("regenerate/testing-removed-tests", { removals: describeRemovals(removals), subject });
}


/**
 * How many times a coding agent that ended its turn having written nothing is asked for a draft: once. Thinking a
 * problem through and ending the turn with nothing written leaves nothing to test or review; a best guess does. A
 * change that only rewords or describes may need no code, and the agent says so.
 */
export const DRAFT_ASKS = 1;

/** For a coding agent that has written nothing yet: write a best-guess draft now, or say why no code is needed. */
export function draftPrompt(): string {
  return renderPrompt("regenerate/testing-draft");
}

/** How many times a coding agent regenerating functional specs again, having written nothing, is sent back to build them anew. */
export const AGAIN_ASKS = 2;

/** For a coding agent regenerating functional specs again that has written nothing: no change is no answer. */
export function againPrompt(again: Array<{ funcId: string; module?: string }>): string {
  const named = again.map((spec) => (spec.module !== undefined ? `\`${spec.module}:${spec.funcId}\`` : `\`${spec.funcId}\``)).join(", ");
  return renderPrompt("regenerate/testing-again", { named, one: again.length === 1 });
}

export type UnitVerdict =
  | { ok: true; command: string }
  | { ok: false; command?: string; prompt: string; missing?: MissingToolchain; run?: ScriptRun };

/** A toolchain the testing script needs and does not find on this machine: no change to the code can pass it. */
export interface MissingToolchain {
  command?: string;
}

/**
 * The harness's own run of the unit tests, which is what "the tests pass" rests on.
 *
 * The agent runs whatever commands it likes while it works. Whether the code is done is the
 * project's unit testing script, run by the harness on the code as it now is - the same script,
 * the same way, every time (see test-scripts.ts).
 */
export async function verifyUnitSuite(buildDir: string, runs: TestRun[], script: string): Promise<UnitVerdict> {
  const run = await runUnitScript(buildDir, script);
  runs.push({ command: run.command, exitCode: run.exitCode });
  if (run.exitCode === 0) return { ok: true, command: run.command };
  const missing = missingToolchain(run);
  return {
    ok: false,
    command: run.command,
    prompt: scriptFailure(run, "unit testing"),
    run,
    ...(missing !== undefined ? { missing } : {}),
  };
}
