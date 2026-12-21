import { withActivity, type ActivitySink } from "../context/index.ts";
import type { ScriptFault } from "../healing/index.ts";
import { firstLine, healing, record, type LedgerPlace } from "../ledger/index.ts";
import { MissingBaseFolderError } from "../project/index.ts";
import { describeEnvironmentError, EnvironmentError, missingCredentials, withPulse } from "../sandbox/index.ts";
import type { Job, JobOutcome, JobRegistryOptions, StartJobInput } from "./jobs.ts";

/** How many times a job that failed has its testing scripts looked at, and repaired where they are at fault. */
export const SCRIPT_REPAIRS = 2;

/**
 * Whether a pulse failed on the model provider itself - pi.ts's ProviderError, once its own retries are spent - rather
 * than on its work. Told by name, so the job registry loads no pi.
 */
function providerFailed(error: unknown): boolean {
  for (let cause = error; cause instanceof Error; cause = cause.cause) if (cause.name === "ProviderError") return true;
  return false;
}

interface Attempts {
  job: Job;
  input: StartJobInput;
  sink: ActivitySink;
  place: LedgerPlace;
  options: JobRegistryOptions;
  logFile?: string;
  tailChars: number;
}

/** Each attempt has its own process lifetime. The job keeps its lanes and slot across all of them. */
function runOnce({ job, input, sink, tailChars }: Attempts): Promise<JobOutcome> {
  // A credential agent-env names that is not there stops the pulse before any agent starts.
  const own = input.lanes?.[0];
  const missing = own !== undefined ? missingCredentials(own) : undefined;
  if (missing !== undefined) return Promise.reject(missing);
  return withPulse(
    () =>
      withActivity(sink, () =>
        input.run((delta) => {
          job.tail = (job.tail + delta).slice(-tailChars);
        }),
      ),
    { modules: input.lanes ?? [] },
  );
}

/** Repairs are counted across the whole job, even when a successful repair resets the retry budget. */
function scriptRepairs({ options, job, input, sink, place }: Attempts) {
  let repairs = 0;
  return async (fault: ScriptFault, stage = "the pulse failed - checking whether its testing scripts are at fault"): Promise<boolean> => {
    if (options.repair === undefined || repairs >= SCRIPT_REPAIRS) return false;
    repairs += 1;
    sink.stage(`${stage} (${repairs} of ${SCRIPT_REPAIRS})`);
    const repair = await withActivity(sink, () =>
      healing(
        "script repair",
        () => options.repair!(job, fault, input.lanes?.[0]),
        (found) => found?.wrong,
      ),
    );
    if (repair === undefined) {
      sink.stage("the testing scripts are not at fault, or were not repaired - going on");
      return false;
    }
    job.repairs = [...(job.repairs ?? []), repair];
    record({ kind: "script.repaired", files: repair.files, wrong: firstLine(repair.wrong, 300), change: firstLine(repair.change, 300) }, place);
    sink.stage(`repaired ${repair.files.join(", ")}: ${firstLine(repair.wrong, 200)} - running the pulse again`);
    // It runs again from the start: what showed the script wrong is the repair's, not the work's.
    job.diagnosis = undefined;
    job.failedForGood = undefined;
    return true;
  };
}

type Repair = ReturnType<typeof scriptRepairs>;

function environmentFault(error: EnvironmentError, environment: string, diagnosis: string | undefined): ScriptFault {
  const { script, scriptRun } = error;
  return {
    why: [
      environment,
      ...(scriptRun !== undefined
        ? [
            "",
            `The harness's own run of the ${scriptRun.kind} testing script did not show it missing - it exited ${scriptRun.exitCode}, not for want of a toolchain:`,
            scriptRun.output,
          ]
        : []),
      ...(diagnosis !== undefined ? ["", diagnosis] : []),
    ].join("\n"),
    ...(script !== undefined ? { kind: script.kind, script: script.path } : scriptRun !== undefined ? { kind: scriptRun.kind, script: scriptRun.path } : {}),
  };
}

/** A missing dependency may be a broken testing script. Only a repair warrants another attempt. */
async function handleEnvironment({ job, place, input, options, sink, logFile }: Attempts, error: EnvironmentError, repaired: Repair) {
  job.failedForGood = true;
  record({ kind: "environment.error", missing: firstLine(error.missing, 300), source: error.source, sandbox: error.sandbox !== undefined }, place);
  if (error.source === "harness" && options.diagnose !== undefined) {
    sink.stage("the environment lacks something - working out what to do about it");
    job.diagnosis = await withActivity(sink, () =>
      healing("diagnosis", () => options.diagnose!(job, [error.message, describeEnvironmentError(error, input.rerun)], logFile)),
    );
  }
  const environment = describeEnvironmentError(error, input.rerun);

  const fault = environmentFault(error, environment, job.diagnosis);
  const stage =
    error.script !== undefined
      ? "the testing script is at fault - repairing it"
      : "the pulse stopped on its environment - checking whether its testing scripts are at fault";
  if (await repaired(fault, stage)) return;
  job.environment = environment;
  throw new Error([job.environment, ...(job.diagnosis !== undefined ? ["", job.diagnosis] : [])].join("\n"));
}

