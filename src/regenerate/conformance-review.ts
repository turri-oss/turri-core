import { defineTool, type ToolDefinition } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { ask, createExecutor } from "../pi.ts";
import { confinedTools } from "./confine.ts";
import { scenariosOf, scenarioText, type TestedSpec } from "./test-kinds.ts";
import { specPrimer } from "./prompt.ts";
import { conformanceReviewCasesBlock } from "./cases.ts";
import type { JobCases } from "./drift.ts";
import { REVIEW_LESSON } from "./notes.ts";
import { REVIEWER_COMPACTION } from "./compaction.ts";
import { SUBMIT_AFTER_REVIEW } from "./submit-work.ts";

/**
 * The review of the conformance tests, with `review: true` in the config: once the whole suite and the unit tests pass,
 * a read-only reviewer checks that the tests the run added or changed test the software black box and carry out the
 * scenarios - every step, every expectation. What it finds goes back to the conformance agent; the arbiter weighs the
 * second review that sends them back (arbiter.ts).
 */

/** What the test reviewer, and the debugger of a conformance run, are told the spec says. */
export interface SpecContext {
  moduleName: string;
  /** The spec, as its agents are shown it: the definitions, the reqs, the functional specs, the scenarios. */
  text: string;
}

/** How many tool calls a reviewer has before it must give its verdict. */
export const REVIEWER_CALLS = 40;

/** A review's word for a problem, as one of the two: "missing" (and anything starting so), else "bad". */
export function reviewKind(word: string): "missing" | "bad" {
  return /^\s*missing/i.test(word) ? "missing" : "bad";
}

/** What the review found wrong with the tests: which file and test, whether something is missing or bad, and exactly what. */
export interface ReviewProblem {
  file: string;
  test?: string;
  kind: "missing" | "bad";
  what: string;
  /**
   * The functionality is not yet tested, black box: a scenario's test missing or cut down,
   * the software mocked or reached other than from outside, a test that cannot fail or skips what it
   * checks. Never let go. Anything else is a way to make good tests better.
   */
  blocking?: boolean;
}

/**
 * The review gate, after the conformance suite and the unit tests pass: do the tests this run added
 * or changed test the software black box, and do they carry out the scenarios as they say - every
 * step, every expectation. Passing tests prove nothing when they assert nothing, mock the software
 * they test, or skip what the spec asks for. It reads the tests and the code and changes neither.
 * No verdict is no pass: a gate that cannot say yes stays shut.
 */
export interface TestReviewer {
  /** One review: what it is shown (`testReviewRequest`), and its verdict. No verdict is no pass. */
  review(request: string): Promise<{ pass: boolean; problems: ReviewProblem[] }>;
  dispose(): void;
}

/**
 * The reviewer, one session for the whole conformance run: a review after the first starts from what it already
 * read and raised. Its task is its instructions; each review is shown the diff of the tests - the whole of what the
 * run wrote first, what changed since after - and the conformance agent's account of it.
 */
export async function createTestReviewer(options: {
  /** What the work does to each functional spec (work.ts): a mechanical job is held only to that. */
  cases?: JobCases;
  buildDir: string;
  conformanceDir: string;
  spec: SpecContext;
  /** The functionality under test - or, for a spec change, those it touches - with their scenarios. */
  functionalities: TestedSpec[];
  forChange?: boolean;
  label: string;
  model?: string;
  onDelta?: (delta: string) => void;
}): Promise<TestReviewer> {
  let verdict: { pass: boolean; problems: ReviewProblem[] } | undefined;
  const submit = defineTool({
    name: "submit_review",
    label: "Submit the review",
    description: "Say whether the tests pass the review, and if not, every problem with them. Call this once, when you are done.",
    parameters: Type.Object({
      pass: Type.Boolean({ description: "True only when nothing is missing and nothing is bad" }),
      problems: Type.Array(
        Type.Object({
          file: Type.String({ description: "The test file, relative to the tests folder" }),
          test: Type.Optional(Type.String({ description: "The test in it, when it is one test" })),
          kind: Type.String({
            description:
              '"missing" when a test the specification calls for is not there at all; "bad" when a test is there but weak, wrong or ' +
              "not black box. Any other word is read as one of the two - one starting with \"missing\" as missing, the rest as bad",
          }),
          what: Type.String({ description: "Exactly what is missing or bad, and what the specification says instead" }),
          blocking: Type.Boolean({
            description:
              "True when the functionality is not yet tested black box because of it: a scenario's test missing, cut down or " +
              "skipping what it checks, the software mocked or not reached from outside, a test that cannot fail. False for a way to make " +
              "tests that already do that better",
          }),
        }),
      ),
    }),
    async execute(_id, params) {
      // "missing_test", "weak", "not black box": the verdict is what counts, not the exact word - one bad word never throws a review away.
      const given = { ...(params as { pass: boolean; problems: Array<ReviewProblem & { kind: string }> }) };
      given.problems = given.problems.map((problem) => ({ ...problem, kind: reviewKind(problem.kind) }));
      // A pass with problems, or a fail with none, is not a verdict.
      if (given.pass === given.problems.length > 0) {
        return {
          content: [{ type: "text" as const, text: given.pass ? "A pass lists no problems - either drop them or fail it." : "A fail has to say what is wrong: list every problem." }],
          details: {},
        };
      }
      verdict = given;
      return { content: [{ type: "text" as const, text: "Recorded." }], details: {}, terminate: true };
    },
  }) as ToolDefinition;
  const fence = confinedTools({ workdir: options.conformanceDir, read: [options.conformanceDir, options.buildDir], write: [], noBash: true });
  const session = await createExecutor({
    cwd: options.conformanceDir,
    customTools: [submit, ...fence.tools],
    tools: [...fence.names, "submit_review"],
    model: options.model,
    label: `${options.label} test reviewer`, role: "test-reviewer",
    system: fence.note,
    task: testReviewTask(options),
    compaction: { instructions: REVIEWER_COMPACTION },
    budget: { calls: REVIEWER_CALLS, finish: ["submit_review"] },
  });
  return {
    async review(request) {
      verdict = undefined;
      await ask(session, request, options.onDelta);
      if (verdict === undefined) await ask(session, "You have not called submit_review. Call it now: pass, or every problem.", options.onDelta);
      return (
        verdict ?? {
          pass: false,
          problems: [{ file: "(all)", kind: "bad", what: "The review gave no verdict. Check every test you added or changed against the rules above yourself." }],
        }
      );
    },
    dispose: () => session.dispose(),
  };
}

