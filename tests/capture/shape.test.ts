import { describe, expect, it } from "vitest";
import { applyOp, featureFragment, ownedBy, proposeFeatures } from "../../src/capture/graph/features.ts";
import { Graph, invariants, type GraphEdge, type GraphNode } from "../../src/capture/graph/graph.ts";
import { shapeFragment, shapeProblems, shapeView, type ShapeOp } from "../../src/capture/graph/shape.ts";

const node = (id: string, kind: GraphNode["kind"], fields: Partial<GraphNode> = {}): GraphNode => ({ id, kind, made_by: "test", status: "active", ...fields });
const edge = (kind: GraphEdge["kind"], from: string, to: string): GraphEdge => ({ id: `${kind}:${from}->${to}`, from, to, kind, made_by: "test", status: "active" });

/** calc-cli as code forms it: the CLI's main, its add command and a helper, each a feature of its own. */
function calc(): Graph {
  const graph = new Graph();
  graph.apply({
    nodes: [
      node("feature:main", "feature", { name: "main", about: "export `calc_cli.cli.main`" }),
      node("feature:add", "feature", { name: "add", about: "command `add`" }),
      node("feature:parse-integers", "feature", { name: "parse-integers", about: "export `calc_cli.cli.parse_integers`" }),
      node("entry:export:calc_cli.cli.main", "entry", { name: "calc_cli.cli.main", type: "export", signature: "(argv) -> int" }),
      node("entry:command:add", "entry", { name: "add", type: "command" }),
      node("entry:export:calc_cli.cli.parse_integers", "entry", { name: "calc_cli.cli.parse_integers", type: "export", signature: "(args)" }),
      node("bhv:dispatch", "behaviour", { text: "main runs the command named first", visible: "user" }),
      node("bhv:sum", "behaviour", { text: "add prints the sum", visible: "user" }),
      node("bhv:sum-again", "behaviour", { text: "add writes the total of its integers", visible: "user" }),
      node("bhv:parse", "behaviour", { text: "parse_integers splits valid from invalid", visible: "user" }),
      node("test:t1", "test", { name: "test_add" }),
    ],
    edges: [
      edge("seeds", "entry:export:calc_cli.cli.main", "feature:main"),
      edge("seeds", "entry:command:add", "feature:add"),
      edge("seeds", "entry:export:calc_cli.cli.parse_integers", "feature:parse-integers"),
      edge("owns", "feature:main", "bhv:dispatch"),
      edge("owns", "feature:add", "bhv:sum"),
      edge("owns", "feature:main", "bhv:sum-again"),
      edge("owns", "feature:parse-integers", "bhv:parse"),
      edge("tests", "test:t1", "bhv:sum-again"),
    ],
  });
  return graph;
}

