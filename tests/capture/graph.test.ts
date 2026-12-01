import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildMap } from "../../src/capture/map.ts";
import { cardFragment, cardProblems, definitionsIn, inEdges, type Card } from "../../src/capture/graph/cards.ts";
import { chunkLibrary } from "../../src/capture/graph/library.ts";
import { coverage } from "../../src/capture/graph/coverage.ts";
import { forgetFiles, quoteProblem } from "../../src/capture/graph/evidence-check.ts";
import { checkExpectations } from "../../src/capture/graph/expect.ts";
import { applyOp, exposedInstances, featureEdges, featureFragment, featureOps, ownedBy, proposeFeatures, reach } from "../../src/capture/graph/features.ts";
import { Graph, invariants, type GraphEdge, type GraphNode } from "../../src/capture/graph/graph.ts";
import { buildOrder, modulePlanProblems, orderModules, placeByCalls } from "../../src/capture/graph/modules.ts";
import { chunkFiles, chunkText, globPattern, sortFiles, sortProblems } from "../../src/capture/graph/sort.ts";
import { signalsA, signalsB } from "../../src/capture/graph/steward.ts";
import { relabelCarries } from "../../src/capture/graph/overview.ts";
import { hashOf, Pacer, TaskStore } from "../../src/capture/graph/tasks.ts";
import { behaviourGroups, callsIn, exportEntries } from "../../src/capture/graph/later.ts";
import { importPathsIn, mostSpecs, resubmitted, subjectPathOf, WriterShared } from "../../src/capture/graph/writers.ts";
import { dropEmptied as dropEmptiedForTests, foldSpecs, type AssembledModule } from "../../src/capture/assemble.ts";
import { mergeProblems } from "../../src/capture/checks.ts";
import { newState } from "../../src/capture/state.ts";
import { exportedNames, typescriptInterface } from "../../src/capture/typescript-interface.ts";
import { writeCodebase } from "./fixture.ts";

/** A small command-line calculator: what the graph capture's code steps work on. */
const CALC: Record<string, string> = {
  "calc/cli.py": [
    "import sys", // 1
    "from calc.ops import total", // 2
    "", // 3
    "def add_command(args):", // 4
    '    """add: print the sum of the integers."""', // 5
    "    print(total(args))", // 6
    "    return 0", // 7
    "", // 8
    "def main(argv):", // 9
    '    if not argv or argv[0] != "add":', // 10
    '        print("usage: calc add <int>...")', // 11
    "        return 0", // 12
    "    return add_command(argv[1:])", // 13
    "",
  ].join("\n"),
  "calc/ops.py": ["def total(args):", "    if not args:", '        raise ValueError("no numbers")', "    return sum(int(a) for a in args)", ""].join("\n"),
  "ext_tests/add.bats": ["@test \"adds\" {", "  run python -m calc add 1 2", '  [ "$output" = "3" ]', "}", ""].join("\n"),
  "README.md": "# calc\n\nAdds integers.\n",
  "assets/logo.svg": "<svg/>\n",
};

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
  forgetFiles();
});

function codebase(files: Record<string, string> = CALC): string {
  const root = writeCodebase(files);
  roots.push(root);
  return root;
}

const node = (id: string, kind: GraphNode["kind"], fields: Partial<GraphNode> = {}): GraphNode => ({ id, kind, made_by: "test", status: "active", ...fields });
const edge = (kind: GraphEdge["kind"], from: string, to: string): GraphEdge => ({ id: `${kind}:${from}->${to}`, from, to, kind, made_by: "test", status: "active" });

/** The calculator as a graph: the add command, its option, the usage help, and what they set off. */
function calcGraph(): Graph {
  const graph = new Graph();
  graph.apply({
    nodes: [
      node("entry:command:add", "entry", { name: "add", type: "command" }),
      node("entry:argument:add <int>", "entry", { name: "<int>", type: "argument", command: "add" }),
      node("entry:command:calc", "entry", { name: "calc", type: "command" }),
      node("sym:calc/cli.py#add_command", "symbol", { name: "add_command", file: "calc/cli.py", lines: [4, 7] }),
      node("sym:calc/cli.py#main", "symbol", { name: "main", file: "calc/cli.py", lines: [9, 13] }),
      node("sym:calc/ops.py#total", "symbol", { name: "total", file: "calc/ops.py", lines: [1, 4] }),
      node("bhv:calc/cli.py:6", "behaviour", { text: "add prints the sum", visible: "user", evidence: { path: "calc/cli.py", line: 6, quote: "print(total(args))" } }),
      node("bhv:calc/ops.py:3", "behaviour", { text: "no numbers is an error", visible: "user", evidence: { path: "calc/ops.py", line: 3, quote: "raise ValueError" } }),
      node("bhv:calc/cli.py:11", "behaviour", { text: "anything else prints the usage", visible: "user", evidence: { path: "calc/cli.py", line: 11, quote: "print(" } }),
      node("bhv:calc/cli.py:13", "behaviour", { text: "add runs the add command", visible: "internal", evidence: { path: "calc/cli.py", line: 13, quote: "add_command" } }),
    ],
    edges: [
      edge("exposes", "entry:command:add", "bhv:calc/cli.py:6"),
      edge("exposes", "entry:command:calc", "bhv:calc/cli.py:11"),
      edge("exposes", "entry:command:calc", "bhv:calc/cli.py:13"),
      edge("uses", "bhv:calc/cli.py:6", "sym:calc/ops.py#total"),
      edge("uses", "bhv:calc/cli.py:13", "sym:calc/cli.py#add_command"),
    ],
  });
  graph.apply({ edges: inEdges(graph.all("behaviour"), graph.all("symbol"), "code") });
  return graph;
}

