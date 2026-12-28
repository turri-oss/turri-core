import { defineTool, type ToolDefinition } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import type { CodeChange } from "../codebase/index.ts";
import { formatPrompt } from "../prompts/index.ts";
import { testingFields, testingReport, type TestingReport } from "./agent-testing.ts";

/**
 * The work, handed over for review: what the agent that did it says it did.
 *
 * A reviewer kept through a job reads the work once, then only what changed since - and a diff says what changed,
 * not why, nor which of the problems it raised a change answers, nor which ones the agent chose not to take up. So
 * the agent that did the work ends each turn that goes to review with an account: what it did, and for each problem
 * the last review raised, whether it fixed it or declined it, why, and where. The account is a claim: the reviewer
 * gets it beside the diff the harness takes itself, never instead of it, and checks the one against the other.
 */

export interface WorkAnswer {
  /** The problem's number, as the review's list gave it. */
  problem: number;
  outcome: "fixed" | "declined";
  why: string;
  files?: string[];
}

export interface WorkAccount {
  testing?: TestingReport;
  summary: string;
  answers: WorkAnswer[];
  /** The files the pulse changed, each with the functional specs it is for and what it added there: the code map's. */
  changes: CodeChange[];
}

/** What the agent is told, at the end of its task: how it hands its work over. */
export const SUBMIT_WORK_NOTE = formatPrompt("regenerate/submit-work").split("\n");

/** What the agent is told when its work passes and it handed nothing over: submit_work, now. */
export const SUBMIT_WORK_MISSING = formatPrompt("regenerate/submit-work-missing");

/** What the agent is told with a review's problems: how it answers them. */
export const SUBMIT_AFTER_REVIEW = formatPrompt("regenerate/submit-work-after-review").split("\n");

/** The tool, and what was handed over through it since the harness last took it. */
export interface WorkLedger {
  tool: ToolDefinition;
  /** What was handed over since the last take, left where it is. */
  peek: () => WorkAccount[];
  /** What was handed over since the last take - and from now, nothing. */
  take: () => WorkAccount[];
  /** The last account handed over, taken or not: what the agent last said it did. */
  last: () => WorkAccount | undefined;
  /** Every change handed over in the pulse, taken or not, in order: the newest for a file last. */
  changes: () => CodeChange[];
  /** How many accounts were handed over in the pulse, taken or not. */
  count: () => number;
}

export function createWorkLedger(agentTesting = false): WorkLedger {
  let accounts: WorkAccount[] = [];
  let last: WorkAccount | undefined;
  const changes: CodeChange[] = [];
  let count = 0;
  const tool = defineTool({
    name: "submit_work",
    label: "Submit the work",
    description:
      "Hand your work over for review, last in a turn: a short summary of what you did, and for each problem a review " +
      "raised, by its number - fixed, or declined and why, and the files - and the changes: each file you changed in the " +
      "pulse, the func-ids it is for, and what you added there. The reviewer checks it against the diff.",
    promptSnippet: "hand the work over - what you did, the files you changed and what each added, and your answer to each problem raised",
    executionMode: "sequential",
    parameters: Type.Object({
      ...(agentTesting ? testingFields : {}),
      summary: Type.String({
        description: "What you did in this turn and why, in a few sentences - the pulse's report: what the code does now, a check you ran said as a check",
      }),
      answers: Type.Optional(
        Type.Array(
          Type.Object({
            problem: Type.Number({ description: "The problem's number in the review's list" }),
            outcome: Type.Union([Type.Literal("fixed"), Type.Literal("declined")]),
            why: Type.String({ description: "How you fixed it, or why you did not" }),
            files: Type.Optional(Type.Array(Type.String(), { description: "The files you changed for it" })),
          }),
          { description: "After a review: one answer for each problem it raised. Omit on a first turn." },
        ),
      ),
      changes: Type.Array(
        Type.Object({
          file: Type.String({ description: "A file you changed or added, by its path from your folder" }),
          funcIds: Type.Array(Type.String(), { description: "The func-ids of the functional specs the change is for" }),
          what: Type.String({ description: "What the pulse added in the file, in a sentence or two - names to find, no code" }),
        }),
        { description: "Every file you changed or added in this pulse so far: turri's map of where each functional spec's code is" },
      ),
    }),
    async execute(_id, params) {
      const given = ((params as { changes?: CodeChange[] }).changes ?? []).filter((change) => typeof change?.file === "string");
      last = {
        ...(agentTesting && { testing: testingReport(params as Partial<TestingReport>) }),
        summary: params.summary,
        answers: params.answers ?? [],
        changes: given.map((change) => ({
          file: change.file,
          funcIds: Array.isArray(change.funcIds) ? change.funcIds : [],
          what: typeof change.what === "string" ? change.what : "",
        })),
      };
      changes.push(...last.changes);
      count += 1;
      accounts.push(last);
      return { content: [{ type: "text" as const, text: "Handed over." }], details: {}, terminate: true };
    },
  }) as ToolDefinition;
  return {
    tool,
    peek: () => [...accounts],
    last: () => last,
    changes: () => [...changes],
    count: () => count,
    take() {
      const taken = accounts;
      accounts = [];
      return taken;
    },
  };
}

/** The problems, numbered from 1, that no account answered. */
export function unanswered(accounts: WorkAccount[], problems: number): number[] {
  const answered = new Set(accounts.flatMap((account) => account.answers.map((answer) => answer.problem)));
  return Array.from({ length: problems }, (_, index) => index + 1).filter((n) => !answered.has(n));
}

/** The prompt that sends the agent back once for the problems its account left out. */
export function unansweredPrompt(numbers: number[]): string {
  return formatPrompt("regenerate/submit-work-unanswered", { problems: numbers.join(", ") });
}

/** The accounts, for the reviewer: labelled as a claim, the problems they answer named. */
export function describeAccounts(accounts: WorkAccount[], problems?: Array<{ what: string }>): string {
  if (accounts.length === 0) return formatPrompt("regenerate/submit-work-no-account");
  return accounts
    .map((account) =>
      [
        account.summary.trim(),
        ...account.answers.map((answer) => {
          const problem = problems?.[answer.problem - 1];
          return `- problem ${answer.problem}${problem !== undefined ? ` (${problem.what.trim().slice(0, 160)})` : ""}: ${answer.outcome} - ${answer.why.trim()}${answer.files !== undefined && answer.files.length > 0 ? ` [${answer.files.join(", ")}]` : ""}`;
        }),
      ].join("\n"),
    )
    .join("\n\n");
}
