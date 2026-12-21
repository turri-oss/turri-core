import { reportActivity } from "../context/index.ts";
import { healing } from "../ledger/index.ts";
import { existsSync, readFileSync } from "node:fs";
import { defineTool, type ToolDefinition } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { confinedTools, runStructuredAgent, createWebTools, WEB_TOOLS } from "../agent/index.ts";
import { projectAgentsBlock, projectAgentsFiles } from "../project/index.ts";
import { formatPrompt } from "../prompts/index.ts";
import { recordNote, runTiming, type ScriptRun } from "../workbench/index.ts";

/**
 * A fresh look at a failure the agent at work keeps hitting - the coding agent's unit tests, or the conformance agent's
 * whole suite.
 *
 * An agent's session fills with its own attempts, and an agent stuck on a failure tends to keep circling the
 * same few changes - moving files about, reordering a fixture - when the cause is one it has not thought of: an
 * in-memory database every connection opens anew, a test runner that does not put the project on the path. When the
 * tests fail the same way round after round, or the agent goes round in circles in its own runs, the harness starts
 * this agent: a session of its own - on the `debugger` role's model, else a stronger one than the agent's, the
 * judge model or the harness model - that reads the code, the tests, the build files and the
 * failing run - and the web - and says what the cause is and what change fixes it. It changes nothing; the agent is
 * given what it found, and goes on - unless what it found is no change the agent may make: the testing script itself is
 * wrong, this machine lacks what it runs, or - for the conformance suite - what the run is given, a credential or a
 * service only the person can provide. Then the work stops, and the person is told.
 */

/** How many tool calls the debugger has before it must hand over what it found. */
const DEBUGGER_CALLS = 40;

export interface DebugInput {
  /** The codebase: what it reads. */
  buildDir: string;
  /**
   * The conformance tests: given, the failure is the whole conformance suite's - the conformance agent's, who changes the
   * code and the tests alike - and it reads them too.
   */
  testsDir?: string;
  /** The failing run, as the harness saw it. */
  failure: string;
  /** How many times in a row it has failed this way. */
  times: number;
  /** What the change is meant to do: the memento as the coding agent has it. */
  task: string;
  /** The testing script that decides pass or fail, with its path: how the tests are run, and where. */
  script?: string;
  /** How the failing run ended against its time limit: how long it took, and whether the limit stopped it. */
  run?: Pick<ScriptRun, "exitCode" | "timedOut" | "timeoutMs" | "elapsedMs">;
  label: string;
  model?: string;
  onDelta?: (delta: string) => void;
}

interface Diagnosis {
  rootCause: string;
  fix: string;
  /**
   * The run the time limit stopped hangs on nothing: it was making progress up to the limit and needs more time than a
   * test run may take - which no agent can give it. Taken only of a run the limit stopped.
   */
  tooSlow?: boolean;
  /**
   * Not the code's: the testing script itself is wrong, this machine lacks what it runs, or - for the conformance suite
   * alone - what the run is given (`environment`: a credential, an account, a service only the person can provide). It
   * fails whatever the code and the tests are, and the agent may change none of them. The pulse stops on it.
   */
  atFault?: "script" | "machine" | "environment";
}

/** The debugger's account, as the coding agent is given it. */
export function diagnosisText(diagnosis: Diagnosis): string {
  return [`<root cause>\n${diagnosis.rootCause.trim()}\n</root cause>`, `<fix>\n${diagnosis.fix.trim()}\n</fix>`].join("\n\n");
}

function debugPrompt(input: DebugInput): string {
  const script = input.script !== undefined && existsSync(input.script) ? readFileSync(input.script, "utf8") : undefined;
  const timedOut = input.run?.timedOut === true;
  const conformance = input.testsDir !== undefined;
  return formatPrompt("regenerate/debugger", {
    timedOut,
    conformance,
    buildDir: input.buildDir,
    testsDir: input.testsDir ?? "",
    times: String(input.times),
    task: input.task.trim(),
    hasScript: script !== undefined,
    scriptPath: input.script ?? "",
    script: script?.trimEnd() ?? "",
    hasRun: input.run !== undefined,
    timing: input.run !== undefined ? runTiming(input.run) : "",
    failure: input.failure.trimEnd().slice(-8000),
  });
}

