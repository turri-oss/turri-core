import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { writeCodebase } from "./fixture.ts";

/**
 * The graph capture end to end with stub agents: each agent's session is a stub that calls its submit tool with what
 * a model might hand over for a small calculator - read from what it was given, as a model reads it - so every step,
 * check, checkpoint and file is run by turri's own code, and no model is called.
 */

type StubTool = { name: string; execute: (id: string, params: unknown) => Promise<unknown> };
type StubSession = { tools: StubTool[]; label: string; asked: string[] };

/** What each agent hands over, by its label - given what it was told. */
function answerFor(label: string, told: string): { tool: string; params: Record<string, unknown> } {
  const quote = (path: string, line: number, text: string) => ({ path, line, quote: text });
  if (label === "capture sort") return { tool: "submit_capture_kinds", params: { rules: [{ glob: "ext_tests", fate: "evidence", why: "the end-to-end tests" }] } };
  if (label.startsWith("capture card ")) {
    return {
      tool: "submit_capture_card",
      params: {
        summary: "the calculator's command line and its sum",
        symbols: [
          { name: "add_command", path: "calc/cli.py", type: "function", lines: "4-7", summary: "runs add", key: false },
          { name: "main", path: "calc/cli.py", type: "function", lines: "9-13", summary: "dispatches", key: false },
          { name: "total", path: "calc/ops.py", type: "function", lines: "1-4", summary: "sums", key: false },
        ],
        states: [],
        behaviours: [
          { id: "b1", text: "add prints the sum of its integers", visible: "user", evidence: quote("calc/cli.py", 6, "print(total(args))"), links: [{ kind: "uses", to: "total", why: "sums", carries: [], evidence: quote("calc/cli.py", 6, "total(args)") }] },
          { id: "b2", text: "anything but add prints the usage", visible: "user", evidence: quote("calc/cli.py", 11, 'print("usage'), links: [] },
          { id: "b3", text: "no numbers is a ValueError", visible: "internal", evidence: quote("calc/ops.py", 3, "raise ValueError"), links: [] },
        ],
        concepts: [{ name: "operand", definition: "an integer argument", code_words: ["args"] }],
        needs: [],
        interface: [{ type: "command", name: "add", path: "calc/cli.py", line: 10, behaviours: ["b1"] }],
        patterns: [],
      },
    };
  }
  if (label.startsWith("capture interface") || label.startsWith("capture check interface")) {
    const entries = [{ kind: "command", name: "add", aliases: [], choices: [], details: [], where: "calc/cli.py:10", also: [] }];
    return label.startsWith("capture check") ? { tool: "submit_capture_reference_checked", params: { entries, excluded: [], changes: [] } } : { tool: "submit_capture_reference", params: { entries, excluded: [] } };
  }
  if (label === "capture overview root") {
    return {
      tool: "submit_capture_overview",
      params: {
        parts: [{
          name: "calc",
          about: "a command-line calculator",
          paths: ["."],
          implementation_reqs: [":Implementation: is Python 3.12, standard library only."],
          test_reqs: [":ConformanceTests: run the program as `python -m calc` with bats."],
          definitions: [{ concept: ":Operand:", text: ":Operand: is an integer argument." }],
          runners: { unit: "custom", conformance: "custom" },
          rules: [{ text: "The usage is printed to standard output.", scope: "calc", evidence: [quote("calc/cli.py", 11, 'print("usage')], instances: [] }],
        }],
        glossary: [{ concept: ":Operand:", part: "calc", code_words: ["args"], from_cards: ["operand"] }],
        left_out: [],
        assumptions: [],
      },
    };
  }
  if (label.startsWith("capture tests ") || label.startsWith("capture docs ")) {
    return { tool: "submit_capture_evidence", params: { tests: label.startsWith("capture tests") ? [{ name: "adds", evidence: quote("ext_tests/add.bats", 1, "@test"), through_public: true, behaviours: ["bhv:calc/cli.py:6"], interface: ["add"] }] : [], docs: [] } };
  }
  if (label === "capture suite") return { tool: "submit_capture_suite", params: { ran: "bats ext_tests", tests: [...told.matchAll(/^- (test:\S+) /gm)].map((match) => ({ test: match[1], outcome: "passed" })) } };
  if (label.startsWith("capture steward")) return { tool: "submit_capture_fix", params: { fix: "create-feature", why: "a user sees the usage", name: "usage", about: "anything but add prints the usage" } };
  if (label.startsWith("capture modules") && label.endsWith(" root")) {
    const names = [...told.matchAll(/^- ([\w-]+@\d+):/gm)].map((match) => match[1]!);
    return { tool: "submit_capture_concerns_merged", params: { modules: ["alpha", "beta"].map((name) => ({ name, concern: name, from: names.filter((candidate) => candidate.startsWith(`${name}@`)) })) } };
  }
  if (label.startsWith("capture modules tree")) {
    const features = [...told.matchAll(/^- (feature:[\w-]+)/gm)].map((match) => match[1]!);
    return { tool: "submit_capture_concerns", params: { modules: [{ name: "alpha", concern: "a", features: features.filter((_, at) => at % 2 === 0) }, { name: "beta", concern: "b", features: features.filter((_, at) => at % 2 === 1) }] } };
  }
  if (label.startsWith("capture modules")) {
    const features = [...told.matchAll(/^- (feature:[\w-]+)/gm)].map((match) => match[1]);
    return { tool: "submit_capture_concerns", params: { modules: [{ name: "calculator", concern: "adding integers, and the usage", features }] } };
  }
  if (label.startsWith("capture writer ") || label.startsWith("capture gap writer ")) {
    const mine = /<your feature (feature:[\w-]+)>([\s\S]*?)<\/your feature/.exec(told)!;
    const behaviours = [...mine[2]!.matchAll(/^- (bhv:\S+)/gm)].map((match) => match[1]);
    const name = mine[1]!.slice("feature:".length);
    return {
      tool: "submit_capture_feature",
      params: {
        functional_specs: [{ func_id: `${name}-it`, text: `The :Operand: ${name} rule.`, captures: behaviours, conformance: [{ scenario_id: "it-works", text: `Running ${name} answers.`, ...(name === "add" ? { from_test: "test:ext_tests/add.bats:1" } : {}) }] }],
        dropped_behaviours: [],
        assumptions: [],
        uncertain: [],
        dropped: [],
      },
    };
  }
  if (label === "capture shaper") return { tool: "submit_capture_shape", params: { ops: [] } };
  if (label.startsWith("capture editor ")) return { tool: "submit_capture_merges", params: { merges: [] } };
  if (label.startsWith("capture readability ")) return { tool: "submit_capture_edits", params: { edits: [] } };
  if (label.startsWith("capture verify ")) return { tool: "submit_capture_corrections", params: { corrections: [] } };
  if (label.startsWith("capture trial ")) {
    const scenarios = [...told.matchAll(/^### ([\w-]+), scenario ([\w-]+) \(/gm)].map((match) => ({ func_id: match[1], scenario_id: match[2], outcome: "held", ran: "python -m calc ... answered as written" }));
    return { tool: "submit_capture_trial", params: { scenarios, functional_specs: [], test_reqs: [] } };
  }
  throw new Error(`no stub answer for ${label}`);
}

vi.mock("../../src/pi.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/pi.ts")>();
  return {
    ...actual,
    createExecutor: vi.fn(async (opts: { customTools: StubTool[]; label?: string }) => ({ tools: opts.customTools, label: opts.label ?? "", asked: [], dispose: () => {} })),
    ask: vi.fn(async (session: StubSession, text: string) => {
      session.asked.push(text);
      const { tool, params } = answerFor(session.label, session.asked.join("\n\n"));
      const found = session.tools.find((candidate) => candidate.name === tool);
      if (found === undefined) throw new Error(`${session.label} has no ${tool}`);
      await found.execute("call", { ...params, finding: "stubbed" });
      return "";
    }),
  };
});

