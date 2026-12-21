import { truncateOutput } from "../agent/index.ts";
import { abandonWork, type WorkStart } from "../codebase/index.ts";
import { reportActivity } from "../context/index.ts";
import { debugFailure, diagnosisText } from "../healing/index.ts";
import { healing } from "../ledger/index.ts";
import { renderPrompt } from "../prompts/index.ts";
import { timeLimitError, runEnvironmentError, scriptFaultError } from "../sandbox/index.ts";
import { recordNote, STUCK_ROUNDS, type ScriptRun, type createLoopWatch } from "../workbench/index.ts";

/** How many fixes in a row that change no file - in the code or the tests - is nothing changing. */
export const IDLE_FIXES = 2;

/** What a failing run failed with, in one line as it said it: its first line that says what went wrong. */
export function failureLine(run: ScriptRun): string {
  if (run.timedOut === true) return "the time limit - the run did not finish";
  const lines = run.output
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "");
  // The error itself - `AssertionError: …`, `ConnectException: …` - says more than a summary line: up to two, each once.
  const errors = [...new Set(lines.filter((line) => /\w(Error|Exception)\b[^\n]*:/.test(line)))];
  const telling = errors.length > 0 ? errors : lines.filter((line) => /error|exception|fail|refused|cannot|unable|not found|denied/i.test(line));
  const picked = telling.length > 0 ? telling.slice(0, 2) : [lines.at(-1) ?? `exit ${run.exitCode}`];
  return picked.map((line) => `"${line.length > 160 ? `${line.slice(0, 159)}…` : line}"`).join(" and ");
}

interface DebugContext {
  moduleName: string;
  buildDir: string;
  conformanceDir: string;
  script: string;
  start: WorkStart | undefined;
  label: string;
  task: string;
  debuggerModel: string | undefined;
  onDelta: ((delta: string) => void) | undefined;
  stage: (label: string) => void;
}

type Decision = { kind: "repair" } | { kind: "stop"; times: number } | { kind: "debug"; times: number; seen: number; circling: boolean; timedOut: boolean };

/** A run has one debugger visit. Count each signature independently on either side of that visit. */
export function failureTracker() {
  /**
   * How many times each failure has come back in this run - in a row or not: a run that swings
   * between two failures, each fix undoing the other, is as stuck as one that repeats one.
   */
  const seenFailures = new Map<string, number>();
  /** The debugger has looked at this run's failure: the next time one keeps coming back, the run stops. */
  let debugged = false;
  /** How many fixes in a row changed no file, in the code or the tests: an agent that will not, or cannot, act on the failure. */
  let idleFixes = 0;

  function failed(signature: string, timedOut: boolean, loop: Pick<ReturnType<typeof createLoopWatch>, "stuck" | "failing" | "reset">): Decision {
    const seen = (seenFailures.get(signature) ?? 0) + 1;
    seenFailures.set(signature, seen);
    const circling = loop.stuck;
    if (debugged && seen >= STUCK_ROUNDS) return { kind: "stop", times: seen };
    if (!debugged && (circling || timedOut || seen >= STUCK_ROUNDS)) {
      debugged = true;
      const times = circling ? Math.max(seen, loop.failing) : seen;
      seenFailures.clear();
      loop.reset();

      return { kind: "debug", times, seen, circling, timedOut };
    }
    if (circling) loop.reset();
    return { kind: "repair" };
  }
  // A conflict has its own retry budget. It neither adds to nor breaks an idle streak.
  function repaired(result: "changed" | "idle" | "conflict") {
    if (result === "changed") idleFixes = 0;
    if (result === "idle") idleFixes += 1;
    return idleFixes >= IDLE_FIXES;
  }
  return {
    failed,
    repaired,
    passed() {
      idleFixes = 0;
    },
  };
}