/** At the end of the retry budget a diagnosis may still lead to a repair. A provider outage bypasses both. */
async function diagnoseOrFail(
  { job, options, sink, logFile }: Attempts,
  failures: string[],
  outcome: JobOutcome | undefined,
  providerDown: boolean,
  repaired: Repair,
) {
  job.failedForGood = true;
  // What its last attempt said of itself - where its gate stopped it - stays with the job that failed.
  if (outcome?.details !== undefined) job.details = outcome.details;
  if (providerDown) {
    throw new Error(
      `The model provider failed ${failures.length} time${failures.length === 1 ? "" : "s"}, so the pulse and every pulse queued behind it have stopped - nothing about the work, the memento or the testing scripts. Run it again once the provider answers.\n\nThe last attempt ended with:\n${failures.at(-1)!.trim().slice(-4000)}`,
    );
  }
  if (options.diagnose !== undefined) {
    sink.stage("the pulse failed again - working out why, and what has to be done");
    job.diagnosis = await withActivity(sink, () => healing("diagnosis", () => options.diagnose!(job, failures, logFile)));
  }
  const last = failures.at(-1)!.trim().slice(-4000);
  if (await repaired({ why: job.diagnosis !== undefined ? [job.diagnosis, "", "The last attempt ended with:", last].join("\n") : last })) return;
  throw new Error(
    [
      `Failed ${failures.length} time${failures.length === 1 ? "" : "s"}, so it and every pulse queued behind it have stopped.`,
      ...(job.diagnosis !== undefined ? ["", job.diagnosis] : []),
      "",
      "The last attempt ended with:",
      last,
    ].join("\n"),
  );
}

type GuardedAttempts = Attempts & { retries: number };
type AttemptResult = { outcome: JobOutcome; error?: never } | { error: unknown; outcome?: never };

async function retryFailure(attempts: GuardedAttempts, failures: string[], result: AttemptResult, repaired: Repair): Promise<"retry" | "repaired"> {
  const { job, place, sink, retries } = attempts;
  const { error, outcome } = result;
  // What the person alone can put right, found before the pulse starts - a base folder that is not there: no
  // retry, repair or diagnosis would find it otherwise, so the pulse fails for good at once, saying what to do.
  if (error instanceof MissingBaseFolderError) {
    job.failedForGood = true;
    throw error;
  }

  if (error instanceof EnvironmentError) {
    await handleEnvironment(attempts, error, repaired);
    return "repaired";
  }
  failures.push(outcome !== undefined ? outcome.report : error instanceof Error ? error.message : String(error));
  // The model provider failed - down, unreachable - past what pi.ts waits out: the scripts are not at fault, and the
  // repair and the diagnosis would call the same provider. The pulse is tried again, as the provider may be back, and
  // then fails for good, saying it was the provider's.
  const providerDown = providerFailed(error);

  const attempt = failures.length - 1;
  if (attempt < retries) {
    if (!providerDown && (await repaired({ why: failures.at(-1)! }))) return "repaired";
    record({ kind: "job.retried", attempt: attempt + 1, of: retries, failure: firstLine(failures.at(-1)!, 300) }, place);
    sink.stage(`the pulse failed - trying it once more (${attempt + 1} of ${retries})`);
    return "retry";
  }
  await diagnoseOrFail(attempts, failures, outcome, providerDown, repaired);
  return "repaired";
}

/** No retry setting means a single unguarded run. Zero retries still diagnoses a failure and blocks successors. */
export function runJobAttempts(attempts: Attempts, retries: number | undefined): Promise<JobOutcome> {
  if (retries === undefined) return runOnce(attempts);
  return runGuarded({ ...attempts, retries });
}

async function runGuarded(attempts: GuardedAttempts): Promise<JobOutcome> {
  const repaired = scriptRepairs(attempts);
  let failures: string[] = [];
  for (;;) {
    let result: AttemptResult;
    try {
      result = { outcome: await runOnce(attempts) };
    } catch (error) {
      result = { error };
    }
    // Asked to stop is not a failure: no retry, and nothing behind it fails for it.
    if (attempts.sink.signal?.aborted) {
      if ("error" in result) throw result.error;
      return result.outcome;
    }

    if (result.outcome !== undefined) {
      const { details } = result.outcome;
      if (details?.passed !== false || details.skipped === true) return result.outcome;
    }
    if ((await retryFailure(attempts, failures, result, repaired)) === "repaired") failures = [];
  }
}