const { runCapture } = await import("../../src/capture/capture.ts");
const { modulesStep } = await import("../../src/capture/graph/modules.ts");
const { Graph } = await import("../../src/capture/graph/graph.ts");
const { TaskStore, pacers } = await import("../../src/capture/graph/tasks.ts");
const { CaptureTracker } = await import("../../src/capture/progress.ts");
const { buildMap } = await import("../../src/capture/map.ts");

const CALC: Record<string, string> = {
  "calc/cli.py": ["import sys", "from calc.ops import total", "", "def add_command(args):", '    """add: print the sum of the integers."""', "    print(total(args))", "    return 0", "", "def main(argv):", '    if not argv or argv[0] != "add":', '        print("usage: calc add <int>...")', "        return 0", "    return add_command(argv[1:])", ""].join("\n"),
  "calc/ops.py": ["def total(args):", "    if not args:", '        raise ValueError("no numbers")', "    return sum(int(a) for a in args)", ""].join("\n"),
  "ext_tests/add.bats": ['@test "adds" {', "  run python -m calc add 1 2", '  [ "$output" = "3" ]', "}", ""].join("\n"),
  "README.md": "# calc\n\nAdds integers.\n",
  "assets/logo.svg": "<svg/>\n",
};

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

/** A testing-script skill's stand-in: it writes the script turri then finds. */
const writeScript = async (request: { plainDir: string; kind: "unit" | "conformance" }) => {
  mkdirSync(join(request.plainDir, "test_scripts"), { recursive: true });
  writeFileSync(join(request.plainDir, "test_scripts", request.kind === "unit" ? "run_unittests_python.sh" : "run_conformance_tests_bats.sh"), "#!/bin/bash\n", { mode: 0o755 });
  return "wrote it";
};