/** A debugger can identify a problem outside the agent's reach. Only the owner of the work rolls it back. */
function checkDiagnosis(context: DebugContext, recheck: ScriptRun, found: NonNullable<Awaited<ReturnType<typeof debugFailure>>>) {
  const { stage, start, moduleName, script } = context;
  // Nothing hangs: the suite needs more time than a test run may take, and no agent can give it that.
  if (found.tooSlow === true) {
    stage(`the conformance testing script needs more than the ${Math.round(recheck.timeoutMs / 1000)}s a test run may take - stopping`);
    if (start !== undefined) abandonWork(start, moduleName, "the conformance testing script needs more time than a test run may take");
    throw timeLimitError(recheck, { moduleName, script: script, kind: "conformance", reason: found.rootCause });
  }
  // Not the code's nor the tests': no round would pass the script, and the agent may change neither it, this
  // machine, nor what the run is given. The pulse stops - rolled back, no retry - and the person is told.
  if (found.atFault !== undefined) {
    const what =
      found.atFault === "script"
        ? "the conformance testing script itself is wrong"
        : found.atFault === "machine"
          ? "this machine lacks what the conformance testing script runs"
          : "the conformance tests' run lacks what only the person can provide";
    stage(`the debugger finds ${what} - no change to the code or the tests would pass it - stopping`);
    if (start !== undefined) abandonWork(start, moduleName, what);
    throw found.atFault === "environment"
      ? runEnvironmentError({ moduleName, script: script, reason: found.rootCause, fix: found.fix })
      : scriptFaultError(found.atFault, { moduleName, script: script, kind: "conformance", reason: found.rootCause, fix: found.fix });
  }
}

export async function debugSuite(
  context: DebugContext,
  recheck: ScriptRun,
  decision: Extract<Decision, { kind: "debug" }>,
  failure: string,
  diagnosed: string[],
) {
  const { buildDir, conformanceDir, stage, task, script, label, debuggerModel, onDelta } = context;
  const { circling, timedOut, times, seen } = decision;
  stage(
    circling
      ? `the conformance agent is going round in circles - ${times} failing runs - a debugger looks at it with fresh eyes`
      : timedOut && seen < STUCK_ROUNDS
        ? `the conformance testing script did not finish in ${Math.round(recheck.timeoutMs / 1000)}s - a debugger works out whether something hangs`
        : `the same failure ${seen} times - a debugger looks at it with fresh eyes`,
  );
  const found = await healing(
    "debugger",
    () =>
      debugFailure({
        buildDir,
        testsDir: conformanceDir,
        failure: recheck.output,
        times,
        task,
        script,
        run: recheck,
        label,
        ...(debuggerModel !== undefined ? { model: debuggerModel } : {}),
        onDelta,
      }),
    (finding) => finding?.rootCause,
  );

  if (found === undefined) return failure;
  checkDiagnosis(context, recheck, found);
  const cause = found.rootCause.split("\n")[0]!.slice(0, 240);
  reportActivity(`  the debugger: ${cause.slice(0, 160)}`);
  diagnosed.push(cause);
  // A lesson that cost a debugger to learn is kept for every agent after - not left to the agent to write down.
  recordNote(
    conformanceDir,
    "pitfalls",
    `the debugger, after ${times} failing runs: ${cause} - the fix: ${found.fix.split("\n")[0]!.slice(0, 200)}`,
    `${label} conformance`,
  );
  return renderPrompt("regenerate/conformance-debugged", {
    failure,
    circling,
    timedOut,
    times: String(times),
    diagnosis: diagnosisText(found),
  });
}

export function stuckSuite(context: DebugContext, recheck: ScriptRun, rounds: number, reason: { kind: "stop"; times: number } | { kind: "idle" }) {
  const { stage, conformanceDir, label } = context;
  const failure = truncateOutput(recheck.output, undefined).slice(-4000);
  const error = failureLine(recheck);
  if (reason.kind === "stop") {
    const seen = reason.times;
    stage(`the same failure ${seen} times again, after the debugger looked at it - stopping`);
    recordNote(
      conformanceDir,
      "pitfalls",
      `stuck after ${rounds} attempts: failed with ${error} ${seen} times, before and after the debugger looked at it`,
      `${label} conformance`,
    );

    return { failure, rounds, error, times: seen };
  }
  stage(`${IDLE_FIXES} fixes in a row changed nothing - stopping`);
  recordNote(
    conformanceDir,
    "pitfalls",
    `stuck after ${rounds} attempts: failed with ${error}, and ${IDLE_FIXES} fixes in a row changed nothing`,
    `${label} conformance`,
  );

  return { failure, rounds, error, times: IDLE_FIXES, changedNothing: true };
}