describe("the graph capture's sort, carry and chunk", () => {
  it("reads a glob as a folder, a file or a pattern of names", () => {
    expect(globPattern("ext_tests").test("ext_tests/add.bats")).toBe(true);
    expect(globPattern("ext_tests").test("ext_testsx/add.bats")).toBe(false);
    expect(globPattern("**/*.json").test("a/b/c.json")).toBe(true);
    expect(globPattern("**/*.json").test("c.json")).toBe(true);
    expect(globPattern("docs/*.png").test("docs/images/a.png")).toBe(false);
  });

  it("gives every file the regex's fate, then the last rule that matches it, and refuses a rule that matches nothing", () => {
    const map = buildMap(codebase());
    const sorted = sortFiles(map, [{ glob: "ext_tests", fate: "evidence", why: "the end-to-end tests" }]);
    expect(sorted.fates.get("calc/cli.py")?.fate).toBe("capture");
    expect(sorted.fates.get("ext_tests/add.bats")).toEqual({ fate: "evidence", why: "the end-to-end tests" });
    expect(sorted.fates.get("assets/logo.svg")?.fate).toBe("carry");
    expect(sorted.fates.get("README.md")?.fate).toBe("evidence");
    expect(sortProblems(map, [{ glob: "nowhere", fate: "carry", why: "x" }])).toEqual(["`nowhere` matches no file of the codebase."]);
    expect(sortProblems(map, [{ glob: "calc", fate: "leave-out", why: "x" }])).toContain("No file is left to capture: the source the software runs is `capture`.");
  });

  it("reads a test's fixtures as neither tests nor docs: the files of a data or fixtures folder are not chunked", () => {
    const root = codebase({ ...CALC, "tests/test_cli.py": "def test_add():\n    assert True\n", "tests/data/case.md": "# a fixture\n", "tests/data/case.plain": "x\n", "docs/usage.md": "# Usage\n" });
    const map = buildMap(root);
    const chunks = chunkFiles(map, sortFiles(map, [{ glob: "ext_tests", fate: "evidence", why: "tests" }]), 1000);
    expect(chunks.filter((chunk) => chunk.type !== "source").map((chunk) => `${chunk.type} ${chunk.files.map((file) => file.path).join(",")}`)).toEqual(["test ext_tests/add.bats,tests/test_cli.py", "doc docs/usage.md,README.md"]);
  });

  it("packs source, tests and docs into chunks apart, in path order, a large file in line ranges of its own", () => {
    const root = codebase({ ...CALC, "calc/big.py": Array.from({ length: 50 }, (_, at) => `x${at} = ${at}`).join("\n") });
    const map = buildMap(root);
    const sorted = sortFiles(map, [{ glob: "ext_tests", fate: "evidence", why: "tests" }]);
    const chunks = chunkFiles(map, sorted, 20);
    const source = chunks.filter((chunk) => chunk.type === "source");
    expect(source.map((chunk) => chunk.files.map((file) => `${file.path}:${file.from}-${file.to}`))).toEqual([
      ["calc/big.py:1-17"],
      ["calc/big.py:18-34"],
      ["calc/big.py:35-50"],
      ["calc/cli.py:1-13", "calc/ops.py:1-4"],
    ]);
    expect(chunks.filter((chunk) => chunk.type === "test").map((chunk) => chunk.id)).toEqual(["chunk:test:ext_tests/add.bats"]);
    expect(chunks.filter((chunk) => chunk.type === "doc").map((chunk) => chunk.id)).toEqual(["chunk:doc:README.md"]);
    expect(chunkText(root, source[3]!)).toContain("    6      print(total(args))");
  });
});

describe("the graph capture's cards", () => {
  const chunk = { id: "chunk:source:calc/cli.py", type: "source" as const, files: [{ path: "calc/cli.py", from: 1, to: 14 }, { path: "calc/ops.py", from: 1, to: 5 }], lines: 19 };
  const card = (over: Partial<Card> = {}): Omit<Card, "chunk"> => ({
    summary: "the calculator",
    symbols: [
      { name: "add_command", path: "calc/cli.py", type: "function", from: 4, to: 7, summary: "", key: false },
      { name: "main", path: "calc/cli.py", type: "function", from: 9, to: 13, summary: "", key: false },
      { name: "total", path: "calc/ops.py", type: "function", from: 1, to: 4, summary: "", key: false },
    ],
    states: [],
    behaviours: [{ id: "b1", text: "add prints the sum", visible: "user", evidence: { path: "calc/cli.py", line: 6, quote: "print(total(args))" }, links: [{ kind: "uses", to: "total", why: "", carries: [], evidence: { path: "calc/cli.py", line: 6, quote: "total(args)" } }] }],
    concepts: [],
    needs: [],
    interface: [{ type: "command", name: "calc add", path: "calc/cli.py", line: 10, behaviours: ["b1"] }],
    patterns: [],
    ...over,
  });

  it("holds a card whose every quote is at its line, and whose links point at its own symbols", () => {
    const root = codebase();
    expect(cardProblems(root, buildMap(root), chunk, card())).toEqual([]);
  });

  it("sends back a quote not at its line, a link to nothing on the card, and a definition of the chunk the card leaves out", () => {
    const root = codebase();
    const problems = cardProblems(root, buildMap(root), chunk, card({
      symbols: card().symbols.filter((symbol) => symbol.name !== "total"),
      behaviours: [{ id: "b1", text: "x", visible: "user", evidence: { path: "calc/cli.py", line: 2, quote: "print(total(args))" }, links: [{ kind: "uses", to: "nothing", why: "", carries: [], evidence: { path: "calc/cli.py", line: 6, quote: "total" } }] }],
    }));
    expect(problems.some((problem) => problem.startsWith("Behaviour b1: `print(total(args))` is not at calc/cli.py:2"))).toBe(true);
    expect(problems.some((problem) => problem.includes("`nothing`: that is no symbol or state on your card"))).toBe(true);
    expect(problems.some((problem) => problem.includes("`total` (calc/ops.py:1), which your card does not list"))).toBe(true);
  });

  it("finds the library's public names a chunk defines, each at its line, a method with its class", () => {
    const root = codebase();
    const api = ["- `module calc.ops`", "- `calc.cli.main(argv)`", "- `calc.ops.total(args)`", "- `class calc.ops.Missing`", "- `calc.ops.Missing.value(self) -> int`", "- `other.thing()`"].join("\n");
    expect(chunkLibrary(root, api, chunk)).toEqual([
      { name: "calc.cli.main", row: "calc.cli.main(argv)", path: "calc/cli.py", line: 9 },
      { name: "calc.ops.total", row: "calc.ops.total(args)", path: "calc/ops.py", line: 1 },
    ]);
    expect(chunkLibrary(root, api, { ...chunk, files: [{ path: "calc/cli.py", from: 1, to: 8 }] })).toEqual([]);
    expect(chunkLibrary(root, undefined, chunk)).toEqual([]);
  });

  it("sends a card back until each public name its chunk defines is an export, by its import path", () => {
    const root = codebase();
    const library = [{ name: "calc.ops.total", row: "calc.ops.total(args)", path: "calc/ops.py", line: 1 }];
    expect(cardProblems(root, buildMap(root), chunk, card(), library)).toEqual([
      "The library's clients import `calc.ops.total` (calc/ops.py:1) from your chunk, which your card's interface does not list: put each there as an export, by that import path, with its signature and the behaviours calling it makes happen.",
    ]);
    const exported = card({ interface: [...card().interface, { type: "export", name: "calc.ops.total", path: "calc/ops.py", line: 1, behaviours: ["b1"], signature: "(args)" }] });
    expect(cardProblems(root, buildMap(root), chunk, exported, library)).toEqual([]);
  });

  it("finds a chunk's public top-level definitions by its language", () => {
    const root = codebase();
    expect(definitionsIn(root, chunk).map((item) => item.name)).toEqual(["add_command", "main", "total"]);
  });

  it("makes the card's nodes and edges, and code puts each behaviour in the innermost symbol that holds it", () => {
    const root = codebase();
    const fragment = cardFragment({ ...card(), chunk: chunk.id }, chunk, "task", buildMap(root));
    const graph = new Graph();
    graph.apply(fragment);
    graph.apply({ edges: inEdges(graph.all("behaviour"), graph.all("symbol"), "code") });
    expect(graph.out("bhv:calc/cli.py:6").map((item) => `${item.kind} ${item.to}`).sort()).toEqual(["in sym:calc/cli.py#add_command", "uses sym:calc/ops.py#total"]);
  });

  it("checks a quote within a couple of lines of where it is cited, its whitespace aside", () => {
    const root = codebase();
    expect(quoteProblem(root, { path: "calc/cli.py", line: 5, quote: "print(total(args))" })).toBeUndefined();
    expect(quoteProblem(root, { path: "calc/cli.py", line: 12, quote: "print(total(args))" })).toContain("is not at calc/cli.py:12");
    expect(quoteProblem(root, { path: "nope.py", line: 1, quote: "x" })).toBe("nope.py is not a file of the codebase");
  });
});