/** Have a fresh agent find why the tests keep failing the same way: its root cause and fix, or undefined when it found none. */
export async function debugFailure(input: DebugInput): Promise<Diagnosis | undefined> {
  let found: Diagnosis | undefined;
  const submit = defineTool({
    name: "submit_diagnosis",
    label: "Submit the diagnosis",
    description: "Hand over the root cause of the failure and the change that fixes it. The coding agent gets only this.",
    executionMode: "sequential",
    parameters: Type.Object({
      root_cause: Type.String({
        description: "The one thing that makes the failure happen, and the evidence for it: the lines of the run, the code, the docs",
      }),
      fix: Type.String({ description: "The change that fixes it: which files, and exactly what to change in them" }),
      too_slow: Type.Optional(
        Type.Boolean({
          description:
            "Only for a run the time limit stopped: true when nothing hangs - it was making progress up to the limit and needs more time than a test run may take",
        }),
      ),
      at_fault: Type.Optional(
        Type.Union([Type.Literal("script"), Type.Literal("machine"), ...(input.testsDir !== undefined ? [Type.Literal("environment")] : [])], {
          description:
            "Only when no code and no tests could pass the script: script - the testing script itself is wrong; machine - this machine lacks what it runs" +
            (input.testsDir !== undefined ? "; environment - what the run is given, a credential or a service only the person can provide" : "") +
            ". Left out, the code or its tests are what is wrong",
        }),
      ),
    }),
    async execute(_id, params) {
      const given = params as { root_cause: string; fix: string; too_slow?: boolean; at_fault?: "script" | "machine" | "environment" };
      // Too slow is a verdict on a run the limit stopped, and on no other.
      found = {
        rootCause: given.root_cause,
        fix: given.fix,
        ...(given.too_slow === true && input.run?.timedOut === true ? { tooSlow: true } : {}),
        // What the run is given is the conformance suite's alone: a unit test run is given nothing a person provides.
        ...(given.at_fault === "script" || given.at_fault === "machine" || (given.at_fault === "environment" && input.testsDir !== undefined)
          ? { atFault: given.at_fault }
          : {}),
      };
      return { content: [{ type: "text" as const, text: "Recorded." }], details: {}, terminate: true };
    },
  }) as ToolDefinition;
  // It reads the code - and the conformance tests, for their suite - and the web, and changes nothing: the file tools, no shell.
  const fence = confinedTools({
    workdir: input.buildDir,
    read: [input.buildDir, ...(input.testsDir !== undefined ? [input.testsDir] : [])],
    write: [],
    noBash: true,
  });
  await runStructuredAgent(
    {
      cwd: input.buildDir,
      customTools: [submit, ...createWebTools(), ...fence.tools],
      tools: [...fence.names, ...WEB_TOOLS, "submit_diagnosis"],
      ...(input.model !== undefined ? { model: input.model } : {}),
      label: `${input.label} debugger`,
      role: "debugger",
      system: [fence.note, projectAgentsBlock(projectAgentsFiles(input.buildDir), { code: true })].filter((part) => part !== "").join("\n\n"),
      task: debugPrompt(input),
      budget: { calls: DEBUGGER_CALLS, finish: ["submit_diagnosis"] },
    },
    { received: () => found !== undefined, reminder: () => formatPrompt("regenerate/debugger-no-diagnosis"), onDelta: input.onDelta },
  );
  return found;
}

export type { Diagnosis as DebugDiagnosis };

/** The caller decides whether a finding blocks the pulse; only actionable findings become lessons. */
export function investigateFailure(input: DebugInput) {
  return healing(
    "debugger",
    () => debugFailure(input),
    (finding) => finding?.rootCause,
  );
}

export function recordDiagnosis(dir: string, label: string, times: number, found: Diagnosis): string {
  const cause = found.rootCause.split("\n")[0]!.slice(0, 240);
  reportActivity(`  the debugger: ${cause.slice(0, 160)}`);
  recordNote(dir, "pitfalls", `the debugger, after ${times} failing runs: ${cause} - the fix: ${found.fix.split("\n")[0]!.slice(0, 200)}`, label);
  return cause;
}
