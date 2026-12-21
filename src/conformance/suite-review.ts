import { workDiff, diffSinceSnapshot, workSnapshot } from "../codebase/index.ts";
import { reportActivity } from "../context/index.ts";
import { renderPrompt } from "../prompts/index.ts";
import {
  type TestReviewer,
  type ReviewProblem,
  REVIEW_LIMIT,
  createTestReviewer,
  testReviewRequest,
  arbitrateReview,
  dismissedNote,
  ARBITER_AFTER,
} from "../review/index.ts";
import { type WorkLedger, describeAccounts, recordNote } from "../workbench/index.ts";

/** Keep one reviewer and its history for this run. Only the caller can run the tests or decide to land. */
export function suiteReview(options: Parameters<typeof createTestReviewer>[0], stage: (message: string) => void) {
  const { buildDir, conformanceDir, spec: specContext, forChange, label, model: judgeModel, onDelta } = options;
  const { moduleName } = specContext;
  let reviewer: TestReviewer | undefined;
  let reviewSeen: string | undefined;
  let lastReview: ReviewProblem[] | undefined;
  let reviewLetGo: ReviewProblem[] = [];
  let reviewWaived: ReviewProblem[] | undefined;
  const reviewHistory: ReviewProblem[][] = [];
  async function assess(changedTests: string[], work: WorkLedger): Promise<ReviewProblem[] | undefined> {
    if (!changedTests.length || reviewHistory.length >= REVIEW_LIMIT) return undefined;
    stage(`optimising the tests (review ${reviewHistory.length + 1} of at most ${REVIEW_LIMIT}): black box, and every scenario carried out`);
    reviewer ??= await createTestReviewer(options);
    const account = describeAccounts(work.take(), lastReview);
    const request =
      reviewSeen === undefined || lastReview === undefined
        ? testReviewRequest({ diff: workDiff(conformanceDir), changed: changedTests, account })
        : testReviewRequest({
            diff: diffSinceSnapshot(conformanceDir, reviewSeen),
            changed: changedTests,
            account,
            earlier: lastReview,
            letGo: reviewLetGo,
          });
    reviewSeen = workSnapshot(conformanceDir);
    reviewLetGo = [];
    const review = await reviewer.review(request);
    if (review.pass) {
      stage("the review has nothing left to improve in the tests");
      return undefined;
    }
    const failedReviews = reviewHistory.length + 1;
    let problems = review.problems;
    // After the first ARBITER_AFTER reviews that send them back, the arbiter weighs each: only what it upholds goes to the conformance agent.
    if (failedReviews > ARBITER_AFTER) {
      stage(`the review sent the tests back ${failedReviews === 1 ? "once" : `${failedReviews} times`} - the arbiter weighs what it found`);
      const ruling = await arbitrateReview({
        subject: `the conformance tests of ${forChange ? `the spec change in module \`${moduleName}\`` : `functional spec ${moduleName}:${options.functionalities[0]!.funcId}`}`,
        workdir: conformanceDir,
        read: [conformanceDir, buildDir],
        uphold: renderPrompt("regenerate/conformance-uphold"),
        changed: changedTests,
        spec: `<specification>\n${specContext.text.trim()}\n</specification>`,
        problems: review.problems,
        history: reviewHistory,
        label: `${label} conformance`,
        ...(judgeModel !== undefined ? { model: judgeModel } : {}),
        ...(onDelta !== undefined ? { onDelta: onDelta } : {}),
      });
      // No ruling: the review stands.
      if (ruling !== undefined) {
        if (ruling.dismissed.length > 0) recordNote(conformanceDir, "pitfalls", dismissedNote(ruling, "conformance test"), `${label} conformance`);
        reviewLetGo = ruling.dismissed.map((entry) => entry.problem);
        reviewWaived = [...(reviewWaived ?? []), ...reviewLetGo];
        if (!ruling.upheld.length) {
          stage("the arbiter approved the tests as they are - what the review still raised is let go, and in the notes");
          return undefined;
        }
        stage(
          `the arbiter upheld ${ruling.upheld.length} of the review's ${review.problems.length} problem${review.problems.length === 1 ? "" : "s"} - the conformance agent fixes ${ruling.upheld.length === 1 ? "it" : "those"}`,
        );
        problems = ruling.upheld.map((entry) => entry.problem);
      }
    }
    // An optimiser, not a gate: what the last review sends back goes to the conformance agent once more, and the
    // tests go on once the suite and the unit tests pass - they are not reviewed again.
    if (failedReviews >= REVIEW_LIMIT) {
      recordNote(
        conformanceDir,
        "pitfalls",
        `the conformance tests went on after ${REVIEW_LIMIT} reviews, the last one's problems worked on but not reviewed again: ${problems
          .map((problem) => `${problem.file}${problem.test ? ` ${problem.test}` : ""}: ${problem.what.trim()}`)
          .join("; ")
          .slice(0, 600)}`,
        `${label} conformance`,
      );
      stage(`the last of ${REVIEW_LIMIT} reviews sends the tests back once more - after that they go on once they pass, without another review`);
    }
    reviewHistory.push(review.problems);
    lastReview = problems;
    const blocking = problems.filter((problem) => problem.blocking === true);
    reportActivity(`  the review found ${problems.length} problem${problems.length === 1 ? "" : "s"}: ${problems[0]!.what.slice(0, 140)}`);
    stage(
      blocking.length > 0
        ? `the review found the functionality not yet tested black box (${blocking.length} of ${problems.length} problem${problems.length === 1 ? "" : "s"}) - the conformance agent completes the tests`
        : `the review found ${problems.length} way${problems.length === 1 ? "" : "s"} to improve the tests - the conformance agent improves them`,
    );
    return problems;
  }
  return { assess, waived: () => reviewWaived, dispose: () => reviewer?.dispose() };
}