describe("the graph capture, end to end with stub agents", () => {
  it("sorts, cards, settles, forms features, stewards, writes, checks and puts a project on disk that parses", async () => {
    const root = writeCodebase(CALC);
    roots.push(root);
    const lines: string[] = [];
    const result = await runCapture({ root, harnessModel: "anthropic/claude-opus-5-5:medium", progress: (line) => lines.push(line), writeScript });
    const plainDir = join(root, "plain");
    expect(result.failing).toBe(0);
    expect(result.modules).toEqual(["calculator"]);
    expect(result.specs).toBe(2);
    const module = readFileSync(join(plainDir, "calculator.plain"), "utf8");
    expect(module).toContain("# add-it");
    expect(module).toContain("# usage-it");
    expect(existsSync(join(plainDir, "tests", "calculator", "add-it.plain"))).toBe(true);
    // The carried file is in the base folder; the tests and the README are evidence, never copied.
    expect(existsSync(join(plainDir, "assets", "assets", "logo.svg"))).toBe(true);
    expect(existsSync(join(plainDir, "assets", "ext_tests", "add.bats"))).toBe(false);
    // Checkpoint B's steward made a feature of the usage no entry reaches; A found nothing off.
    expect(lines).toContain("checkpoint A: nothing looked off");
    // Every behaviour one owner, every feature in one module, every written feature's behaviours accounted for.
    expect(lines.filter((line) => line.includes("that must hold did not"))).toEqual([]);
    expect(lines.some((line) => line.startsWith("checkpoint B: behaviours a user sees that no entry reaches - the steward chose create-feature"))).toBe(true);
    const report = readFileSync(result.reportFile, "utf8");
    expect(report.indexOf("## What the steward changed")).toBeLessThan(report.indexOf("## What was written"));
    // The scenario recast from the bats test the original passes was held without a trial; the usage's was tried.
    const state = JSON.parse(readFileSync(join(plainDir, ".turri", "capture", "state.json"), "utf8"));
    expect(state.trials.calculator.recast.results).toEqual([{ funcId: "add-it", scenarioId: "it-works", outcome: "held", ran: 'not tried: the original passes its test "adds", which this scenario recasts' }]);
    expect(state.trials.calculator["1"].results.map((result: { funcId: string }) => result.funcId)).toEqual(["usage-it"]);
    // A trial's walls name its own copy of the original: they open its first message, and its system prompt is its step's.
    const { createExecutor, ask } = await import("../../src/pi.ts");
    const trial = vi.mocked(createExecutor).mock.calls.map((call) => call[0] as { label?: string; system?: string }).find((opts) => opts.label?.startsWith("capture trial"));
    expect(trial?.system).toBeUndefined();
    const opened = vi.mocked(ask).mock.calls.find((call) => (call[0] as unknown as StubSession).label.startsWith("capture trial"));
    expect(opened?.[1]).toContain("<sandbox>");
    // Debugging: every task a file of its own, the graph on disk, a fact a task in the ledger.
    const graph = readFileSync(join(plainDir, ".turri", "capture", "graph", "edges.jsonl"), "utf8");
    expect(graph).toContain('"kind":"captures"');
    expect(graph).toContain('"kind":"from-test","made_by":"task:writers/feature:add"');
    expect(existsSync(join(plainDir, ".turri", "capture", "tasks", "cards"))).toBe(true);
  });

  it("stops after a step when asked, and goes on from there reusing every result it has", async () => {
    const root = writeCodebase(CALC);
    roots.push(root);
    const stopped = await runCapture({ root, harnessModel: "anthropic/claude-opus-5-5:medium", until: "features", writeScript });
    expect(stopped.summary).toContain("Stopped after features");
    const { createExecutor } = await import("../../src/pi.ts");
    const before = vi.mocked(createExecutor).mock.calls.length;
    const result = await runCapture({ root, harnessModel: "anthropic/claude-opus-5-5:medium", writeScript });
    expect(result.failing).toBe(0);
    const labels = vi.mocked(createExecutor).mock.calls.slice(before).map((call) => (call[0] as { label?: string }).label ?? "");
    // The card, the overview and the interface were stored: only what comes after the features ran again.
    expect(labels.some((label) => label.startsWith("capture overview"))).toBe(false);
    expect(labels.some((label) => label.startsWith("capture writer"))).toBe(true);
  });
});

describe("the modules of many features", () => {
  it("gathers each group of neighbours into concerns, and a root merges the concerns that are one", async () => {
    const root = writeCodebase(CALC);
    roots.push(root);
    const graph = new Graph();
    const features = Array.from({ length: 45 }, (_, at) => `feature:f${String(at).padStart(2, "0")}`);
    graph.apply({ nodes: features.map((id) => ({ id, kind: "feature" as const, made_by: "test", status: "active" as const, name: id.slice(8), about: id })) });
    const paced = pacers(8, 8);
    const context = { root, plainDir: join(root, "plain"), map: buildMap(root), tracker: new CaptureTracker(root), store: new TaskStore(join(root, "plain")), graph, tiers: { capture: "a/b:high", "capture-analysis": "a/b:low", "capture-exploration": "a/c:low", harness: "a/d" }, pacer: paced.of };
    const plan = await modulesStep(context, "tree", features);
    paced.stop();
    expect(plan.map((module) => module.name).sort()).toEqual(["alpha", "beta"]);
    expect(plan.flatMap((module) => module.features).sort()).toEqual(features);
  });
});