function problemText(problem: ReviewProblem): string {
  return `${problem.blocking === true ? "BLOCKING · " : ""}${problem.kind === "missing" ? "MISSING" : "BAD"} · ${problem.file}${problem.test ? ` · ${problem.test}` : ""}: ${problem.what.trim()}`;
}

/** The reviewer's task, for its instructions: word for word through every review of the run. */
export function testReviewTask(options: {
  /** What the work does to each functional spec (work.ts): a mechanical job is held only to that. */
  cases?: JobCases;
  buildDir: string;
  conformanceDir: string;
  spec: SpecContext;
  functionalities: TestedSpec[];
  forChange?: boolean;
}): string {
  const scenarios = options.functionalities.flatMap((item) => scenariosOf(item).map((scenario) => ({ module: item.module ?? options.spec.moduleName, funcId: item.funcId, scenario })));
  const whose = options.forChange
    ? `the functionalities the change touches (${options.functionalities.map((item) => `${item.module ?? options.spec.moduleName}:${item.funcId}`).join(", ") || "none"})`
    : `functional spec ${options.spec.moduleName}:${options.functionalities[0]?.funcId ?? ""}`;
  return [
    specPrimer({ testReqs: true }),
    `You review the conformance tests of the \`${options.spec.moduleName}\` specification a conformance run adds or changes, each time`,
    "they pass - and the unit tests with them. Passing tests prove nothing when they assert nothing, mock the software",
    "they test, or leave out what the specification asks for.",
    "",
    "You are the exacting reviewer: opinionated, thorough, and hard to satisfy. Raise every problem you find with",
    "these tests, however small - a senior engineer weighs your findings after you, and lets go what is not worth",
    "the time. Missing one is worse than raising one too many.",
    "",
    `The tests are in ${options.conformanceDir}; the code is in ${options.buildDir}. Read both; change neither.`,
    "",
    "You review the same tests more than once. The first time you are shown everything the run wrote in the tests",
    "folder; each time after, what changed since your last review, and what the conformance agent says it did about",
    "each problem you raised. The diff is the harness's, not the agent's; <the conformance agent's account> is a claim -",
    "check it against the diff and the files. A problem it says is fixed that the tests do not fix is still a problem;",
    "one it declined, weigh its reason - it may be right.",
    "",
    ...(options.cases !== undefined && options.cases.mechanical
      ? [...conformanceReviewCasesBlock(options.cases), "", "And, of every test the run changed:"]
      : [...(options.cases !== undefined ? conformanceReviewCasesBlock(options.cases, options.spec.moduleName) : []), "Check every test the run added or changed:"]),
    "- Black box: it reaches the software only the way the test reqs have it - its API, its command, its public",
    "  classes where the test reqs say so - and never mocks, stubs or replaces any part of the software under test:",
    "  no mocked beans, services or clients of its own. A real external service the test reqs say not to mock is",
    "  not mocked either.",
    "- It tests something: every test asserts what the specification says, and fails when that does not hold. No",
    "  placeholder, no `assertTrue(true)`, no empty or skipped test, no failure caught and swallowed, no assertion",
    "  so loose any answer passes.",
    ...(scenarios.length > 0
      ? [
          `- The scenarios of ${whose}, each carried out by at least one test, doing every step it lists, in order, with`,
          "  what it names, and asserting every expectation it states. A step left out, replaced by a stand-in, or said",
          "  to be impossible to run is missing, not done:",
          "",
          ...scenarios.map(({ module, funcId, scenario }) => `<scenario>\n${scenarioText(module, funcId, scenario)}\n</scenario>`),
          "",
        ]
      : []),
    "- The tests are the scenarios', and only theirs: a test that carries out no scenario is not one to ask for, and a",
    "  missing edge case the scenarios do not name is not a problem to raise. Each is checked against the",
    "  specification, not against what the code happens to do - only what can be seen from outside: where the",
    "  specification says one part calls or uses another, the test checks the outcome that follows - what comes back,",
    "  what is stored, what the other service received - never that the call was made.",
    "",
    "The first review finds every problem, in that one review - the tests go back once with all of them. A review after",
    "it checks each problem you raised last first - fixed, or still there - and raises a new one only when it is one of",
    "the above - a test that cannot fail, mocks the software, or leaves out or misdoes what the specification or a",
    "scenario asks for. Not a matter of style or thoroughness the last review let pass: the review is not done",
    "again from the start.",
    "",
    "Each review ends with submit_review, once: pass when nothing is missing and nothing is bad; otherwise every problem",
    '- the file, the test, its kind - "missing" for a test that is not there, "bad" for one that is weak, wrong or not',
    "black box - and exactly what, with what the specification says instead. Be specific: the agent that fixes them gets",
    "your list and nothing else. Mark a problem blocking when because of it the functionality is not yet tested black",
    "box - a scenario's test missing, cut down or skipping what it checks, the software mocked or not reached",
    "from outside, a test that cannot fail. Those are worked on first; the rest - ways to make tests that already do",
    "that better - are let go after a few reviews.",
    "",
    "<specification>",
    options.spec.text.trim(),
    "</specification>",
  ].join("\n");
}

