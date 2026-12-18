import { defineTool, type ToolDefinition } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { ask, createExecutor, confinedTools } from "../agent/index.ts";
import { conformanceReviewCasesBlock, scenariosOf, scenarioText, type JobCases, type TestedSpec } from "../plan/index.ts";
import { projectAgentsBlock, projectAgentsFiles } from "../project/index.ts";
import { renderPrompt } from "../prompts/index.ts";
import { REVIEW_LESSON, REVIEWER_COMPACTION, SUBMIT_AFTER_REVIEW } from "../workbench/index.ts";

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

/** Only a consistent verdict ends the review. Otherwise tell the reviewer how to correct it. */
export function reviewReply({ pass, problems }: { pass: boolean; problems: readonly unknown[] }) {
  if (pass === (problems.length === 0)) {
    return { content: [{ type: "text" as const, text: "Recorded." }], details: {}, terminate: true };
  }
  const text = pass ? "A pass lists no problems - either drop them or fail it." : "A fail has to say what is wrong: list every problem.";
  return { content: [{ type: "text" as const, text }], details: {} };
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
    executionMode: "sequential",
    parameters: Type.Object({
      pass: Type.Boolean({ description: "True only when nothing is missing and nothing is bad" }),
      problems: Type.Array(
        Type.Object({
          file: Type.String({ description: "The test file, relative to the tests folder" }),
          test: Type.Optional(Type.String({ description: "The test in it, when it is one test" })),
          kind: Type.String({
            description:
              '"missing" when a test the specification calls for is not there at all; "bad" when a test is there but weak, wrong or ' +
              'not black box. Any other word is read as one of the two - one starting with "missing" as missing, the rest as bad',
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
      const reply = reviewReply(given);
      if (reply.terminate) verdict = given;
      return reply;
    },
  }) as ToolDefinition;
  const fence = confinedTools({ workdir: options.conformanceDir, read: [options.conformanceDir, options.buildDir], write: [], noBash: true });
  const session = await createExecutor({
    cwd: options.conformanceDir,
    customTools: [submit, ...fence.tools],
    tools: [...fence.names, "submit_review"],
    model: options.model,
    label: `${options.label} test reviewer`,
    role: "test-reviewer",
    system: [fence.note, projectAgentsBlock(projectAgentsFiles(options.conformanceDir), { code: true })].filter((part) => part !== "").join("\n\n"),
    task: testReviewTask(options),
    compaction: { instructions: REVIEWER_COMPACTION },
    budget: { calls: REVIEWER_CALLS, finish: ["submit_review"] },
  });
  return {
    async review(request) {
      verdict = undefined;
      await ask(session, request, options.onDelta);
      if (verdict === undefined) await ask(session, renderPrompt("regenerate/review-no-verdict"), options.onDelta);
      return (
        verdict ?? {
          pass: false,
          problems: [
            { file: "(all)", kind: "bad", what: "The review gave no verdict. Check every test you added or changed against the rules above yourself." },
          ],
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
  const scenarios = options.functionalities.flatMap((item) =>
    scenariosOf(item).map((scenario) => ({ module: item.module ?? options.spec.moduleName, funcId: item.funcId, scenario })),
  );
  const mechanical = options.cases !== undefined && options.cases.mechanical;
  const cases =
    options.cases === undefined
      ? []
      : mechanical
        ? conformanceReviewCasesBlock(options.cases)
        : conformanceReviewCasesBlock(options.cases, options.spec.moduleName);
  return renderPrompt("regenerate/conformance-review", {
    testReqs: true,
    context: false,
    module: options.spec.moduleName,
    conformanceDir: options.conformanceDir,
    buildDir: options.buildDir,
    mechanical,
    anyCases: cases.length > 0,
    cases: cases.join("\n"),
    anyScenarios: scenarios.length > 0,
    forChange: options.forChange === true,
    touched: options.functionalities.map((item) => `${item.module ?? options.spec.moduleName}:${item.funcId}`).join(", ") || "none",
    functionality: `${options.spec.moduleName}:${options.functionalities[0]?.funcId ?? ""}`,
    scenarios: scenarios.map(({ module, funcId, scenario }) => `<scenario>\n${scenarioText(module, funcId, scenario)}\n</scenario>`).join("\n"),
    spec: options.spec.text.trim(),
  });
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
  const earlier = again ? options.earlier! : [];
  const letGo = options.letGo ?? [];
  return renderPrompt("regenerate/conformance-review-request", {
    again,
    anyDiff: diff !== "",
    diff,
    changed: options.changed.join("\n"),
    account: options.account,
    anyEarlier: earlier.length > 0,
    earlier: earlier.map((problem, index) => `${index + 1}. ${problemText(problem)}`).join("\n"),
    anyLetGo: letGo.length > 0,
    letGo: letGo.map((problem) => `- ${problemText(problem)}`).join("\n"),
  });
}

/** The review's problems, for the conformance agent to fix. */
export function reviewFeedbackPrompt(problems: ReviewProblem[]): string {
  return renderPrompt("regenerate/conformance-review-feedback", {
    problems: problems.map((problem, index) => `${index + 1}. ${problemText(problem)}`).join("\n"),
    submitAfterReview: SUBMIT_AFTER_REVIEW.join("\n"),
    reviewLesson: REVIEW_LESSON.join("\n"),
  });
}