describe("the graph capture's features", () => {
  it("follows the effect edges from an entry: exposes, uses into the symbol's behaviours, writers to readers - never back", () => {
    const graph = calcGraph();
    // add prints the sum by total, which holds the error: both are what add sets off.
    expect([...reach(graph, "entry:command:add")].sort()).toEqual(["bhv:calc/cli.py:6", "bhv:calc/ops.py:3"]);
    expect([...reach(graph, "entry:command:calc")].sort()).toEqual(["bhv:calc/cli.py:11", "bhv:calc/cli.py:13", "bhv:calc/cli.py:6", "bhv:calc/ops.py:3"]);
    graph.apply({
      nodes: [node("state:config:key", "state", { name: "key" }), node("bhv:w", "behaviour", { text: "writes" }), node("bhv:r", "behaviour", { text: "reads" }), node("entry:w", "entry", { name: "w" })],
      edges: [edge("writes", "bhv:w", "state:config:key"), edge("reads", "bhv:r", "state:config:key"), edge("exposes", "entry:w", "bhv:w")],
    });
    expect([...reach(graph, "entry:w")].sort()).toEqual(["bhv:r", "bhv:w"]);
    expect([...reach(graph, "bhv:r")]).toEqual(["bhv:r"]);
  });

  it("joins an argument that reaches nothing to its command, leaves the whole program what nothing narrower reaches, and gives a behaviour several features reach a feature of its own", () => {
    const graph = calcGraph();
    graph.apply({
      nodes: [node("entry:command:sum", "entry", { name: "sum", type: "command" }), node("bhv:calc/ops.py:4", "behaviour", { text: "sum prints the total", visible: "user" })],
      edges: [edge("exposes", "entry:command:sum", "bhv:calc/ops.py:3"), edge("exposes", "entry:command:sum", "bhv:calc/ops.py:4")],
    });
    const { features, unreached } = proposeFeatures(graph);
    const add = features.find((feature) => feature.entries.includes("entry:command:add"))!;
    expect(add.entries).toContain("entry:argument:add <int>");
    expect(add.behaviours).toEqual(["bhv:calc/cli.py:6"]);
    expect(features.find((feature) => feature.entries.includes("entry:command:calc"))!.behaviours.sort()).toEqual(["bhv:calc/cli.py:11", "bhv:calc/cli.py:13"]);
    const shared = features.find((feature) => feature.entries.length === 0)!;
    expect(shared.behaviours).toEqual(["bhv:calc/ops.py:3"]);
    expect(shared.why).toContain("reached from 2 features");
    expect(unreached).toEqual([]);
  });

  it("makes one feature of a command and its options, and one of an option several commands take, with its config key", () => {
    const graph = calcGraph();
    graph.apply({
      nodes: [
        node("entry:option:add --quiet", "entry", { name: "--quiet", type: "option", command: "add" }),
        node("entry:option:add --base", "entry", { name: "--base", type: "option", command: "add" }),
        node("entry:option:calc --base", "entry", { name: "--base", type: "option", command: "calc" }),
        node("entry:other:base", "entry", { name: "base", type: "other" }),
      ],
    });
    const { features } = proposeFeatures(graph);
    expect(features.find((feature) => feature.entries.includes("entry:command:add"))!.entries.sort()).toEqual(["entry:argument:add <int>", "entry:command:add", "entry:option:add --quiet"]);
    expect(features.find((feature) => feature.entries.includes("entry:other:base"))!.entries.sort()).toEqual(["entry:option:add --base", "entry:option:calc --base", "entry:other:base"]);
  });

  it("makes one feature of an option several commands take when it sets off the same", () => {
    const graph = calcGraph();
    graph.apply({
      nodes: [node("entry:option:add --verbose", "entry", { name: "--verbose", type: "option", command: "add" }), node("entry:option:calc --verbose", "entry", { name: "--verbose", type: "option", command: "calc" }), node("state:env:VERBOSE", "state", { name: "VERBOSE" }), node("bhv:v", "behaviour", { text: "verbose prints more", visible: "user" })],
      edges: [edge("names", "entry:option:add --verbose", "state:env:VERBOSE"), edge("names", "entry:option:calc --verbose", "state:env:VERBOSE"), edge("reads", "bhv:v", "state:env:VERBOSE")],
    });
    const verbose = proposeFeatures(graph).features.filter((feature) => feature.entries.some((entry) => entry.endsWith("--verbose")));
    expect(verbose.map((feature) => feature.entries.sort())).toEqual([["entry:option:add --verbose", "entry:option:calc --verbose"]]);
  });

  it("gives every behaviour one owner, and refuses an operation that would leave one with none", () => {
    const graph = calcGraph();
    graph.apply(featureFragment(graph, proposeFeatures(graph), "code"));
    expect(invariants(graph, { owners: true })).toEqual([]);
    const [first, second] = graph.all("feature");
    expect(applyOp(graph, featureOps.merge(graph, first!.id, second!.id, "test", "one to a user"))).toEqual([]);
    expect(graph.node(first!.id)).toBeUndefined();
    expect(graph.nodes.get(first!.id)?.why).toContain("merged into");
    expect(graph.ops.at(-1)).toMatchObject({ op: "merge", by: "test", why: "one to a user" });
    const owner = graph.all("feature")[0]!;
    const broken = applyOp(graph, { edges: graph.out(owner.id, "owns").slice(0, 1).map((item) => ({ ...item, status: "removed" as const })) });
    expect(broken[0]).toContain("has no owner");
    expect(invariants(graph, { owners: true })).toEqual([]);
  });

  it("takes back a rule's case that an entry makes happen directly: its feature's, with why", () => {
    const graph = calcGraph();
    graph.apply({ nodes: [node("rule:calc:1", "rule", { text: "output ends with a newline" })], edges: [edge("instance", "rule:calc:1", "bhv:calc/cli.py:6"), edge("instance", "rule:calc:1", "bhv:calc/ops.py:3")] });
    graph.apply(exposedInstances(graph));
    expect(graph.out("rule:calc:1", "instance").map((item) => item.to)).toEqual(["bhv:calc/ops.py:3"]);
    expect(graph.ops.at(-1)).toMatchObject({ op: "move", by: "code", behaviours: ["bhv:calc/cli.py:6"] });
    const { features } = proposeFeatures(graph);
    expect(features.find((feature) => feature.entries.includes("entry:command:add"))!.behaviours).toEqual(["bhv:calc/cli.py:6"]);
  });

  it("attaches an exception class to the feature whose code raises it, never a feature of its own", () => {
    const graph = calcGraph();
    graph.apply({
      nodes: [
        node("sym:calc/errors.py#NoNumbers", "symbol", { name: "NoNumbers", file: "calc/errors.py", lines: [1, 2] }),
        node("entry:export:calc.errors.NoNumbers", "entry", { name: "calc.errors.NoNumbers", type: "export", signature: "class NoNumbers(ValueError)", where: "calc/errors.py:1" }),
      ],
      edges: [edge("names", "entry:export:calc.errors.NoNumbers", "sym:calc/errors.py#NoNumbers"), edge("uses", "bhv:calc/cli.py:6", "sym:calc/errors.py#NoNumbers")],
    });
    const proposal = proposeFeatures(graph);
    expect(proposal.features.some((feature) => feature.entries.includes("entry:export:calc.errors.NoNumbers"))).toBe(false);
    const add = proposal.features.find((feature) => feature.entries.includes("entry:command:add"))!;
    expect(add.attached).toEqual(["entry:export:calc.errors.NoNumbers"]);
    graph.apply(featureFragment(graph, proposal, "code"));
    expect(graph.into(add.id, "attaches").map((item) => item.from)).toEqual(["entry:export:calc.errors.NoNumbers"]);
    expect(invariants(graph, { owners: true })).toEqual([]);
  });

  it("gives a command that owns no behaviour no feature of its own: it joins the feature that owns the code where it is defined", () => {
    const graph = calcGraph();
    graph.apply({ nodes: [node("entry:command:multiply", "entry", { name: "multiply", type: "command", where: "calc/cli.py:12" })] });
    const { features } = proposeFeatures(graph);
    expect(features.some((feature) => feature.entries.length === 1 && feature.entries[0] === "entry:command:multiply")).toBe(false);
    // calc/cli.py:11 - the usage - is the nearest behaviour: the whole program's feature holds it.
    expect(features.find((feature) => feature.entries.includes("entry:command:calc"))!.entries).toContain("entry:command:multiply");
  });

  it("attaches a constant to the feature that uses it, whatever the cards linked to it", () => {
    const graph = calcGraph();
    graph.apply({
      nodes: [node("sym:calc/cli.py#HELP", "symbol", { name: "HELP", file: "calc/cli.py", lines: [1, 1] }), node("entry:export:calc.cli.HELP", "entry", { name: "calc.cli.HELP", type: "export", where: "calc/cli.py:1" })],
      edges: [edge("names", "entry:export:calc.cli.HELP", "sym:calc/cli.py#HELP"), edge("exposes", "entry:export:calc.cli.HELP", "bhv:calc/cli.py:11"), edge("uses", "bhv:calc/cli.py:11", "sym:calc/cli.py#HELP")],
    });
    const { features } = proposeFeatures(graph);
    expect(features.some((feature) => feature.entries.includes("entry:export:calc.cli.HELP"))).toBe(false);
    expect(features.find((feature) => feature.entries.includes("entry:command:calc"))!.attached).toEqual(["entry:export:calc.cli.HELP"]);
  });

  it("never joins a library's export to another package's, however much of it that one reaches", () => {
    const graph = new Graph();
    graph.apply({
      nodes: [
        node("entry:export:calc_cli.cli.main", "entry", { name: "calc_cli.cli.main", type: "export", signature: "(argv)" }),
        node("entry:export:calc_lib.sum", "entry", { name: "calc_lib.sum", type: "export", signature: "(*numbers)" }),
        node("entry:export:calc_cli.cli.parse_integers", "entry", { name: "calc_cli.cli.parse_integers", type: "export", signature: "(args)" }),
        node("bhv:main", "behaviour", { text: "runs", visible: "user" }),
        node("bhv:sum", "behaviour", { text: "sums", visible: "user" }),
        node("bhv:parse", "behaviour", { text: "parses", visible: "user" }),
      ],
      edges: [edge("exposes", "entry:export:calc_cli.cli.main", "bhv:main"), edge("exposes", "entry:export:calc_cli.cli.main", "bhv:sum"), edge("exposes", "entry:export:calc_cli.cli.main", "bhv:parse"), edge("exposes", "entry:export:calc_lib.sum", "bhv:sum"), edge("exposes", "entry:export:calc_cli.cli.parse_integers", "bhv:parse")],
    });
    const { features } = proposeFeatures(graph);
    expect(features.find((feature) => feature.entries.includes("entry:export:calc_cli.cli.main"))!.entries.sort()).toEqual(["entry:export:calc_cli.cli.main", "entry:export:calc_cli.cli.parse_integers"]);
    expect(features.find((feature) => feature.entries.includes("entry:export:calc_lib.sum"))!.behaviours).toEqual(["bhv:sum"]);
  });

  it("makes one entry of a name and its re-export, named where it is defined, the other import path its alias", () => {
    const graph = new Graph();
    graph.apply({ nodes: [node("sym:pkg/core.py#parse", "symbol", { name: "parse", file: "pkg/core.py", lines: [3, 9] }), node("bhv:pkg/core.py:5", "behaviour", { text: "parses", visible: "user", evidence: { path: "pkg/core.py", line: 5, quote: "x" } })] });
    const card = (chunk: string, lead: Card["interface"][number], behaviours: Card["behaviours"] = []): Card => ({ chunk, summary: "", symbols: [], states: [], behaviours, concepts: [], needs: [], interface: [lead], patterns: [] });
    const fragment = exportEntries(
      [
        card("chunk:source:pkg/__init__.py", { type: "export", name: "pkg.parse", path: "pkg/__init__.py", line: 1, behaviours: [] }),
        card("chunk:source:pkg/core.py", { type: "export", name: "pkg.core.parse", path: "pkg/core.py", line: 3, behaviours: ["b1"], signature: "(text: str) -> dict" }, [{ id: "b1", text: "parses", visible: "user", evidence: { path: "pkg/core.py", line: 5, quote: "x" }, links: [] }]),
      ],
      graph,
    );
    expect(fragment.nodes?.map((item) => [item.id, item.aliases, item.signature])).toEqual([["entry:export:pkg.core.parse", ["pkg.parse"], "(text: str) -> dict"]]);
    expect(fragment.edges?.map((item) => `${item.kind} ${item.to}`).sort()).toEqual(["exposes bhv:pkg/core.py:5", "names sym:pkg/core.py#parse"]);
  });

  it("says a feature builds on another when a behaviour it owns uses code another owns", () => {
    const graph = calcGraph();
    graph.apply({ nodes: [node("feature:a", "feature"), node("feature:b", "feature")], edges: [edge("owns", "feature:a", "bhv:calc/cli.py:13"), edge("owns", "feature:b", "bhv:calc/cli.py:6")] });
    expect(featureEdges(graph).map((item) => `${item.from} ${item.to}`)).toEqual(["feature:a feature:b"]);
  });
});

