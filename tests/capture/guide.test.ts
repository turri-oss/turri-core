import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { compileBrief, personSaid, writeBrief } from "../../src/capture/brief.ts";
import { captureTool } from "../../src/capture/chat.ts";
import { captureAnswer, findCapture } from "../../src/capture/guide.ts";
import { Graph, type GraphEdge, type GraphNode } from "../../src/capture/graph/graph.ts";
import { checkpointLine } from "../../src/capture/graph/steward.ts";
import { newState, saveState } from "../../src/capture/state.ts";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function folder(): string {
  const dir = mkdtempSync(join(tmpdir(), "turri-guide-"));
  dirs.push(dir);
  return dir;
}

const node = (id: string, kind: GraphNode["kind"], fields: Partial<GraphNode> = {}): GraphNode => ({ id, kind, made_by: "test", status: "active", ...fields });
const edge = (kind: GraphEdge["kind"], from: string, to: string, fields: Partial<GraphEdge> = {}): GraphEdge => ({ id: `${kind}:${from}->${to}`, from, to, kind, made_by: "test", status: "active", ...fields });

/** A finished capture of a calculator, its graph as the flow writes it. */
function capturedCalculator(): string {
  const plainDir = join(folder(), "plain");
  const graph = new Graph();
  graph.apply({
    nodes: [
      node("rule:calc:1", "rule", { text: "An invalid argument writes `Error: ...` to standard error and exits 1.", evidence: { path: "calc/cli.py", line: 52, quote: "return 1" }, scope: "calc", part: "calc" }),
      node("concept:calc::Operand:", "concept", { name: ":Operand:", part: "calc", definition: ":Operand: is an integer argument.", code_words: ["args"] }),
      node("feature:add", "feature", { name: "add", about: "command `add`: prints the sum", phase: "written" }),
      node("bhv:calc/cli.py:64", "behaviour", { text: "add prints the sum", visible: "user", evidence: { path: "calc/cli.py", line: 64, quote: "print" } }),
      node("bhv:calc/cli.py:70", "behaviour", { text: "add of nothing prints 0", visible: "user", evidence: { path: "calc/cli.py", line: 70, quote: "0" } }),
      node("spec:calc:add-numbers", "spec", { func_id: "add-numbers", part: "calc" }),
      node("test:ext_tests/add.bats:3", "test", { name: "adds" }),
    ],
    edges: [
      edge("owns", "feature:add", "bhv:calc/cli.py:64"),
      edge("owns", "feature:add", "bhv:calc/cli.py:70"),
      edge("captures", "spec:calc:add-numbers", "bhv:calc/cli.py:64"),
      edge("drops", "feature:add", "bhv:calc/cli.py:70", { why: "nothing relies on it" }),
      edge("from-test", "spec:calc:add-numbers#adds-two", "test:ext_tests/add.bats:3"),
    ],
    ops: [{ op: "create", by: "steward unreached-visible", why: "a user sees the sum", feature: "feature:add", behaviours: ["bhv:calc/cli.py:64"] }],
  });
  graph.write(join(plainDir, ".turri", "capture", "graph"));
  const state = newState(folder());
  state.trials = { calc: { "1": { results: [{ funcId: "add-numbers", scenarioId: "huge", outcome: "untried", ran: "", why: "needs a terminal" }], specs: [], testReqs: [] } } };
  saveState(plainDir, state);
  return plainDir;
}

describe("the brief a capture is given", () => {
  it("is compiled from the codebase's README and AGENTS.md, its docs' titles and what the person said - commands aside", () => {
    const root = folder();
    writeFileSync(join(root, "README.md"), "# Calc\n\nAdds integers.\n");
    writeFileSync(join(root, "AGENTS.md"), "Run the tests with `make test`.\n");
    mkdirSync(join(root, "docs"));
    writeFileSync(join(root, "docs", "usage.md"), "# Using calc\n");
    const said = personSaid([
      { type: "message", message: { role: "user", content: "scripts/ is our release tooling" } },
      { type: "message", message: { role: "assistant", content: [{ type: "text", text: "Noted." }] } },
      { type: "message", message: { role: "user", content: [{ type: "text", text: "/capture" }] } },
    ]);
    const brief = compileBrief(root, said);
    expect(brief).toContain("- scripts/ is our release tooling");
    expect(brief).not.toContain("/capture");
    expect(brief).not.toContain("Noted.");
    expect(brief).toContain("## README.md\n\n# Calc\n\nAdds integers.");
    expect(brief).toContain("## AGENTS.md\n\nRun the tests with `make test`.");
    expect(brief).toContain("- docs/usage.md - Using calc");
    const plainDir = join(root, "plain");
    expect(writeBrief(plainDir, brief)).toBe(join(plainDir, ".turri", "capture", "brief.md"));
  });
});

