import { defineTool, type ToolDefinition } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { ask, BEGIN, createExecutor } from "../agent/index.ts";
import { renderPrompt } from "../project/index.ts";
import { debugMode } from "../project/index.ts";
import { confinedTools } from "../agent/index.ts";
import { debugDir } from "../ledger/index.ts";

/**
 * Why a job failed twice, and what has to be done about it - worked out by an agent that can read
 * everything the job depended on: the project's specs, code, tests and testing scripts, the job's
 * log and its agents' logs, and turri itself - its source, its skills and its rules. Read only.
 *
 * A job is retried once; failing again, it and every job queued behind it fail, and this is what the
 * person is told: not the last stage it reached, but the cause, and whose it is to fix.
 */

export interface Diagnosis {
  whatHappened: string;
  cause: string;
  /** Where the fix belongs: the spec, the environment, the code, a testing script of the project's, or turri itself. */
  whose: "spec" | "environment" | "code" | "testing-script" | "harness";
  todo: string[];
}

/** How many tool calls the diagnosis may make before it is told to decide. */
export const DIAGNOSIS_CALLS = 40;

export function describeDiagnosis(diagnosis: Diagnosis): string {
  const whose = { spec: "the spec", environment: "the environment", code: "the code", "testing-script": "the project's testing scripts", harness: "turri itself" }[diagnosis.whose];
  return [
    `What happened: ${diagnosis.whatHappened.trim()}`,
    `Why: ${diagnosis.cause.trim()}`,
    `To fix - in ${whose}:`,
    ...diagnosis.todo.map((step, index) => `  ${index + 1}. ${step.trim()}`),
  ].join("\n");
}

export async function diagnoseFailure(options: {
  /** The job, as it is listed: its kind and what it was asked to do. */
  job: { id: string; kind: string; summary: string };
  /** What each attempt ended with - its report or its error. */
  failures: string[];
  /** The project: its specs, config, testing scripts and plain_modules. */
  projectDir: string;
  /** turri's own folder: its source, skills, rules and docs. */
  harnessDir: string;
  /** The job's own log, when it has one. */
  jobLog?: string;
  model?: string;
}): Promise<Diagnosis | undefined> {
  let diagnosis: Diagnosis | undefined;
  const submit = defineTool({
    name: "submit_diagnosis",
    label: "Submit the diagnosis",
    description: "Hand over what happened, why, whose it is to fix and exactly what to do. Call this once.",
    executionMode: "sequential",
    parameters: Type.Object({
      what_happened: Type.String({ description: "What the job did and where it failed, both times - in a few sentences" }),
      cause: Type.String({ description: "The root cause, as the logs, the code, the tests or turri's source show it - quote what shows it" }),
      whose: Type.Union([Type.Literal("spec"), Type.Literal("environment"), Type.Literal("code"), Type.Literal("testing-script"), Type.Literal("harness")], {
        description:
          "Where the fix belongs: the spec, the environment (a service, a credential, a toolchain), the code, the project's testing scripts " +
          "(a run_*.sh or prepare_environment*.sh that is itself wrong - a flag its tool does not take, a command under another name here - " +
          "or where config.turri.yaml says they are), or turri itself",
      }),
      todo: Type.Array(Type.String(), { description: "Exactly what to do, step by step - the file and the change, the command, the setting" }),
    }),
    async execute(_id, params) {
      const given = params as { what_happened: string; cause: string; whose: Diagnosis["whose"]; todo: string[] };
      diagnosis = { whatHappened: given.what_happened, cause: given.cause, whose: given.whose, todo: given.todo };
      return { content: [{ type: "text" as const, text: "Recorded." }], details: {}, terminate: true };
    },
  }) as ToolDefinition;
  const fence = confinedTools({ workdir: options.projectDir, read: [options.projectDir, options.harnessDir], write: [], noBash: true });
  const session = await createExecutor({
    cwd: options.projectDir,
    customTools: [submit, ...fence.tools],
    tools: [...fence.names, "submit_diagnosis"],
    model: options.model,
    label: `${options.job.summary} diagnosis`, role: "diagnosis",
    system: fence.note,
    task: diagnosisPrompt(options),
    budget: { calls: DIAGNOSIS_CALLS, finish: ["submit_diagnosis"] },
  });
  try {
    await ask(session, BEGIN);
    if (diagnosis === undefined) await ask(session, renderPrompt("regenerate/diagnose-no-diagnosis"));
  } catch (error) {
    // Without a diagnosis the person still gets both failures, as they were - and the ledger why there is none.
    if (diagnosis === undefined) throw error;
  } finally {
    session.dispose();
  }
  return diagnosis;
}

export function diagnosisPrompt(options: {
  job: { id: string; kind: string; summary: string };
  failures: string[];
  projectDir: string;
  harnessDir: string;
  jobLog?: string;
}): string {
  return renderPrompt("regenerate/diagnose", {
    kind: options.job.kind,
    summary: options.job.summary,
    id: options.job.id,
    projectDir: options.projectDir,
    debugLogs: debugDir(options.projectDir),
    hasJobLog: options.jobLog !== undefined,
    jobLog: options.jobLog ?? "",
    harnessDir: options.harnessDir,
    logsRemoved: !debugMode(options.projectDir),
    // Each attempt in its tag, after a blank line.
    attempts: ["", ...options.failures.flatMap((failure, index) => [`<attempt ${index + 1}>`, failure.trim().slice(-12_000), `</attempt ${index + 1}>`, ""])].join("\n"),
  });
}
