import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/**
 * The capture's graph (docs/capture.md, "The graph"): the cards and what the agents found between them, then the
 * features, rules and modules above them, and the functional specs written from them. A field says what a node is; an
 * edge says how it relates to another - nothing is stored both ways. Nothing is deleted: a node or an edge removed keeps
 * `removed` and why, so a capture can always be explained.
 */

export type NodeKind = "chunk" | "behaviour" | "symbol" | "state" | "file" | "test" | "doc" | "concept" | "entry" | "feature" | "rule" | "part" | "module" | "spec";

export type EdgeKind =
  | "uses"
  | "reads"
  | "writes"
  | "emits"
  | "listens"
  | "registers"
  | "invokes"
  | "loads"
  | "tests"
  | "documents"
  | "exposes"
  | "in"
  | "names"
  | "about"
  | "owns"
  | "instance"
  | "seeds"
  | "attaches"
  | "builds-on"
  | "drops"
  | "holds"
  | "requires"
  | "captures"
  | "from-test";

/** The edges an agent makes between a behaviour and what it acts on: each checked at both ends. */
export const LINK_KINDS = ["uses", "reads", "writes", "emits", "listens", "registers", "invokes", "loads"] as const;
export type LinkKind = (typeof LINK_KINDS)[number];

/** What happens to a file: captured into ***plain, carried into the base folder, read as evidence, or left out. */
export type Fate = "capture" | "carry" | "evidence" | "leave-out";

export type Status = "active" | "disputed" | "removed";

/** A quoted line of the code: grep checks the quote is at the line. */
export interface Evidence {
  path: string;
  line: number;
  quote: string;
}

export interface GraphNode {
  /** Prefixed by its kind, readable, the same between runs while the code does not move: `bhv:calc.py:24`. */
  id: string;
  kind: NodeKind;
  /** The task that made it. */
  made_by: string;
  status: Status;
  /** For one disputed or removed: who changed it, and why. */
  why?: string;
  // chunk
  files?: Array<{ path: string; from: number; to: number }>;
  /** chunk: source, test or doc; symbol: function, type, constant, class, record; state: config, env, file, event, name, context, table; entry: its kind. */
  type?: string;
  summary?: string;
  // behaviour
  text?: string;
  evidence?: Evidence;
  visible?: "user" | "internal";
  /** Why no feature should own it: plumbing no user sees. */
  plumbing?: string;
  // symbol, state, test, entry, concept, feature, module
  name?: string;
  file?: string;
  lines?: [number, number];
  // file
  path?: string;
  fate?: Fate;
  fate_why?: string;
  // test, doc
  line?: number;
  through_public?: boolean;
  passing?: "yes" | "no" | "unknown";
  // concept
  definition?: string;
  code_words?: string[];
  merged_from?: string[];
  split_into?: string[];
  // entry
  aliases?: string[];
  /** The command an argument or option belongs to. */
  command?: string;
  where?: string;
  part?: string;
  excluded?: string;
  /** A library's export: its parameters and result as the code declares them, as its card gave them. */
  signature?: string;
  // feature
  about?: string;
  /** feature: the entries a caller invokes it by, as the shaper named them - one functional spec each; its other entries are their helpers. */
  capabilities?: string[];
  /** feature: proposed, settled or written - which operations are still allowed. */
  phase?: "proposed" | "settled" | "written";
  // rule
  scope?: string;
  /** rule: the cards whose patterns say otherwise, by chunk id - the steward's signal at checkpoint A. */
  contradicted_by?: string[];
  // part
  stack?: string;
  test_reqs?: string[];
  // module
  concern?: string;
  // spec
  func_id?: string;
}

export interface GraphEdge {
  id: string;
  from: string;
  /** None for a need no agent could connect: status `unresolved`, with why. */
  to?: string;
  kind: EdgeKind;
  why?: string;
  /** On an agent's edge, the quoted line at each end. */
  evidence?: Evidence[];
  /** The concepts and key data that go along it. */
  carries?: string[];
  made_by: string;
  status: Status | "unresolved";
}

/** What reorganised the features, or corrected the graph - who made it, and why: so the guide can say why a behaviour is where it is. */
export interface Operation {
  op: "merge" | "split" | "move" | "drop" | "create" | "fate" | "dispute" | "add-behaviour" | "fix";
  by: string;
  why: string;
  feature?: string;
  into?: string;
  behaviours?: string[];
  path?: string;
}

/** What one task made: its nodes, its edges and its operations - the file of its own it writes. */
export interface Fragment {
  nodes?: GraphNode[];
  edges?: GraphEdge[];
  ops?: Operation[];
}

export function edgeId(kind: EdgeKind, from: string, to: string | undefined, salt = ""): string {
  return `${kind}:${from}->${to ?? "?"}${salt !== "" ? `#${salt}` : ""}`;
}

/** The graph in memory, merged by code from the fragments the tasks wrote. */
export class Graph {
  readonly nodes = new Map<string, GraphNode>();
  readonly edges = new Map<string, GraphEdge>();
  readonly ops: Operation[] = [];

  /** A task's fragment laid over what is there: a node or edge given again is updated field by field. */
  apply(fragment: Fragment | undefined): void {
    if (fragment === undefined) return;
    for (const node of fragment.nodes ?? []) this.nodes.set(node.id, { ...this.nodes.get(node.id), ...node });
    for (const edge of fragment.edges ?? []) this.edges.set(edge.id, { ...this.edges.get(edge.id), ...edge });
    this.ops.push(...(fragment.ops ?? []));
  }

  node(id: string): GraphNode | undefined {
    const node = this.nodes.get(id);
    return node?.status === "removed" ? undefined : node;
  }

