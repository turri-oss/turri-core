import { staticChecksOnly } from "../project/index.ts";
import { verifyUnitSuite, type MissingToolchain, type ScriptRun, type TestRun } from "../workbench/index.ts";

/**
 * The coding agent's unit tests: the project's unit testing script, run by the harness. The script is the whole of it -
 * its static checks, when it runs any, included - and its exit code says which failed: `STATIC_CHECKS_FAILED` is the
 * tests passing and only the checks not.
 */

export type WorkVerdict =
  | { ok: true }
  | {
      ok: false;
      /** What the agent is sent back with. */
      prompt: string;
      /** The run that failed, for the fingerprint and the debugger. */
      run: ScriptRun;
      /** The script that run was of. */
      script: string;
      /** Only the script's static checks failed: the tests passed. */
      staticOnly: boolean;
      /** A toolchain the script needs and this machine lacks. */
      missing?: MissingToolchain;
    };

export interface UnitGate {
  /** The unit testing script on the code, recorded in `runs`: passing, or what to send the agent back with. */
  verify(runs: TestRun[]): Promise<WorkVerdict>;
}

export function createUnitGate(buildDir: string, unit: string): UnitGate {
  return {
    async verify(runs) {
      const verdict = await verifyUnitSuite(buildDir, runs, unit);
      if (verdict.ok) return { ok: true };
      // Timeouts go to the coding debugger even when the partial output names a missing command.
      const { run, prompt } = verdict;
      const missing = run.timedOut ? undefined : verdict.missing;
      return {
        ok: false,
        prompt,
        run,
        script: unit,
        staticOnly: missing === undefined && staticChecksOnly(run),
        ...(missing !== undefined ? { missing } : {}),
      };
    },
  };
}