describe("the graph capture's glossary", () => {
  it("relabels what each edge carries with the glossary's concept, the cards' words and the code's alike", () => {
    const graph = calcGraph();
    graph.apply({ edges: [{ ...edge("uses", "bhv:calc/cli.py:6", "sym:calc/ops.py#total"), carries: ["operand", "args", "the sum"] }] });
    const relabelled = relabelCarries(graph, [{ concept: ":Operand:", part: "calc", codeWords: ["args"], fromCards: ["operand"] }]);
    expect(relabelled.map((item) => item.carries)).toEqual([[":Operand:", "the sum"]]);
  });
});

describe("the glossary the writers share", () => {
  it("refuses a second concept for an operation of the library another names already, by either import path", () => {
    const shared = new WriterShared();
    shared.importPaths.set("calc_lib.sum", "calc_lib.ops.sum");
    shared.importPaths.set("calc_lib.ops.sum", "calc_lib.ops.sum");
    shared.glossary.set("calc", []);
    expect(shared.propose("calc", { concept: ":SumOperation:", text: ":SumOperation: is the operation `calc_lib.sum(*numbers: int) -> int` of the library; it answers the sum." }, "a")).toContain("Added");
    expect(shared.propose("calc", { concept: ":CalcSum:", text: ":CalcSum: is the operation `calc_lib.ops.sum(*numbers: int) -> int` of the library." }, "b")).toContain(":SumOperation: is that already");
    // A concept that only mentions the operation - the record it returns - is no reason to refuse the operation's own.
    shared.importPaths.set("calc_lib.ops.total", "calc_lib.ops.total");
    shared.importPaths.set("calc_lib.ops.Total", "calc_lib.ops.Total");
    expect(shared.propose("calc", { concept: ":Total:", text: ":Total: is the record `calc_lib.ops.Total` that `calc_lib.ops.total` returns." }, "c")).toContain("Added");
    expect(shared.propose("calc", { concept: ":TotalOperation:", text: ":TotalOperation: is the operation `calc_lib.ops.total(*numbers: int) -> Total` of the library." }, "d")).toContain("Added");
    // A dotted name that is not the library's is no reason to refuse.
    expect(shared.propose("calc", { concept: ":Report:", text: ":Report: is what `json.dumps` writes." }, "e")).toContain("Added");
    expect(importPathsIn("`a.b.c(x)` and `d.e` but not f.g")).toEqual(["a.b.c", "d.e"]);
    expect(subjectPathOf(":X: is the exception class `pkg.errors.Bad` raised when ...")).toBe("pkg.errors.Bad");
    expect(subjectPathOf(":X: is what `pkg.f` returns.")).toBeUndefined();
  });

  it("refuses a concept whose definition closes a circle with the glossary", () => {
    const shared = new WriterShared();
    shared.glossary.set("p", [{ concept: ":Result:", text: ":Result: is the record answered by :Parse:." }]);
    expect(shared.propose("p", { concept: ":Parse:", text: ":Parse: is the operation that answers a :Result:." }, "a")).toContain("use each other in a circle");
  });
});