describe("the shaper's operations", () => {
  it("merges a capability seen from two sides and folds a helper into it, renamed for what it is", () => {
    const graph = calc();
    const merge = shapeFragment(graph, { op: "merge-features", features: ["feature:add", "feature:parse-integers"], into: "feature:main", name: "calc-commands", about: "the add command", why: "one capability" }, "task:shape")!;
    expect(applyOp(graph, merge)).toEqual([]);
    expect(graph.node("feature:add")).toBeUndefined();
    expect(ownedBy(graph, "feature:main").sort()).toEqual(["bhv:dispatch", "bhv:parse", "bhv:sum", "bhv:sum-again"]);
    expect(graph.into("feature:main", "seeds").map((item) => item.from).sort()).toEqual(["entry:command:add", "entry:export:calc_cli.cli.main", "entry:export:calc_cli.cli.parse_integers"]);
    expect(graph.node("feature:main")).toMatchObject({ name: "calc-commands", about: "the add command" });
    expect(invariants(graph, { owners: true })).toEqual([]);
  });

  it("makes two behaviours that say one fact one, what pointed at the other pointing at it", () => {
    const graph = calc();
    expect(applyOp(graph, shapeFragment(graph, { op: "merge-behaviours", keep: "bhv:sum", behaviours: ["bhv:sum-again"], why: "the same fact" }, "task:shape")!)).toEqual([]);
    expect(graph.node("bhv:sum-again")).toBeUndefined();
    expect(graph.out("test:t1", "tests").map((item) => item.to)).toEqual(["bhv:sum"]);
    expect(invariants(graph, { owners: true })).toEqual([]);
  });

  it("drops a behaviour nothing relies on, and moves an entry to the capability it is", () => {
    const graph = calc();
    expect(applyOp(graph, shapeFragment(graph, { op: "drop-behaviours", behaviours: ["bhv:parse"], why: "debug output" }, "task:shape")!)).toEqual([]);
    expect(graph.node("bhv:parse")?.plumbing).toBe("dropped by the shaper: debug output");
    expect(applyOp(graph, shapeFragment(graph, { op: "move-entries", entries: ["entry:command:add"], to: "feature:main", why: "main runs add" }, "task:shape")!)).toEqual([]);
    expect(graph.out("entry:command:add", "seeds").map((item) => item.to)).toEqual(["feature:main"]);
    expect(invariants(graph, { owners: true })).toEqual([]);
  });

  it("refuses, by code, an operation that would leave a behaviour with no owner", () => {
    const graph = calc();
    const split = shapeFragment(graph, { op: "split-feature", feature: "feature:main", groups: [{ name: "dispatch", about: "", behaviours: ["bhv:dispatch"], entries: [] }, { name: "nothing", about: "", behaviours: [], entries: [] }], why: "too broad" }, "task:shape")!;
    expect(applyOp(graph, split)[0]).toContain("bhv:sum-again has no owner");
    expect(graph.node("feature:main")).toBeDefined();
  });

  it("creates a feature from behaviours and an entry, the entry seeding it alone", () => {
    const graph = calc();
    expect(applyOp(graph, shapeFragment(graph, { op: "create-feature", name: "argument parsing", about: "", behaviours: ["bhv:parse"], entries: ["entry:export:calc_cli.cli.parse_integers"], why: "x" }, "task:shape")!)).toEqual([]);
    expect(graph.out("entry:export:calc_cli.cli.parse_integers", "seeds").map((item) => item.to)).toEqual(["feature:argument-parsing"]);
    expect(invariants(graph, { owners: true })).toEqual([]);
  });
});

describe("the shaper's view and checks", () => {
  it("shows each feature with its entries, files and behaviours, and the glossary", () => {
    const view = shapeView(calc(), [":Integer: is a whole number."]).join("\n");
    expect(view).toContain("- feature:main - export `calc_cli.cli.main`");
    expect(view).toContain("entries: entry:export:calc_cli.cli.main (export `calc_cli.cli.main` (argv) -> int)");
    expect(view).toContain("  - bhv:dispatch (user): main runs the command named first");
    expect(view).toContain("- :Integer: is a whole number.");
  });

  it("refuses an operation there is none of, an id of the wrong kind, a split into one, and a concept the glossary lacks", () => {
    const graph = calc();
    const ops: ShapeOp[] = [
      { op: "rewrite-everything", why: "x" },
      { op: "merge-features", features: ["bhv:sum"], into: "feature:main", why: "x" },
      { op: "split-feature", feature: "feature:main", groups: [{ name: "a", about: "", behaviours: ["bhv:dispatch"], entries: [] }], why: "x" },
      { op: "merge-concepts", keep: ":Integer:", concepts: [":Number:"], why: "x" },
      { op: "create-feature", name: "new one", behaviours: ["bhv:parse"], why: "x" },
      { op: "move-behaviours", behaviours: ["bhv:sum"], to: "feature:new-one", why: "into what an earlier operation made" },
    ];
    const problems = shapeProblems(graph, ops, new Set([":Integer:"])).join("\n");
    expect(problems).toContain("Operation 1: rewrite-everything is no operation");
    expect(problems).toContain("Operation 2 (merge-features): bhv:sum is no feature of the graph.");
    expect(problems).toContain("Operation 3 (split-feature): a split gives two groups or more.");
    expect(problems).toContain("Operation 4 (merge-concepts): :Number: is not in the glossary.");
    expect(problems).not.toContain("Operation 6");
  });

  it("is given features code formed, and code still keeps every behaviour owned once", () => {
    const graph = calc();
    expect(proposeFeatures(graph).features.length).toBeGreaterThan(0);
    expect(featureFragment(graph, { features: [], unreached: [] }, "code")).toEqual({ nodes: [], edges: [] });
  });
});
