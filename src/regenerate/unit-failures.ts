import { reportActivity } from "../context/index.ts";
import { debugFailure, diagnosisText } from "../healing/index.ts";
import { healing, record, signatureHash } from "../ledger/index.ts";
import { renderPrompt } from "../prompts/index.ts";
import { type EnvironmentError, toolchainError, timeLimitError, scriptFaultError } from "../sandbox/index.ts";
import { type createLoopWatch, failureSignature, STUCK_ROUNDS, recordNote } from "../workbench/index.ts";
import type { WorkVerdict } from "./unit-gate.ts";
import { ATTEMPTS } from "./stop-report.ts";

type FailedUnitRun = Extract<WorkVerdict, { ok: false }>;
export interface UnitBlock {
  error: EnvironmentError;
  why: string;
}
interface DebugContext {
  buildDir: string;
  moduleName: string;
  stage: (text: string) => void;
  loop: ReturnType<typeof createLoopWatch>;
  changeForReview: () => string | undefined;
  debuggerModel: string | undefined;
  onDelta: ((delta: string) => void) | undefined;
}

/** Unlike conformance, only consecutive matching failures count. Each fresh streak can earn a debugger visit. */
export function unitFailures(context: DebugContext) {
  const { loop, stage } = context;
  let last: string | undefined;
  let seen = 0;
  const diagnosed: string[] = [];
  async function repair(verdict: FailedUnitRun, round: number): Promise<{ prompt: string } | { blocked: UnitBlock }> {
    // An absent toolchain is not a code failure. Roll back before reporting it to the person.
    if (verdict.missing) {
      stage(`the unit testing script cannot run: ${verdict.missing.command ?? "a toolchain it needs"} is not installed on this machine - stopping`);
      return {
        blocked: {
          why: "the unit testing script could not run",
          error: toolchainError(verdict.missing, { moduleName: context.moduleName, script: verdict.script, kind: "unit" }),
        },
      };
    }
    const key = failureSignature(verdict.run);
    seen = last === key ? seen + 1 : 1;
    last = key;
    const circling = loop.stuck;
    const timedOut = verdict.run.timedOut === true;
    let prompt = verdict.prompt;
    if (circling || timedOut || seen >= STUCK_ROUNDS) {
      last = undefined;
      const times = circling ? Math.max(seen, loop.failing) : seen;
      loop.reset();
      const result = await debugUnit(context, verdict, { times, seen, circling, timedOut });
      if ("blocked" in result) return result;
      if (result.cause !== undefined) diagnosed.push(result.cause);
      prompt = result.prompt;
    }
    record({
      kind: "gate.round",
      gate: "unit tests",
      round,
      of: ATTEMPTS["unit tests"],
      signature: signatureHash(key),
    });
    stage(`${verdict.staticOnly ? "static checks" : "unit tests"} not passing - fixing (round ${round} of ${ATTEMPTS["unit tests"]})`);

    return { prompt };
  }
  return { repair, diagnosed };
}

function unitBlock(context: DebugContext, verdict: FailedUnitRun, found: NonNullable<Awaited<ReturnType<typeof debugFailure>>>): UnitBlock | undefined {
  const { stage, moduleName } = context;
  // Nothing hangs: the suite needs more time than a test run may take, and no agent can give it that.
  if (found.tooSlow === true) {
    stage(`the unit testing script needs more than the ${Math.round(verdict.run.timeoutMs / 1000)}s a test run may take - stopping`);
    return {
      error: timeLimitError(verdict.run, { moduleName, script: verdict.script, kind: "unit", reason: found.rootCause }),
      why: "the unit testing script needs more time than a test run may take",
    };
  }
  // Not the code's: no round would pass the script, the coding agent may change neither it nor this machine.
  // What a run is given is the conformance suite's alone: the debugger is never asked about it here.
  if (found.atFault === "script" || found.atFault === "machine") {
    stage(
      found.atFault === "script"
        ? "the debugger finds the unit testing script itself is wrong - no change to the code would pass it - stopping"
        : "the debugger finds this machine lacks what the unit testing script runs - stopping",
    );
    const error = scriptFaultError(found.atFault, { moduleName, script: verdict.script, kind: "unit", reason: found.rootCause, fix: found.fix });
    return {
      error,
      why: found.atFault === "script" ? "the unit testing script itself is wrong" : "this machine lacks what the unit testing script runs",
    };
  }
  return undefined;
}

async function debugUnit(
  context: DebugContext,
  verdict: FailedUnitRun,
  reason: { times: number; seen: number; circling: boolean; timedOut: boolean },
): Promise<{ blocked: UnitBlock } | { prompt: string; cause?: string }> {
  const { buildDir, moduleName, stage, changeForReview, debuggerModel, onDelta } = context;
  const { circling, timedOut, times, seen } = reason;
  stage(
    circling
      ? `the coding agent is going round in circles - ${times} failing runs - a debugger looks at it with fresh eyes`
      : timedOut && seen < STUCK_ROUNDS
        ? `the unit testing script did not finish in ${Math.round(verdict.run.timeoutMs / 1000)}s - a debugger works out whether something hangs`
        : `the same failure ${seen} times - a debugger looks at it with fresh eyes`,
  );
  const found = await healing(
    "debugger",
    () =>
      debugFailure({
        buildDir,
        failure: verdict.run.output,
        times,
        task: changeForReview() ?? "",
        script: verdict.script,
        run: verdict.run,
        label: `${moduleName} spec change`,
        ...(debuggerModel !== undefined ? { model: debuggerModel } : {}),
        onDelta,
      }),
    (finding) => finding?.rootCause,
  );

  if (!found) return { prompt: verdict.prompt };
  const blocked = unitBlock(context, verdict, found);
  if (blocked) return { blocked };
  const cause = found.rootCause.split("\n")[0]!.slice(0, 240);
  reportActivity(`  the debugger: ${cause.slice(0, 160)}`);

  // A lesson that cost a debugger to learn is kept for every agent after - not left to the coding agent to write down.
  recordNote(
    buildDir,
    "pitfalls",
    `the debugger, after ${times} failing runs: ${cause} - the fix: ${found.fix.split("\n")[0]!.slice(0, 200)}`,
    `${moduleName} spec change`,
  );
  const prompt = renderPrompt("regenerate/regenerate-debugged", {
    failure: verdict.prompt,
    circling,
    times: String(times),
    seen: String(seen),
    diagnosis: diagnosisText(found),
  });
  return { cause, prompt };
}
