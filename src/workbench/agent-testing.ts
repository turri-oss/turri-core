import { Type } from "typebox";
import { agentTesting } from "../profiles/index.ts";
import { formatPrompt } from "../prompts/index.ts";

// Experimental replacement for script verification. The pulse still owns its budget, review and rollback.
export const testingFields = {
  bugs_found: Type.Integer({
    minimum: 0,
    description: "Distinct bugs found this round, including those fixed. Zero requires a clean full run unless blocked.",
  }),
  testing_blocked: Type.Optional(Type.String({ minLength: 1, description: "Why the entire suite could not be run successfully." })),
};

export interface TestingReport {
  bugs_found: number;
  testing_blocked?: string;
}

export function testingReport(input: Partial<TestingReport>): TestingReport {
  const count = input.bugs_found;
  if (count === undefined || !Number.isSafeInteger(count) || count < 0)
    throw new Error("submit_work requires bugs_found, a non-negative integer for this round.");
  return { bugs_found: count, ...(input.testing_blocked !== undefined && { testing_blocked: input.testing_blocked }) };
}

export function testingPrompt(conformance: boolean): string {
  return formatPrompt("regenerate/agent-testing", { conformance });
}

export function withAgentTesting(task: string, conformance: boolean): string {
  return agentTesting() ? `${task}\n\n${testingPrompt(conformance)}` : task;
}

function testingDecision(report: TestingReport | undefined, stage: (text: string) => void): "pass" | "repeat" | "blocked" {
  if (!report) {
    stage("no testing report - asking the agent to run the full suite");
    return "repeat";
  }
  if (report.testing_blocked !== undefined) {
    stage(`agent testing blocked: ${report.testing_blocked}`);
    return "blocked";
  }
  stage(`agent testing: ${report.bugs_found} bugs reported this round`);
  return report.bugs_found === 0 ? "pass" : "repeat";
}

/** Exactly one decision per handover. Leave rechecking inventories, labels and steers to the surrounding loop. */
export async function agentTestRound(
  agent: { testingReport(): TestingReport | undefined; askAgent(text: string): Promise<string> },
  stage: (text: string) => void,
  conformance: boolean,
  canRepeat: boolean,
) {
  const decision = testingDecision(agent.testingReport(), stage);
  if (decision === "repeat" && canRepeat) await agent.askAgent(testingPrompt(conformance));
  return decision;
}
