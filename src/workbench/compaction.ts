import { formatPrompt } from "../prompts/index.ts";

/**
 * What an agent's work is summed up to when its session gets long - one set of instructions per role.
 *
 * Used only when a project opts into earlier compaction between turns with a positive compact-at.
 * Otherwise pi manages compaction according to the model's context window. The task is the system
 * prompt and is never summed up, so these say only what of the work the summary must keep for it to go on.
 */

/** The coding agent: what is done, what is not, and why. */
export const CODER_COMPACTION = formatPrompt("regenerate/compaction-coder");

/** The conformance agent: the tests written, the code fixed, what they cover, and what is still open. */
export const CONFORMANCE_COMPACTION = formatPrompt("regenerate/compaction-conformance");

/** A reviewer: what it raised, and where each problem stands. */
export const REVIEWER_COMPACTION = formatPrompt("regenerate/compaction-reviewer");