/** What one review of the tests is shown: the whole of what the run wrote first; after that, what changed since. */
export function testReviewRequest(options: {
  /** First review: the tests the run wrote (`workDiff`). After it: the diff since the last review (`diffSinceSnapshot`). */
  diff: string;
  /** The test files this run added or changed, relative to the tests folder. */
  changed: string[];
  account: string;
  /** The problems of the last review the conformance agent was given - given, this is a review after it. */
  earlier?: ReviewProblem[];
  /** What the arbiter let go of the last review. */
  letGo?: ReviewProblem[];
}): string {
  const diff = options.diff.trim();
  const again = options.earlier !== undefined;
  return [
    again
      ? "The conformance suite and the unit tests pass again, after the conformance agent worked on the problems your last review raised. Review the tests again."
      : "The conformance suite and the unit tests pass. Review the tests the run added or changed.",
    "",
    again ? "<what changed since your last review - a diff of the tests folder>" : "<the tests this run wrote - a diff of the tests folder from where the run started>",
    diff !== "" ? diff : again ? "(nothing changed since your last review)" : "(no diff - read the files listed below)",
    again ? "</what changed since your last review>" : "</the tests this run wrote>",
    "",
    "<tests added or changed by the run>",
    options.changed.join("\n"),
    "</tests added or changed by the run>",
    "",
    "<the conformance agent's account>",
    options.account,
    "</the conformance agent's account>",
    ...(again && options.earlier!.length > 0
      ? ["", "The problems of your last review the conformance agent was given:", ...options.earlier!.map((problem, index) => `${index + 1}. ${problemText(problem)}`)]
      : []),
    ...(options.letGo !== undefined && options.letGo.length > 0
      ? ["", "The arbiter weighed your last review and let these go - they are settled, do not raise them again:", ...options.letGo.map((problem) => `- ${problemText(problem)}`)]
      : []),
    "",
    "Then call submit_review.",
  ].join("\n");
}

/** The review's problems, for the conformance agent to fix. */
export function reviewFeedbackPrompt(problems: ReviewProblem[]): string {
  return [
    "The conformance suite and the unit tests pass. A review of the tests found how to make them better - each, exactly:",
    "",
    ...problems.map((problem, index) => `${index + 1}. ${problemText(problem)}`),
    "",
    "Fix every one: implement what is missing, and make what is bad test the software black box and as the",
    "specification says. Then run the suite. One you are sure the review is wrong about, decline, and say why.",
    ...SUBMIT_AFTER_REVIEW,
    ...REVIEW_LESSON,
  ].join("\n");
}
