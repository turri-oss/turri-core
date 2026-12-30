// conformance tests of context:summarize-agents
import assert from "node:assert/strict";
import test from "node:test";
import type { AgentTally } from "../code/src/context/index.ts";
import { loadContext } from "./support/context.ts";

// conformance scenario combine-spending of context:summarize-agents
void test("combine-spending: accumulates turns, compactions, token totals and cost per agent in first-seen order", async () => {
  const { addAgentReport, describeAgents } = await loadContext();

  const tallies: AgentTally[] = [];
  addAgentReport(tallies, {
    label: "writer",
    model: "m",
    turns: 1,
    usage: { input: 700, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0.1 },
  });
  addAgentReport(tallies, {
    label: "reader",
    turns: 1,
  });
  addAgentReport(tallies, {
    label: "writer",
    turns: 1,
    compactions: 1,
    usage: { input: 0, output: 0, cacheRead: 300, cacheWrite: 0, cost: 0.2 },
  });

  assert.deepStrictEqual(describeAgents(tallies), ["writer · 2 turns · 1 compaction · 1.0k tok · $0.30 · m", "reader · 1 turn"]);
});