describe("the chat's guide to a capture", () => {
  it("finds the capture in the chat's folder or its plain/", () => {
    const plainDir = capturedCalculator();
    expect(findCapture(plainDir)).toBe(plainDir);
    expect(findCapture(join(plainDir, ".."))).toBe(plainDir);
    expect(findCapture(folder())).toBeUndefined();
  });

  it("says the rules with the line that decides each, and the glossary", () => {
    const answer = captureAnswer(capturedCalculator(), "rules", undefined);
    expect(answer).toContain("- rule:calc:1: An invalid argument writes `Error: ...` to standard error and exits 1. (calc/cli.py:52; holds in calc)");
    expect(answer).toContain("- :Operand: (calc): :Operand: is an integer argument. - the code says `args`");
  });

  it("answers both ways: where a line of the code went, and which code a functional spec comes from", () => {
    const plainDir = capturedCalculator();
    const line = captureAnswer(plainDir, "line", "calc/cli.py:63");
    expect(line).toContain("bhv:calc/cli.py:64: add prints the sum");
    expect(line).toContain("owned by feature:add");
    expect(line).toContain("captured in add-numbers");
    expect(line).toContain("put there by: create by steward unreached-visible: a user sees the sum");
    const spec = captureAnswer(plainDir, "spec", "add-numbers");
    expect(spec).toContain("- calc/cli.py:64 - add prints the sum (owned by feature:add)");
    expect(spec).toContain("- scenario adds-two recasts test:ext_tests/add.bats:3");
  });

  it("lists a folder's features and one feature whole, with what its writer dropped", () => {
    const plainDir = capturedCalculator();
    expect(captureAnswer(plainDir, "features", "calc")).toContain("- feature:add (written, 2 of 2 behaviours): command `add`: prints the sum");
    expect(captureAnswer(plainDir, "features", "web")).toContain("None.");
    const feature = captureAnswer(plainDir, "feature", "add");
    expect(feature).toContain("- bhv:calc/cli.py:70 (user): add of nothing prints 0 - calc/cli.py:70");
    expect(feature).toContain("- bhv:calc/cli.py:70: nothing relies on it");
  });

  it("leads the review in the order mistakes cost most: rules, what was dropped, scenarios never tried, then the modules", () => {
    const review = captureAnswer(capturedCalculator(), "review", undefined);
    const at = (text: string) => review.indexOf(text);
    expect(at("1. The rules")).toBeLessThan(at("2. What was disputed and dropped"));
    expect(at("2. What was disputed and dropped")).toBeLessThan(at("3. The scenarios no trial tried"));
    expect(at("3. The scenarios no trial tried")).toBeLessThan(at("4. Each module"));
    expect(review).toContain("- bhv:calc/cli.py:70 by feature:add: nothing relies on it");
    expect(review).toContain("- calc:add-numbers, scenario huge: needs a terminal");
  });

  it("tells a running capture's progress from the live status, and is refused nothing it cannot answer", async () => {
    const root = folder();
    const status = { root, started: Date.now() - 65_000, stage: "writers" as const, pipeline: "graph" as const, features: { formed: 4, written: 1 }, work: { done: 0, total: 0 }, agents: [{ label: "writer add", since: 0 }], cost: 0.42 };
    const tool = captureTool({ cwd: root, running: () => ({ root, status }) });
    const text = async (params: Record<string, unknown>) => ((await tool.execute("1", params as never, undefined, undefined, {} as never)) as { content: Array<{ text: string }> }).content[0]!.text;
    expect(await text({})).toMatch(/^Running for 1m 0[45]s, \$0\.42 so far: writers, phase 5 of 7 - 1 of 4 features written, 1 at work\.\nAt work: writer add\./);
    expect(await text({ about: "nonsense" })).toBe("about is one of progress, rules, features, feature, spec, line, steward, review, not nonsense.");
    const idle = captureTool({ cwd: root, running: () => undefined });
    expect(((await idle.execute("1", {} as never, undefined, undefined, {} as never)) as { content: Array<{ text: string }> }).content[0]!.text).toContain("The person starts one with /capture.");
  });
});

describe("a checkpoint in the chat", () => {
  it("says in a line what the steward found and did, or that nothing looked off", () => {
    expect(checkpointLine("A", [])).toBe("checkpoint A: nothing looked off");
    expect(checkpointLine("B", [{ checkpoint: "B", signal: "features-one", item: "feature:a feature:b", fix: "merge", why: "one command to a user", held: true }, { checkpoint: "B", signal: "feature-large", item: "feature:c", held: false }])).toBe(
      "checkpoint B: two features that are one - the steward chose merge: one command to a user; a feature too large - no fix held (still off)",
    );
  });
});