  /** The nodes of a kind that stand: active or disputed, never removed. */
  all(kind: NodeKind): GraphNode[] {
    return [...this.nodes.values()].filter((node) => node.kind === kind && node.status !== "removed").sort((a, b) => a.id.localeCompare(b.id));
  }

  /** The edges that stand from a node - of some kinds, when given. */
  out(id: string, ...kinds: EdgeKind[]): GraphEdge[] {
    return [...this.edges.values()].filter((edge) => edge.from === id && edge.status === "active" && (kinds.length === 0 || kinds.includes(edge.kind)));
  }

  /** The edges that stand into a node - of some kinds, when given. */
  into(id: string, ...kinds: EdgeKind[]): GraphEdge[] {
    return [...this.edges.values()].filter((edge) => edge.to === id && edge.status === "active" && (kinds.length === 0 || kinds.includes(edge.kind)));
  }

  edgesOf(...kinds: EdgeKind[]): GraphEdge[] {
    return [...this.edges.values()].filter((edge) => edge.status === "active" && kinds.includes(edge.kind));
  }

  unresolved(): GraphEdge[] {
    return [...this.edges.values()].filter((edge) => edge.status === "unresolved");
  }

  /** `nodes.jsonl`, `edges.jsonl` and `ops.jsonl`, sorted, for a person and for jq. */
  write(dir: string): void {
    mkdirSync(dir, { recursive: true });
    const lines = (items: unknown[]) => items.map((item) => JSON.stringify(item)).join("\n") + (items.length > 0 ? "\n" : "");
    const put = (name: string, text: string) => {
      const file = join(dir, name);
      writeFileSync(`${file}.tmp`, text);
      renameSync(`${file}.tmp`, file);
    };
    put("nodes.jsonl", lines([...this.nodes.values()].sort((a, b) => a.id.localeCompare(b.id))));
    put("edges.jsonl", lines([...this.edges.values()].sort((a, b) => a.id.localeCompare(b.id))));
    put("ops.jsonl", lines(this.ops));
  }

  /** Counts by kind, for the report and the ledger: `12 behaviour, 4 symbol`. */
  counts(): { nodes: Record<string, number>; edges: Record<string, number>; unresolved: number } {
    const nodes: Record<string, number> = {};
    const edges: Record<string, number> = {};
    for (const node of this.nodes.values()) if (node.status !== "removed") nodes[node.kind] = (nodes[node.kind] ?? 0) + 1;
    for (const edge of this.edges.values()) if (edge.status === "active") edges[edge.kind] = (edges[edge.kind] ?? 0) + 1;
    return { nodes, edges, unresolved: this.unresolved().length };
  }
}

/**
 * What must always hold, checked by code after every write (docs/capture.md, "Invariants"): every behaviour has exactly
 * one owner - a feature, a rule, or plumbing with why; every entry seeds one feature at most and every feature is in one
 * module once there are modules; `requires` has no cycle; a written feature accounts for every behaviour it owns.
 */
export function invariants(graph: Graph, options: { owners?: boolean; modules?: boolean; written?: boolean } = {}): string[] {
  const problems: string[] = [];
  if (options.owners === true) {
    for (const behaviour of graph.all("behaviour")) {
      const owners = graph.into(behaviour.id, "owns", "instance").filter((edge) => graph.node(edge.from) !== undefined);
      const count = owners.length + (behaviour.plumbing !== undefined ? 1 : 0);
      if (count !== 1) problems.push(`${behaviour.id} has ${count === 0 ? "no owner" : `${count} owners (${owners.map((edge) => edge.from).join(", ")}${behaviour.plumbing !== undefined ? ", plumbing" : ""})`}`);
    }
    for (const entry of graph.all("entry")) {
      if (entry.excluded !== undefined) continue;
      const seeds = graph.out(entry.id, "seeds").filter((edge) => graph.node(edge.to!) !== undefined);
      if (seeds.length > 1) problems.push(`${entry.id} seeds ${seeds.length} features`);
    }
  }
  if (options.modules === true) {
    for (const feature of graph.all("feature")) {
      const held = graph.into(feature.id, "holds").filter((edge) => graph.node(edge.from) !== undefined);
      if (held.length !== 1) problems.push(`${feature.id} is in ${held.length} modules`);
    }
    const cycle = requiresCycle(graph);
    if (cycle !== undefined) problems.push(`requires has a cycle: ${cycle.join(" -> ")}`);
  }
  if (options.written === true) {
    for (const feature of graph.all("feature").filter((node) => node.phase === "written")) {
      for (const owned of graph.out(feature.id, "owns")) {
        const captured = graph.into(owned.to!, "captures").length > 0 || graph.into(owned.to!, "drops").length > 0;
        if (!captured) problems.push(`${owned.to} is owned by the written ${feature.id} but neither captured nor dropped`);
      }
    }
  }
  return problems;
}

function requiresCycle(graph: Graph): string[] | undefined {
  const state = new Map<string, "open" | "done">();
  const path: string[] = [];
  const visit = (id: string): string[] | undefined => {
    if (state.get(id) === "done") return undefined;
    if (state.get(id) === "open") return [...path.slice(path.indexOf(id)), id];
    state.set(id, "open");
    path.push(id);
    for (const edge of graph.out(id, "requires")) {
      const found = visit(edge.to!);
      if (found !== undefined) return found;
    }
    path.pop();
    state.set(id, "done");
    return undefined;
  };
  for (const module of graph.all("module")) {
    const found = visit(module.id);
    if (found !== undefined) return found;
  }
  return undefined;
}