describe("how many functional specs a feature is written as", () => {
  it("allows one per capability a caller invokes - a command, an operation - else one per four behaviours, at least one", () => {
    const graph = new Graph();
    graph.apply({
      nodes: [
        node("feature:cli", "feature"),
        node("entry:command:add", "entry", { name: "add", type: "command" }),
        node("entry:command:multiply", "entry", { name: "multiply", type: "command" }),
        node("entry:argument:add <int>", "entry", { name: "<int>", type: "argument" }),
        node("entry:export:calc_cli.cli.main", "entry", { name: "calc_cli.cli.main", type: "export", signature: "(argv) -> int" }),
        node("entry:export:calc_cli.cli.HELP_TEXT", "entry", { name: "calc_cli.cli.HELP_TEXT", type: "export" }),
      ],
      edges: ["entry:command:add", "entry:command:multiply", "entry:argument:add <int>", "entry:export:calc_cli.cli.main", "entry:export:calc_cli.cli.HELP_TEXT"].map((id) => edge("seeds", id, "feature:cli")),
    });
    expect(mostSpecs(graph, "feature:cli", 5)).toBe(3);
    expect(mostSpecs(graph, "feature:shared", 9)).toBe(3);
    expect(mostSpecs(graph, "feature:shared", 0)).toBe(1);
  });
});

