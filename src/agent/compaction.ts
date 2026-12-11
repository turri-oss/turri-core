import { renderPrompt } from "../project/index.ts";

/**
 * What an agent's work is summed up to when its session gets long - one set of instructions per role.
 *
 * An agent that keeps its session through a job is compacted between turns once its conversation - what it has
 * done, not its instructions - passes the project's compact-at (see pi.ts compactIfDue). Its task is its system
 * prompt and is never summed up, so these say only what of the work the summary must keep for it to go on.
 */

/** The coding agent: what is done, what is not, and why. */
export const CODER_COMPACTION = renderPrompt("regenerate/compaction-coder");

/** The conformance agent: the tests written, the code fixed, what they cover, and what is still open. */
export const CONFORMANCE_COMPACTION = renderPrompt("regenerate/compaction-conformance");

/** A reviewer: what it raised, and where each problem stands. */
export const REVIEWER_COMPACTION = renderPrompt("regenerate/compaction-reviewer");
