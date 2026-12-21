import { reportActivity } from "../context/index.ts";
import { formatPrompt } from "../prompts/index.ts";
import { type TestReviewer, type ReviewProblem, REVIEW_LIMIT, createTestReviewer, testReviewRequest, ReviewHistory, reviewSummary } from "../review/index.ts";
import { type WorkLedger, recordNote } from "../workbench/index.ts";

/** Keep one reviewer and its history for this run. Only the caller can run the tests or decide to land. */
export function suiteReview(options: Parameters<typeof createTestReviewer>[0], stage: (message: string) => void) {
  const { buildDir, conformanceDir, memento: mementoContext, forChange, label, model: judgeModel, onDelta } = options;
  const { moduleName } = mementoContext;
  let reviewer: TestReviewer | undefined;
  const history = new ReviewHistory<ReviewProblem>();
  async function assess(changedTests: string[], work: WorkLedger): Promise<ReviewProblem[] | undefined> {
    if (!changedTests.length || history.count >= REVIEW_LIMIT) return undefined;
    stage(`optimising the tests (review ${history.count + 1} of at most ${REVIEW_LIMIT}): black box, and every scenario carried out`);
    reviewer ??= await createTestReviewer(options);
    const request = testReviewRequest(history.prepare(conformanceDir, changedTests, work));
    const review = await reviewer.review(request);
    if (review.pass) {
      stage("the review has nothing left to improve in the tests");
      return undefined;
    }
    const problems = await history.assess(review.problems, "conformance", stage, () => ({
      subject: `the conformance tests of ${forChange ? `the memento change in module \`${moduleName}\`` : `functional spec ${moduleName}:${options.functionalities[0]!.funcId}`}`,
      workdir: conformanceDir,
      read: [conformanceDir, buildDir],
      uphold: formatPrompt("regenerate/conformance-uphold"),
      changed: changedTests,
      memento: `<memento>\n${mementoContext.text.trim()}\n</memento>`,
      label: `${label} conformance`,
      ...(judgeModel !== undefined ? { model: judgeModel } : {}),
      ...(onDelta !== undefined ? { onDelta: onDelta } : {}),
    }));
    if (!problems) return undefined;
    // An optimiser, not a gate: what the last review sends back goes to the conformance agent once more, and the
    // tests go on once the suite and the unit tests pass - they are not reviewed again.
    if (history.count >= REVIEW_LIMIT) {
      recordNote(
        conformanceDir,
        "pitfalls",
        `the conformance tests went on after ${REVIEW_LIMIT} reviews, the last one's problems worked on but not reviewed again: ${reviewSummary(problems)}`,
        `${label} conformance`,
      );
      stage(`the last of ${REVIEW_LIMIT} reviews sends the tests back once more - after that they go on once they pass, without another review`);
    }
    const blocking = problems.filter((problem) => problem.blocking === true);
    reportActivity(`  the review found ${problems.length} problem${problems.length === 1 ? "" : "s"}: ${problems[0]!.what.slice(0, 140)}`);
    stage(
      blocking.length > 0
        ? `the review found the functionality not yet tested black box (${blocking.length} of ${problems.length} problem${problems.length === 1 ? "" : "s"}) - the conformance agent completes the tests`
        : `the review found ${problems.length} way${problems.length === 1 ? "" : "s"} to improve the tests - the conformance agent improves them`,
    );
    return problems;
  }
  return { assess, waived: () => history.waived, dispose: () => reviewer?.dispose() };
}