describe("the editor's folds", () => {
  const module = (): AssembledModule => ({
    name: "cli",
    part: "calc",
    about: "",
    shared: "calc-shared",
    definitions: [],
    features: [
      { key: "a", title: "", specs: [{ funcId: "add-command", text: "add sums.", conformance: [{ id: "sums", text: "1 2 gives 3" }], acceptance: [] }] },
      { key: "b", title: "", specs: [{ funcId: "add-no-arguments", text: "add refuses none.", conformance: [], acceptance: [{ id: "none", text: "nothing gives an error" }] }, { funcId: "cli-add", text: "main add sums.", conformance: [{ id: "sums", text: "main 1 2 gives 3" }], acceptance: [] }] },
    ],
  });

  it("folds functional specs into one, their scenarios moved whole and renumbered where taken, the kept one's text the fold's", () => {
    const folded = module();
    foldSpecs([folded], { into: "add-command", from: ["add-no-arguments", "cli-add"], text: "add sums; with none it refuses.", why: "cases of add" });
    const specs = folded.features.flatMap((feature) => feature.specs);
    expect(specs.map((spec) => spec.funcId)).toEqual(["add-command"]);
    expect(specs[0]!.text).toBe("add sums; with none it refuses.");
    expect(specs[0]!.conformance.map((scenario) => scenario.id)).toEqual(["sums", "sums-2"]);
    expect(specs[0]!.acceptance.map((scenario) => scenario.id)).toEqual(["none"]);
  });

  it("refuses a fold of a func-id the module lacks, one folded twice, one that folds nothing, and a text with an undefined concept", () => {
    const ids = new Set(["add-command", "add-no-arguments", "cli-add"]);
    expect(mergeProblems([{ into: "add-command", from: ["add-no-arguments"], text: "add sums.", why: "" }], ids, new Set())).toEqual([]);
    const problems = mergeProblems(
      [
        { into: "add-command", from: ["nope"], text: "add sums a :Total:.", why: "" },
        { into: "cli-add", from: [], text: "x", why: "" },
        { into: "add-no-arguments", from: ["add-command"], text: "y", why: "" },
      ],
      ids,
      new Set(),
    ).join("\n");
    expect(problems).toContain("There is no functional spec nope in the module.");
    expect(problems).toContain(":Total:");
    expect(problems).toContain("The fold into cli-add folds nothing in");
    expect(problems).toContain("add-command is in two folds");
    // Kept where all it says can be built: the one in the module built last.
    const order = new Map([["add-command", 0], ["add-no-arguments", 1], ["cli-add", 1]]);
    expect(mergeProblems([{ into: "add-command", from: ["cli-add"], text: "add sums.", why: "" }], ids, new Set(), order)).toEqual(["add-command is built before cli-add: keep the one built last - its module comes later - and fold the others into it."]);
    expect(mergeProblems([{ into: "cli-add", from: ["add-command"], text: "add sums.", why: "" }], ids, new Set(), order)).toEqual([]);
  });

  it("takes a module the folds emptied out of the chain, its definitions to the module after it", () => {
    const state = newState("/tmp/x");
    expect(state.merges).toBeUndefined();
    const modules: AssembledModule[] = [
      { name: "lib", part: "calc", about: "", shared: "calc-shared", definitions: [], features: [{ key: "l", title: "", specs: [{ funcId: "sum", text: "sums.", conformance: [], acceptance: [] }] }] },
      { name: "parsing", part: "calc", about: "", shared: "calc-shared", requires: "lib", definitions: [{ concept: ":Integer:", text: ":Integer: is a whole number." }], features: [{ key: "p", title: "", specs: [{ funcId: "is-valid-integer", text: "checks.", conformance: [], acceptance: [] }] }] },
      { name: "cli", part: "calc", about: "", shared: "calc-shared", requires: "parsing", definitions: [], features: [{ key: "c", title: "", specs: [{ funcId: "main", text: "runs.", conformance: [], acceptance: [] }] }] },
    ];
    foldSpecs(modules, { into: "main", from: ["is-valid-integer"], text: "runs, each :Integer: checked.", why: "a helper" });
    dropEmptiedForTests(modules, "calc");
    expect(modules.map((module) => [module.name, module.requires])).toEqual([["lib", undefined], ["cli", "lib"]]);
    expect(modules[1]!.definitions.map((definition) => definition.concept)).toEqual([":Integer:"]);
  });

  it("folds across a part's modules", () => {
    const first = module();
    const second: AssembledModule = { ...module(), name: "lib", features: [{ key: "c", title: "", specs: [{ funcId: "lib-sum", text: "sum sums.", conformance: [{ id: "sums", text: "sum(1, 2) is 3" }], acceptance: [] }] }] };
    foldSpecs([second, first], { into: "add-command", from: ["lib-sum"], text: "add sums, by sum.", why: "" });
    expect(second.features[0]!.specs).toEqual([]);
    expect(first.features[0]!.specs[0]!.conformance.map((scenario) => scenario.id)).toEqual(["sums", "sums-2"]);
  });
});

describe("a writer's record sent again", () => {
  const spec = (id: string, text: string) => ({ func_id: id, text, captures: [`bhv:${id}`] });
  const last = { functional_specs: [spec("add", "Adds."), spec("sub", "Subtracts."), spec("mul", "Multiplies.")], dropped_behaviours: [{ behaviour: "bhv:x", why: "dead" }], assumptions: ["a"], uncertain: [], dropped: [] };

  it("lays the functional specs it sends over the last record's, keeping those named unchanged in their order", () => {
    const again = resubmitted(last, { unchanged: ["add", "mul"], functional_specs: [spec("sub", "Subtracts two."), spec("neg", "Negates.")], dropped_behaviours: [], assumptions: [], uncertain: [], dropped: [] });
    expect((again.functional_specs as Array<{ func_id: string; text: string }>).map((item) => `${item.func_id}: ${item.text}`)).toEqual(["add: Adds.", "sub: Subtracts two.", "mul: Multiplies.", "neg: Negates."]);
    expect(again.dropped_behaviours).toEqual(last.dropped_behaviours);
    expect(again.assumptions).toEqual(["a"]);
    expect(again).not.toHaveProperty("unchanged");
  });

  it("drops a functional spec neither sent nor named unchanged, and takes a whole record as it is", () => {
    const renamed = resubmitted(last, { unchanged: ["add"], functional_specs: [spec("subtract", "Subtracts.")], dropped_behaviours: [], assumptions: [], uncertain: [], dropped: [] });
    expect((renamed.functional_specs as Array<{ func_id: string }>).map((item) => item.func_id)).toEqual(["add", "subtract"]);
    const whole = { functional_specs: [spec("add", "Adds.")], dropped_behaviours: [], assumptions: [], uncertain: [], dropped: [] };
    expect(resubmitted(last, whole)).toEqual(whole);
    expect(resubmitted(undefined, { ...whole, unchanged: ["sub"] })).toEqual(whole);
  });
});

