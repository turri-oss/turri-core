import { basename } from "node:path";
import type { SpecConflict } from "../context/index.ts";
import type { MissingToolchain, TestRun } from "../workbench/index.ts";

export interface ConformanceStopFacts {
  runs: TestRun[];
  rounds?: number;
  specConflict?: { functionalities: Array<{ module: string; funcId: string }>; reason: string };
  stuck?: { failure: string; rounds: number; error: string; times: number; changedNothing?: boolean };
  review?: Array<{ file: string; test?: string; kind: "missing" | "bad"; what: string }>;
  unlabelled?: string[];
}

/**
 * What to tell the person when a build gives up.
 *
 * A build stops at one of two gates - its unit tests, or its conformance tests, the whole suite
 * with the tests of what was built before it - after the harness has tried as many times as it
 * will. "Stopped at conformance" says where, not why, and not what to do; this says all three, in
 * the words of someone who has not read the harness.
 */

export type StopPoint = "unit tests" | "conformance";

/** How many times each gate is tried before a build stops there. */
export const ATTEMPTS: Record<StopPoint, number> = {
  "unit tests": 20,
  conformance: 20,
};

export interface StopFacts {
  moduleName: string;
  /** The functionality it stopped at; none for a memento change. */
  funcId?: string;
  at: StopPoint;
  /** The unit test runs, the last of which is the failing one. */
  runs?: TestRun[];
  conformance?: ConformanceStopFacts;
  /** How many times the harness judged it before it stopped - the unit tests' attempts. */
  attempts?: number;
  /** The unit testing script could not run: what it needs is not installed where it runs. */
  missingToolchain?: MissingToolchain;
  /** The unit tests passed in the end, and the unit testing script's static checks - which count as the tests do - did not. */
  staticChecks?: boolean;
}

/**
 * Where it stopped, why, and what to do about it - for the person, in a few lines, and in terms
 * of the memento. The memento is all the person works on: the code is generated from it, so every fix
 * offered here is a change to a `.plain` file, never to code, tests or the machine.
 */
export function describeStop(facts: StopFacts): string {
  const what = facts.funcId !== undefined ? `functional spec ${facts.moduleName}:${facts.funcId}` : `the memento change in ${facts.moduleName}`;

  // Not the memento's: the script cannot run at all, so no code would pass it.
  if (facts.at === "unit tests" && facts.missingToolchain !== undefined) {
    return toolchainStop(what, facts.missingToolchain);
  }

  const { why, todo } = facts.at === "unit tests" ? unitAdvice(facts.attempts ?? ATTEMPTS[facts.at], facts.staticChecks) : conformanceAdvice(facts.conformance);

  return [
    `Stopped at ${what}: ${why}`,
    "Nothing after it was built - the functionalities after it, and the modules built on this one, wait on it.",
    "",
    "What to change in the memento:",
    ...todo.map((line) => `- ${line}`),
    "",
    "Then build again: it picks up here, and what is built stays built.",
  ].join("\n");
}

function toolchainStop(what: string, { command }: MissingToolchain): string {
  const needs = command !== undefined ? `\`${command}\`` : "a toolchain it needs";
  return [
    `Stopped at ${what}: the unit testing script cannot run - ${needs} is not installed on this machine, where the testing scripts run.`,
    "This needs you: no change to the memento or the code makes it run, and nothing was built.",
    "",
    "What to do:",
    `- Install ${command ?? "it"} on this machine, so the testing script finds it on its PATH.`,
    "",
    "Then build again: it picks up here, and what is built stays built.",
  ].join("\n");
}

interface StopAdvice {
  why: string;
  todo: string[];
}

function unitAdvice(tries: number, staticChecks?: boolean): StopAdvice {
  const after = `after ${tries} attempt${tries === 1 ? "" : "s"}`;
  if (staticChecks === true) {
    return {
      why: `${after} its unit tests passed, but the static checks the unit testing script runs with them - its formatter, linter and type checker, which count as the tests do - still did not.`,
      todo: [
        "If a check keeps failing on something the memento or the stack asks for - a library with no type information, a rule that " +
          "does not fit the stack - say in the implementation reqs how the code is to be checked, or change the checks in the unit testing script.",
        "If the functional spec leaves the shape of its data open, say exactly what it is: a type checker holds the code to one shape.",
      ],
    };
  }
  return {
    why: `${after} it still could not be built to pass its own unit tests.`,
    todo: [
      "The functional spec is most likely too big for one functionality, or leaves a choice open that keeps coming " +
        "out wrong. Split it into smaller functional specs (`break-down-func-spec`), " +
        "or say exactly what it should do.",
      "If it needs something the stack does not name - a library, a tool, a service - add it to the implementation reqs.",
      "If its unit tests have to be run in a particular way, say how in the implementation reqs.",
    ],
  };
}

