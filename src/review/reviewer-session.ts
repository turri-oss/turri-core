import { askForSubmission, createExecutor } from "../agent/index.ts";
import { projectAgentsBlock, projectAgentsFiles } from "../project/index.ts";
import { renderPrompt } from "../prompts/index.ts";
import { REVIEWER_COMPACTION } from "../workbench/index.ts";

export const REVIEWER_CALLS = 40;
export interface ReviewSubmission<P> {
  verdict?: { pass: boolean; problems: P[] };
}

/** One read-only conversation across rounds, but a fresh verdict for each request. */
export async function openReviewer<P>(
  options: Pick<Parameters<typeof createExecutor>[0], "cwd" | "tools" | "customTools" | "model" | "label" | "role" | "task"> & {
    fenceNote: string;
    onDelta?: (delta: string) => void;
  },
  submission: ReviewSubmission<P>,
  fallback: P,
) {
  const { fenceNote, onDelta, ...executor } = options;
  const session = await createExecutor({
    ...executor,
    system: [fenceNote, projectAgentsBlock(projectAgentsFiles(options.cwd), { code: true })].filter((part) => part !== "").join("\n\n"),
    compaction: { instructions: REVIEWER_COMPACTION },
    budget: { calls: REVIEWER_CALLS, finish: ["submit_review"] },
  });
  return {
    async review(request: string) {
      submission.verdict = undefined;
      await askForSubmission(session, request, {
        received: () => submission.verdict !== undefined,
        reminder: () => renderPrompt("regenerate/review-no-verdict"),
        onDelta,
      });
      return submission.verdict ?? { pass: false, problems: [fallback] };
    },
    dispose: () => session.dispose(),
  };
}