describe("the graph capture's modules", () => {
  it("orders features after what they build on, a circle kept together, and modules after the modules they need", () => {
    const graph = new Graph();
    graph.apply({
      nodes: ["a", "b", "c", "d"].map((name) => node(`feature:${name}`, "feature")),
      edges: [edge("builds-on", "feature:a", "feature:b"), edge("builds-on", "feature:b", "feature:a"), edge("builds-on", "feature:c", "feature:a"), edge("builds-on", "feature:d", "feature:c")],
    });
    const cycles = buildOrder(graph, ["feature:d", "feature:c", "feature:a", "feature:b"]);
    expect(cycles).toEqual([["feature:a", "feature:b"], ["feature:c"], ["feature:d"]]);
    expect(modulePlanProblems([{ name: "x", concern: "", features: ["feature:a", "feature:c", "feature:d"] }, { name: "y", concern: "", features: ["feature:b"] }], ["feature:a", "feature:b", "feature:c", "feature:d"], cycles, new Set())).toEqual([
      "feature:a, feature:b need each other: put them in one module.",
    ]);
    const ordered = orderModules(graph, [{ name: "late", concern: "", features: ["feature:d"] }, { name: "early", concern: "", features: ["feature:a", "feature:b", "feature:c"] }]);
    expect(ordered.map((module) => module.name)).toEqual(["early", "late"]);
  });

  it("orders modules by the code's own imports where no feature builds on another, and keeps the plan's order where neither decides", () => {
    const graph = new Graph();
    graph.apply({
      nodes: [
        ...["cli", "parse", "errors", "docs"].map((name) => node(`feature:${name}`, "feature")),
        node("bhv:cli.py:1", "behaviour", { evidence: { path: "app/cli.py", line: 1, quote: "" } }),
        node("bhv:parse.py:1", "behaviour", { evidence: { path: "app/parse.py", line: 1, quote: "" } }),
        node("bhv:errors.py:1", "behaviour", { evidence: { path: "app/errors.py", line: 1, quote: "" } }),
        node("bhv:docs.py:1", "behaviour", { evidence: { path: "app/docs.py", line: 1, quote: "" } }),
      ],
      edges: [edge("owns", "feature:cli", "bhv:cli.py:1"), edge("owns", "feature:parse", "bhv:parse.py:1"), edge("owns", "feature:errors", "bhv:errors.py:1"), edge("owns", "feature:docs", "bhv:docs.py:1")],
    });
    const map = { root: "/", files: [
      { path: "app/cli.py", kind: "source" as const, lines: 1, surfaces: [], imports: ["app/parse.py", "app/errors.py"] },
      { path: "app/parse.py", kind: "source" as const, lines: 1, surfaces: [], imports: ["app/errors.py"] },
      { path: "app/errors.py", kind: "source" as const, lines: 1, surfaces: [], imports: [] },
      { path: "app/docs.py", kind: "source" as const, lines: 1, surfaces: [], imports: [] },
    ] };
    // The agent listed the command line first: the imports put it last; docs, which nothing decides, keeps its place.
    const plan = ["cli", "docs", "parse", "errors"].map((name) => ({ name, concern: "", features: [`feature:${name}`] }));
    expect(orderModules(graph, plan, map).map((module) => module.name)).toEqual(["docs", "errors", "parse", "cli"]);
  });

  it("moves a feature whose ***plain calls what a later module builds up to that module, and what builds on it with it", () => {
    const plan = [
      { name: "errors", concern: "", features: ["feature:frid-error", "feature:base"] },
      { name: "parsing", concern: "", features: ["feature:frids"] },
      { name: "cli", concern: "", features: ["feature:check"] },
    ];
    const provides = new Map([["get_frids_range", "feature:frids"], ["plain-parser check", "feature:check"]]);
    const calls = (feature: string) => (feature === "feature:frid-error" ? ["get_frids_range"] : []);
    const buildsOn = (feature: string) => (feature === "feature:base" ? ["feature:frid-error"] : []);
    const placed = placeByCalls(plan, provides, calls, buildsOn);
    expect(placed.plan.map((module) => [module.name, module.features])).toEqual([["parsing", ["feature:frids", "feature:frid-error", "feature:base"]], ["cli", ["feature:check"]]]);
    expect(placed.moves).toEqual([
      { feature: "feature:frid-error", from: "errors", to: "parsing", because: ["`get_frids_range`"] },
      { feature: "feature:base", from: "errors", to: "parsing", because: ["feature:frid-error"] },
    ]);
    expect(placeByCalls(plan, provides, () => [], () => []).moves).toEqual([]);
  });

  it("reads a call in ***plain as a call or a whole import path, never a name alone in backticks", () => {
    const provides = new Map([["main", "feature:cli"], ["plain_parser.cli.main", "feature:cli"], ["parse_project", "feature:project"], ["plain-parser check", "feature:cli"]]);
    expect(callsIn(provides, "A module with functional spec `main` and no implementation reqs is refused.", "feature:parse")).toEqual([]);
    expect(callsIn(provides, "Calling `main(['check', 'x.plain'])` prints OK.", "feature:parse")).toEqual(["main"]);
    expect(callsIn(provides, "`plain_parser.cli.main` is the command line.", "feature:parse")).toEqual(["plain_parser.cli.main"]);
    expect(callsIn(provides, "`plain-parser check x.plain` and `parse_project(x)`.", "feature:parse")).toEqual(["parse_project", "plain-parser check"]);
    expect(callsIn(provides, "`parse_project(x)`", "feature:project")).toEqual([]);
  });
});