function conformanceAdvice(facts?: ConformanceStopFacts): StopAdvice {
  const tries = facts?.rounds ?? ATTEMPTS.conformance;
  const roundsTried = `${tries} round${tries === 1 ? "" : "s"}`;
  let why: string;
  let todo: string[];
  if (facts?.specConflict !== undefined) {
    const { functionalities, reason } = facts.specConflict;
    const [one, two] = functionalities.map((ref) => `${ref.module}:${ref.funcId}`);
    why = `its memento contradicts itself: functionalities ${one} and ${two} cannot both hold. ${reason.trim()}`;
    todo = [
      `Compare functional specs ${one} and ${two} (\`analyze-2-func-specs\`, \`resolve-spec-conflict\`) and change whichever is wrong - ` +
        "or both, so they say the same thing about where they meet.",
      "If one is meant to change what the other does, say so in the one that changes it, and update its scenarios to match.",
    ];
  } else if (facts?.review !== undefined && facts.stuck === undefined) {
    const problems = facts.review;
    why =
      `its conformance tests pass, but never passed review in ${roundsTried}: they do not yet test what the memento says, ` +
      `black box. What the review last found:\n${problems
        .slice(0, 8)
        .map(
          (problem) =>
            `    - ${problem.kind === "missing" ? "missing" : "bad"} · ${problem.file}${problem.test ? ` · ${problem.test}` : ""}: ${problem.what.trim().replace(/\s+/g, " ")}`,
        )
        .join("\n")}`;
    todo = [
      "If a scenario asks for something the tests cannot do - a service they cannot reach, data they cannot set up - say in the test " +
        "reqs how they do it, or change the scenario to what can be checked.",
      "If the test reqs leave open how the software is reached or what may be mocked, say so exactly.",
    ];
  } else if (facts?.unlabelled !== undefined) {
    why =
      "its conformance tests were never written and labelled as the scenarios they carry out - each conformance and acceptance scenario - " +
      `though they were sent back for it again and again. Still missing:\n${facts.unlabelled.map((line) => `    - ${line}`).join("\n")}`;
    todo = ["If the test reqs leave open where the tests go or how they are built, say so exactly - the folder, the files, the build."];
  } else if (facts?.stuck !== undefined) {
    const { error, times, rounds, changedNothing } = facts.stuck;
    why =
      changedNothing === true
        ? `its conformance tests kept failing with ${error}, and the last ${times} fixes - in ${rounds} attempts - changed nothing, ` +
          "so nothing more would have come of the rest of them."
        : `its conformance tests kept failing with ${error} - ${times} times more after a debugger looked at the failure with ` +
          `fresh eyes, in ${rounds} attempts - so nothing more would have come of the rest of them.`;
    todo = [
      "The tests most likely cannot reach the software the way the test reqs have them do it. Say exactly how in the test reqs: " +
        "what the tests depend on or start - the package or entry point the conformance testing script builds or installs, by its exact name - " +
        "and how they start it.",
      "If the code has to produce something the memento leaves open - a build output, an entry point, a module the conformance testing " +
        "script runs or checks for - say exactly what in the implementation reqs: its path and how it is built.",
      "If the tests need longer than the time limit for a run - a long-running request - raise `command-timeout` in config.turri.yaml " +
        "(seconds; TURRI_COMMAND_TIMEOUT in turri's environment wins over it), or say in the test reqs how they keep it short.",
      "If the test reqs contradict each other, settle which is meant.",
    ];
  } else {
    why = `after ${roundsTried}, its conformance tests and its code still disagree about what the memento means.`;
    todo = [
      "The functional spec can be read more than one way. Say exactly what should happen - the inputs, the outputs, " +
        "the edge cases - and add scenarios to its test plain file that pin down the expected result.",
      "If it breaks what was built before it - the tests of an earlier functional spec failing with it - its memento most often " +
        "contradicts the earlier one. Compare them (`analyze-func-specs`, `resolve-spec-conflict`) and change whichever is wrong.",
      "If the conformance tests are meant to be written or run differently - framework, command, setup - change the test reqs.",
    ];
  }

  return { why, todo };
}

/**
 * A memento that contradicts itself, for the person: exactly which two functional specs, as they
 * read, and what cannot hold - then that the decision is theirs. Nothing about code or tests: the
 * memento is all they work on, and the fix is theirs to choose.
 */
export function describeSpecConflict(conflict: SpecConflict): string {
  const name = (spec: SpecConflict["specs"][number]) => `functional spec ${spec.module}:${spec.funcId}`;
  const [one, two] = conflict.specs;
  return [
    `The memento contradicts itself: ${name(one!)} and ${name(two!)} cannot both hold.`,
    "",
    ...conflict.specs.flatMap((spec) => [
      `Functional spec ${spec.module}:${spec.funcId} (${basename(spec.plainFile)}):`,
      ...spec.text
        .trim()
        .split("\n")
        .map((line) => `  ${line}`),
      "",
    ]),
    "What cannot hold:",
    ...[...new Set(conflict.reasons)].map((reason) => `- ${reason.replace(/\s+/g, " ")}`),
    "",
    `This was found ${conflict.reasons.length} times running the conformance tests, and nothing in the code or the tests can`,
    "settle it: only you can say what is meant. Decide which memento is right - or how the two should read together -",
    "and the memento is changed to say it.",
  ].join("\n");
}
