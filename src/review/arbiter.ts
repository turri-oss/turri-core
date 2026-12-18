import { defineTool, type ToolDefinition } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { ask, BEGIN, createExecutor } from "../agent/index.ts";
import { confinedTools } from "../agent/index.ts";
import { renderPrompt } from "../prompts/index.ts";
import { REVIEWER_CALLS } from "./conformance-review.ts";

/**
 * The arbiter: the third voice in a review. The coding agent writes the tests; the reviewer - exacting,
 * opinionated, hard to satisfy - sends them back with everything it finds; after the first review that sends
 * them back, the arbiter weighs what each one found before any of it goes back. It is the distinguished engineer
 * who balances the trade-offs: the tests have to be good, and time lost chasing perfect ones is lost too. It
 * upholds a problem when the reviewer is right - a behaviour the spec states is untested, or a test cannot
 * fail - and dismisses it when it is out of scope or a nitpick. Only what it upholds goes back; when it upholds
 * nothing, the tests are approved as they are. Read-only, like the reviewer.
 */

/**
 * How many reviews that send the work back go to the agent as they are: every one after them the arbiter weighs
 * first, and only what it upholds goes back.
 */
export const ARBITER_AFTER = 1;
/**
 * How many reviews at most. What the last one sends back - weighed by the arbiter - goes to the agent once more, and
 * then the work goes on without another review, once its tests pass.
 */
export const REVIEW_LIMIT = 2;

/** A problem a review raised: in the unit tests or the conformance tests alike. */
export interface ReviewedProblem {
  file: string;
  test?: string;
  /** "wrong" is the code's: it does not do what the spec says. The unit review raises it; the conformance review does not. */
  kind: "missing" | "bad" | "wrong";
  what: string;
  blocking?: boolean;
}

/** What the arbiter ruled: the problems it upholds, and those it lets go, each with why. */
export interface ArbiterRuling<P extends ReviewedProblem = ReviewedProblem> {
  upheld: Array<{ problem: P; why: string }>;
  dismissed: Array<{ problem: P; why: string }>;
}

export interface ArbiterOptions<P extends ReviewedProblem> {
  /** "the unit tests of functionality 3", "the conformance tests of the spec change". */
  subject: string;
  /** Where it works, and what it may read: the tests and the code. */
  workdir: string;
  read: string[];
  /** When a problem is upheld: what the tests must do for this kind of review - its rule, as a line of the arbiter's list. */
  uphold: string;
  /** The test files the work added or changed. */
  changed: string[];
  /** The specification the work built, as the reviewer had it - shown as it is given. */
  spec: string;
  /** What the work wrote: the diff of its folder from where it started (`workDiff`). */
  code?: string;
  /** The problems the latest review raised. */
  problems: P[];
  /** What each review before sent back, oldest first. */
  history: P[][];
  label: string;
  model?: string;
  onDelta?: (delta: string) => void;
}

export function problemLine(problem: ReviewedProblem): string {
  return `${problem.blocking === true ? "BLOCKING · " : ""}${problem.kind.toUpperCase()} · ${problem.file}${problem.test ? ` · ${problem.test}` : ""}: ${problem.what.trim()}`;
}

/** The arbiter's prompt: the spec, the reviews so far, and the latest one's problems, numbered. */
export function arbiterPrompt<P extends ReviewedProblem>(options: Omit<ArbiterOptions<P>, "label" | "model" | "onDelta">): string {
  const code = options.code?.trim() ?? "";
  return renderPrompt("regenerate/arbiter", {
    subject: options.subject,
    firstTime: options.history.length === 0,
    once: options.history.length === 1,
    times: String(options.history.length),
    read: options.read.join(" and "),
    uphold: options.uphold,
    anyHistory: options.history.length > 0,
    history: options.history.map((problems, index) => `review ${index + 1}:\n${problems.map((problem) => `  - ${problemLine(problem)}`).join("\n")}`).join("\n"),
    problems: options.problems.map((problem, index) => `${index + 1}. ${problemLine(problem)}`).join("\n"),
    anyChanged: options.changed.length > 0,
    changed: options.changed.join("\n"),
    spec: options.spec.trim(),
    hasCode: options.code !== undefined,
    anyCode: code !== "",
    code,
  });
}

/** The arbiter's ruling on the latest review - or nothing, when it gave none: the review then stands. */
export async function arbitrateReview<P extends ReviewedProblem>(options: ArbiterOptions<P>): Promise<ArbiterRuling<P> | undefined> {
  let ruling: ArbiterRuling<P> | undefined;
  const submit = defineTool({
    name: "submit_ruling",
    label: "Submit the ruling",
    description: "Rule on every problem the reviewer raised, by its number: upheld, or dismissed, each with why. Call this once.",
    executionMode: "sequential",
    parameters: Type.Object({
      rulings: Type.Array(
        Type.Object({
          problem: Type.Number({ description: "The problem's number" }),
          uphold: Type.Boolean({ description: "True: the reviewer is right, the tests are fixed for it. False: dismissed, let go" }),
          why: Type.String({ description: "In one line, why" }),
        }),
      ),
    }),
    async execute(_id, params) {
      const given = (params as { rulings: Array<{ problem: number; uphold: boolean; why: string }> }).rulings;
      const numbers = new Set(given.map((entry) => entry.problem));
      const missing = options.problems.map((_, index) => index + 1).filter((number) => !numbers.has(number));
      if (missing.length > 0) {
        return { content: [{ type: "text" as const, text: `Rule on every problem: ${missing.join(", ")} ${missing.length === 1 ? "has" : "have"} no ruling.` }], details: {} };
      }
      const ruled = given
        .filter((entry) => options.problems[entry.problem - 1] !== undefined)
        .map((entry) => ({ problem: options.problems[entry.problem - 1]!, why: entry.why, uphold: entry.uphold }));
      ruling = {
        upheld: ruled.filter((entry) => entry.uphold).map(({ problem, why }) => ({ problem, why })),
        dismissed: ruled.filter((entry) => !entry.uphold).map(({ problem, why }) => ({ problem, why })),
      };
      return { content: [{ type: "text" as const, text: "Recorded." }], details: {}, terminate: true };
    },
  }) as ToolDefinition;
  const fence = confinedTools({ workdir: options.workdir, read: options.read, write: [], noBash: true });
  const session = await createExecutor({
    cwd: options.workdir,
    customTools: [submit, ...fence.tools],
    tools: [...fence.names, "submit_ruling"],
    model: options.model,
    label: `${options.label} arbiter`, role: "arbiter",
    system: fence.note,
    task: arbiterPrompt(options),
    budget: { calls: REVIEWER_CALLS, finish: ["submit_ruling"] },
  });
  try {
    await ask(session, BEGIN, options.onDelta);
    if (ruling === undefined) await ask(session, renderPrompt("regenerate/arbiter-no-ruling"), options.onDelta);
  } finally {
    session.dispose();
  }
  return ruling;
}

/** What the arbiter let go, for the working notes' pitfalls. */
export function dismissedNote(ruling: ArbiterRuling, what: string): string {
  return `the arbiter let go what the ${what} review raised: ${ruling.dismissed
    .map((entry) => `${entry.problem.file}${entry.problem.test ? ` ${entry.problem.test}` : ""}: ${entry.problem.what.trim()} - ${entry.why.trim()}`)
    .join("; ")
    .slice(0, 600)}`;
}