describe("the graph capture's checks after the writers", () => {
  it("finds the behaviours no spec captured, no writer dropped and no rule holds", () => {
    const graph = calcGraph();
    graph.apply({ nodes: [node("spec:calc:add", "spec"), node("rule:calc:1", "rule")], edges: [edge("captures", "spec:calc:add", "bhv:calc/cli.py:6"), edge("instance", "rule:calc:1", "bhv:calc/ops.py:3")] });
    const root = codebase();
    const state = newState(root);
    expect(coverage(graph, state, buildMap(root)).uncaptured.sort()).toEqual(["bhv:calc/cli.py:11", "bhv:calc/cli.py:13"]);
  });

  it("fires the steward's signals by code: needs no agent connected, a feature a user sees that no entry reaches, two features on the same code", () => {
    const graph = calcGraph();
    graph.apply({ edges: [1, 2, 3].map((at) => ({ id: `u${at}`, from: "bhv:calc/cli.py:6", kind: "uses" as const, made_by: "t", status: "unresolved" as const, why: `x${at}` })) });
    expect(signalsA(graph, []).map((signal) => signal.signal)).toEqual(["unresolved"]);
    graph.apply({ nodes: [node("rule:calc:1", "rule", { text: "errors go to stderr", contradicted_by: ["chunk:source:a", "chunk:source:b"] }), node("rule:calc:2", "rule", { text: "exit 1", contradicted_by: ["chunk:source:a"] })] });
    expect(signalsA(graph, []).map((signal) => `${signal.signal} ${signal.item}`)).toEqual(["unresolved the graph", "rule-contradicted rule:calc:1"]);
    graph.apply({ nodes: [node("bhv:calc/cli.py:11", "behaviour", { visible: "user", text: "usage", plumbing: "reached from no entry - a user sees it, so the steward looks at it" }), node("feature:a", "feature"), node("feature:b", "feature")], edges: [edge("owns", "feature:a", "bhv:calc/cli.py:6"), edge("owns", "feature:b", "bhv:calc/ops.py:3")] });
    graph.apply({ edges: [edge("uses", "bhv:calc/ops.py:3", "sym:calc/ops.py#total")] });
    const fired = signalsB(graph);
    expect(fired.map((signal) => signal.signal).sort()).toEqual(["features-one", "unreached-visible"]);
  });

  it("checks the expectations a step could break, by words", () => {
    const graph = calcGraph();
    graph.apply(featureFragment(graph, proposeFeatures(graph), "code"));
    expect(checkExpectations({ behaviours: ["prints the sum", "divides"] }, graph, "cards")).toEqual({ held: 1, missed: ['behaviour "divides"'] });
    expect(checkExpectations({ edges: [{ from: "sum", to: "total", kind: "uses" }] }, graph, "edges")).toEqual({ held: 1, missed: [] });
    const add = graph.all("feature").find((feature) => ownedBy(graph, feature.id).includes("bhv:calc/cli.py:6"))!;
    expect(checkExpectations({ features: [{ name: add.name!, owns: ["prints the sum"] }] }, graph, "features").held).toBe(1);
  });
});

describe("the graph capture's results and pacing", () => {
  it("stores each task's result in a file of its own under the hash of its inputs, and runs it again only when they change", async () => {
    const plainDir = mkdtempSync(join(tmpdir(), "turri-tasks-"));
    roots.push(plainDir);
    const store = new TaskStore(plainDir);
    let runs = 0;
    const work = async () => {
      runs += 1;
      return { value: { said: "hi" } };
    };
    const first = await store.run({ step: "cards", task: "card a", inputs: { task: "one" }, model: "m" }, work);
    const again = await store.run({ step: "cards", task: "card a", inputs: { task: "one" }, model: "m" }, work);
    const changed = await store.run({ step: "cards", task: "card a", inputs: { task: "one" }, model: "other" }, work);
    expect(runs).toBe(2);
    expect(again.cached).toBe(true);
    expect(again.value).toEqual({ said: "hi" });
    expect(changed.file).not.toBe(first.file);
    expect(JSON.parse(readFileSync(first.file, "utf8")).hash).toBe(hashOf({ step: "cards", task: "card a", model: "m", inputs: { task: "one" } }));
  });

  it("runs a task again when asked, by a part of its name, and reads every other result back", async () => {
    const plainDir = mkdtempSync(join(tmpdir(), "turri-tasks-"));
    roots.push(plainDir);
    let runs = 0;
    const work = async () => ({ value: (runs += 1) });
    await new TaskStore(plainDir).run({ step: "cards", task: "card a", inputs: {} }, work);
    await new TaskStore(plainDir).run({ step: "cards", task: "card b", inputs: {} }, work);
    const again = new TaskStore(plainDir, ["card a"]);
    expect((await again.run({ step: "cards", task: "card a", inputs: {} }, work)).cached).toBe(false);
    expect((await again.run({ step: "cards", task: "card b", inputs: {} }, work)).cached).toBe(true);
    expect(runs).toBe(3);
  });

  it("groups a large feature's behaviours for its sub-writers, a file's together where they fit", () => {
    const graph = new Graph();
    const ids = [...Array.from({ length: 6 }, (_, at) => `bhv:a.py:${at + 1}`), ...Array.from({ length: 3 }, (_, at) => `bhv:b.py:${at + 1}`)];
    graph.apply({ nodes: ids.map((id) => node(id, "behaviour", { evidence: { path: id.split(":")[1]!, line: Number(id.split(":")[2]), quote: "x" } })) });
    expect(behaviourGroups(graph, [...ids].reverse(), 4)).toEqual([["bhv:a.py:1", "bhv:a.py:2", "bhv:a.py:3", "bhv:a.py:4"], ["bhv:a.py:5", "bhv:a.py:6"], ["bhv:b.py:1", "bhv:b.py:2", "bhv:b.py:3"]]);
  });

  it("lets fewer agents of a model through at once once the provider pushes back", async () => {
    const pacer = new Pacer(4, 8);
    let running = 0;
    let most = 0;
    const work = () => pacer.run(async () => {
      running += 1;
      most = Math.max(most, running);
      await new Promise((done) => setTimeout(done, 5));
      running -= 1;
    });
    await Promise.all(Array.from({ length: 10 }, work));
    expect(most).toBeLessThanOrEqual(8);
    pacer.pushBack();
    pacer.pushBack();
    most = 0;
    await Promise.all(Array.from({ length: 6 }, work));
    expect(most).toBeLessThanOrEqual(Math.max(2, pacer.allowed));
  });
});

describe("a TypeScript package's public interface, without a model", () => {
  it("lists each entry point of package.json's exports and what it exports by name, from the source a clone runs", () => {
    const root = codebase({
      "package.json": JSON.stringify({ name: "kit", exports: { ".": { "turri-source": "./src/api/kit.ts", types: "./dist/api/kit.d.ts", import: "./dist/api/kit.js" }, "./extra": { import: "./dist/extra.js" }, "./package.json": "./package.json" } }),
      "src/api/kit.ts": 'export { run, type Options, stop as halt } from "../run.ts";\nexport function start() {}\nexport const VERSION = 1;\nexport interface Kit {}\n',
      "src/extra.ts": "export class Extra {}\n",
      "src/run.ts": "export function run() {}\n",
    });
    expect(typescriptInterface(buildMap(root))).toBe(
      "## Public TypeScript exports\n\nThe package's entry points, from its package.json, and the names each exports:\n\n- `.` (src/api/kit.ts): `Kit`, `Options`, `VERSION`, `halt`, `run`, `start`\n- `./extra` (src/extra.ts): `Extra`",
    );
    expect(exportedNames("export default function main() {}\nexport type { A, B as C };")).toEqual(["A", "C", "main"]);
  });
});
