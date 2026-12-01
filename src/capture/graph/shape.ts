import { Type } from "typebox";
import { renderPrompt } from "../../prompts.ts";
import { records, strings, text } from "../agents.ts";
import { kebab } from "../area.ts";
import { graphTool, submitTool } from "./agent.ts";
import { codebaseBlock, stepAgent, taskText, type FlowContext } from "./context.ts";
import { applyOp, featureOps, isBareExport, ownedBy } from "./features.ts";
import { edgeId, type Fragment, type Graph, type GraphEdge, type GraphNode } from "./graph.ts";

/**
 * Step 7b of the graph capture (docs/capture.md, "7b. Shape"): one agent over the whole graph, once code has formed the
 * features and before anything is decided from them - the modules, the writers. Code forms a feature from each entry
 * along the edges; it cannot tell one capability seen from two sides - a command and the function behind it - from
 * two, a helper from a capability, two cards' words for one behaviour from two behaviours. The shaper can: it molds the
 * graph as it judges - features merged, split, made, dropped and renamed; behaviours moved, merged and dropped; entries
 * moved; concepts merged - each operation applied by code, which keeps what must hold: an operation that would leave a
 * behaviour with no owner, or two, is not applied, and the progress says so.
 */

/** Behaviours of a feature shown in the shaper's view; the rest are a `read_feature` away. */
const SHOWN_BEHAVIOURS = 12;

export interface ShapeOp {
  op: string;
  why: string;
  features?: string[];
  into?: string;
  feature?: string;
  name?: string;
  about?: string;
  groups?: Array<{ name: string; about: string; behaviours: string[]; entries: string[] }>;
  behaviours?: string[];
  to?: string;
  keep?: string;
  entries?: string[];
  concepts?: string[];
  text?: string;
}

export const SHAPE_OPS = ["merge-features", "split-feature", "create-feature", "drop-feature", "rename-feature", "move-behaviours", "merge-behaviours", "drop-behaviours", "move-entries", "merge-concepts"] as const;

/** What the shaper hands over: its operations, and each feature's capabilities - the entries a caller invokes it by. */
export interface Shape {
  ops: ShapeOp[];
  capabilities: Array<{ feature: string; entries: string[] }>;
}

export const SHAPE_TOOL = {
  name: "submit_capture_shape",
  label: "Submit the shape",
  description:
    "The operations that shape the graph, in the order to apply them - none when it is right - and each feature's capabilities as it ends up: the entries a caller invokes it by, one functional spec each, its other entries their helpers. Each operation names its op and why, and the fields its op takes: " +
    "merge-features (features, into, and name or about to rename what they become); split-feature (feature, groups - each a name, about, behaviours, entries); " +
    "create-feature (name, about, behaviours, entries); drop-feature (feature: its behaviours become incidental); rename-feature (feature, name, about); " +
    "move-behaviours (behaviours, to); merge-behaviours (keep, behaviours: the others said the same fact); drop-behaviours (behaviours: incidental, nothing relies on them); " +
    "move-entries (entries, to: the feature they now seed); merge-concepts (keep, concepts, and text for the kept one's definition when it changes).",
  parameters: Type.Object({
    ops: Type.Array(
      Type.Object({
        op: Type.String({ description: `One of ${SHAPE_OPS.join(", ")}.` }),
        why: Type.String({ description: "A line: what it makes right." }),
        features: Type.Optional(Type.Array(Type.String())),
        into: Type.Optional(Type.String()),
        feature: Type.Optional(Type.String()),
        name: Type.Optional(Type.String({ description: "Short kebab-case: what the feature is." })),
        about: Type.Optional(Type.String({ description: "A line: the capability." })),
        groups: Type.Optional(Type.Array(Type.Object({ name: Type.String(), about: Type.String(), behaviours: Type.Array(Type.String()), entries: Type.Optional(Type.Array(Type.String())) }))),
        behaviours: Type.Optional(Type.Array(Type.String())),
        to: Type.Optional(Type.String()),
        keep: Type.Optional(Type.String()),
        entries: Type.Optional(Type.Array(Type.String())),
        concepts: Type.Optional(Type.Array(Type.String())),
        text: Type.Optional(Type.String()),
      }),
    ),
    capabilities: Type.Optional(
      Type.Array(
        Type.Object({
          feature: Type.String({ description: "The feature, by its id once the operations are applied." }),
          entries: Type.Array(Type.String(), { description: "The entries a caller invokes it by - a command, a route, a screen, an operation another package calls - by their ids. Its other entries are helpers of these." }),
        }),
      ),
    ),
  }),
  convert: (params: Record<string, unknown>): Shape => ({
    capabilities: records(params.capabilities).map((item) => ({ feature: text(item.feature), entries: strings(item.entries) })),
    ops: records(params.ops).map((item) => ({
      op: text(item.op),
      why: text(item.why),
      ...(item.features !== undefined ? { features: strings(item.features) } : {}),
      ...(text(item.into) !== "" ? { into: text(item.into) } : {}),
      ...(text(item.feature) !== "" ? { feature: text(item.feature) } : {}),
      ...(text(item.name) !== "" ? { name: text(item.name) } : {}),
      ...(text(item.about) !== "" ? { about: text(item.about) } : {}),
      ...(item.groups !== undefined ? { groups: records(item.groups).map((group) => ({ name: text(group.name), about: text(group.about), behaviours: strings(group.behaviours), entries: strings(group.entries) })) } : {}),
      ...(item.behaviours !== undefined ? { behaviours: strings(item.behaviours) } : {}),
      ...(text(item.to) !== "" ? { to: text(item.to) } : {}),
      ...(text(item.keep) !== "" ? { keep: text(item.keep) } : {}),
      ...(item.entries !== undefined ? { entries: strings(item.entries) } : {}),
      ...(item.concepts !== undefined ? { concepts: strings(item.concepts) } : {}),
      ...(text(item.text) !== "" ? { text: text(item.text) } : {}),
    })),
  }),
};

/** What does not hold in the shaper's operations before any is applied: an op there is none of, an id of the wrong kind, a field it lacks. */
export function shapeProblems(graph: Graph, ops: ShapeOp[], concepts: Set<string>): string[] {
  const problems: string[] = [];
  const kind = (id: string | undefined, want: GraphNode["kind"], what: string, at: number) => {
    if (id === undefined || id === "") problems.push(`Operation ${at + 1} (${ops[at]!.op}) gives no ${what}.`);
    else if (graph.node(id)?.kind !== want) problems.push(`Operation ${at + 1} (${ops[at]!.op}): ${id} is no ${want} of the graph.`);
  };
  // What earlier operations make is there for later ones: a feature created or split into, by its id.
  const made = new Set<string>();
  const feature = (id: string | undefined, at: number) => (id !== undefined && made.has(id) ? undefined : kind(id, "feature", "feature", at));
  ops.forEach((op, at) => {
    if (!(SHAPE_OPS as readonly string[]).includes(op.op)) return problems.push(`Operation ${at + 1}: ${op.op} is no operation - one of ${SHAPE_OPS.join(", ")}.`);
    if (op.why === "") problems.push(`Operation ${at + 1} (${op.op}): say why.`);
    switch (op.op) {
      case "merge-features":
        if ((op.features ?? []).length === 0) problems.push(`Operation ${at + 1} (merge-features): name the features merged.`);
        for (const id of op.features ?? []) feature(id, at);
        feature(op.into, at);
        break;
      case "split-feature":
        feature(op.feature, at);
        if ((op.groups ?? []).length < 2) problems.push(`Operation ${at + 1} (split-feature): a split gives two groups or more.`);
        for (const group of op.groups ?? []) {
          made.add(`feature:${kebab(group.name) || "part"}`);
          for (const id of group.behaviours) kind(id, "behaviour", "behaviour", at);
          for (const id of group.entries) kind(id, "entry", "entry", at);
        }
        break;
      case "create-feature":
        if ((op.name ?? "") === "") problems.push(`Operation ${at + 1} (create-feature): give its name.`);
        made.add(`feature:${kebab(op.name ?? "") || "feature"}`);
        for (const id of op.behaviours ?? []) kind(id, "behaviour", "behaviour", at);
        for (const id of op.entries ?? []) kind(id, "entry", "entry", at);
        break;
      case "drop-feature":
      case "rename-feature":
        feature(op.feature, at);
        break;
      case "move-behaviours":
        for (const id of op.behaviours ?? []) kind(id, "behaviour", "behaviour", at);
        feature(op.to, at);
        break;
      case "merge-behaviours":
        kind(op.keep, "behaviour", "behaviour kept", at);
        for (const id of op.behaviours ?? []) kind(id, "behaviour", "behaviour", at);
        break;
      case "drop-behaviours":
        for (const id of op.behaviours ?? []) kind(id, "behaviour", "behaviour", at);
        break;
      case "move-entries":
        for (const id of op.entries ?? []) kind(id, "entry", "entry", at);
        feature(op.to, at);
        break;
      case "merge-concepts":
        for (const concept of [op.keep, ...(op.concepts ?? [])]) if (concept === undefined || !concepts.has(concept)) problems.push(`Operation ${at + 1} (merge-concepts): ${concept ?? "the kept concept"} is not in the glossary.`);
        break;
    }
    return undefined;
  });
  return problems;
}

/** What the graph's parts give the shaper for merging concepts: their glossary, changed where the concepts are one. */
export interface ShapeConcepts {
  known: Set<string>;
  /** Every concept of `merged` replaced by `keep`, in every definition and req of the parts; `text` the kept one's new definition. */
  merge(keep: string, merged: string[], text?: string): void;
}

/** One operation as the graph's fragment - none for what is not the graph's, a concept merge. */
export function shapeFragment(graph: Graph, op: ShapeOp, by: string): Fragment | undefined {
  switch (op.op) {
    case "merge-features": {
      const into = op.into!;
      const fragments = (op.features ?? []).filter((id) => id !== into).map((id) => featureOps.merge(graph, id, into, by, op.why));
      const node = graph.node(into);
      const renamed = node !== undefined && (op.name !== undefined || op.about !== undefined) ? [{ ...node, ...(op.name !== undefined ? { name: kebab(op.name) } : {}), ...(op.about !== undefined ? { about: op.about } : {}) }] : [];
      return joined([...fragments, { nodes: renamed }]);
    }
    case "split-feature":
      return withEntriesFreed(graph, featureOps.split(graph, op.feature!, (op.groups ?? []).map((group) => ({ ...group, entries: group.entries })), by, op.why), (op.groups ?? []).flatMap((group) => group.entries), op.feature!);
    case "create-feature":
      return withEntriesFreed(graph, featureOps.create(graph, op.name!, op.about ?? "", op.behaviours ?? [], by, op.why, op.entries ?? []), op.entries ?? []);
    case "drop-feature":
      return featureOps.drop(graph, op.feature!, by, op.why);
    case "rename-feature": {
      const node = graph.node(op.feature!);
      if (node === undefined) return {};
      return { nodes: [{ ...node, ...(op.name !== undefined ? { name: kebab(op.name) } : {}), ...(op.about !== undefined ? { about: op.about } : {}) }], ops: [{ op: "fix", by, why: `renamed: ${op.why}`, feature: op.feature! }] };
    }
    case "move-behaviours":
      return joined((op.behaviours ?? []).map((id) => featureOps.move(graph, id, op.to!, by, op.why)));
    case "merge-behaviours":
      return mergeBehaviours(graph, op.keep!, op.behaviours ?? [], by, op.why);
    case "drop-behaviours":
      return {
        nodes: (op.behaviours ?? []).flatMap((id) => (graph.node(id) !== undefined ? [{ ...graph.node(id)!, plumbing: `dropped by the shaper: ${op.why}` }] : [])),
        edges: (op.behaviours ?? []).flatMap((id) => graph.into(id, "owns", "instance").map((edge) => ({ ...edge, status: "removed" as const, why: `dropped: ${op.why}` }))),
        ops: [{ op: "drop", by, why: op.why, behaviours: op.behaviours ?? [] }],
      };
    case "move-entries": {
      const to = op.to!;
      const edges: GraphEdge[] = [];
      for (const id of op.entries ?? []) {
        for (const edge of graph.out(id, "seeds", "attaches")) edges.push({ ...edge, status: "removed", why: `moved to ${to}: ${op.why}` });
        const kind = isBareExport(graph, graph.node(id)!) ? ("attaches" as const) : ("seeds" as const);
        edges.push({ id: edgeId(kind, id, to), from: id, to, kind, made_by: by, status: "active" });
      }
      return { edges, ops: [{ op: "move", by, why: op.why, into: to }] };
    }
    default:
      return undefined;
  }
}

/** An entry a new feature is seeded by seeds nothing else: a graph's entry seeds one feature at most. */
function withEntriesFreed(graph: Graph, fragment: Fragment, entries: string[], except?: string): Fragment {
  const freed = entries.flatMap((id) => graph.out(id, "seeds").filter((edge) => edge.to !== except).map((edge) => ({ ...edge, status: "removed" as const, why: "seeds the feature the shaper made" })));
  return { ...fragment, edges: [...freed, ...(fragment.edges ?? [])] };
}

/** Behaviours that said one fact, as one: the others removed, what pointed at them - tests, docs, entries - pointing at the one kept. */
function mergeBehaviours(graph: Graph, keep: string, others: string[], by: string, why: string): Fragment {
  const nodes: GraphNode[] = [];
  const edges: GraphEdge[] = [];
  for (const id of others.filter((other) => other !== keep)) {
    const node = graph.node(id);
    if (node === undefined) continue;
    nodes.push({ ...node, status: "removed", why: `the same fact as ${keep}: ${why}` });
    for (const edge of graph.into(id)) {
      edges.push({ ...edge, status: "removed", why: `merged into ${keep}` });
      // What owned or ruled it owns or rules the one kept already, or not at all: never twice.
      if (edge.kind === "owns" || edge.kind === "instance") continue;
      edges.push({ ...edge, id: edgeId(edge.kind, edge.from, keep), to: keep, made_by: by });
    }
    for (const edge of graph.out(id)) {
      if (edge.to === undefined || edge.kind === "in") continue;
      edges.push({ ...edge, id: edgeId(edge.kind, keep, edge.to), from: keep, made_by: by });
    }
  }
  return { nodes, edges, ops: [{ op: "merge", by, why, behaviours: [keep, ...others] }] };
}

function joined(fragments: Fragment[]): Fragment {
  return { nodes: fragments.flatMap((fragment) => fragment.nodes ?? []), edges: fragments.flatMap((fragment) => fragment.edges ?? []), ops: fragments.flatMap((fragment) => fragment.ops ?? []) };
}

/** The graph as the shaper sees it: each feature with its entries, what it owns, what it builds on; the glossary; what no feature owns. */
export function shapeView(graph: Graph, glossary: string[]): string[] {
  const entryLine = (entry: GraphNode) => `${entry.id} (${entry.type} \`${entry.name}\`${entry.signature !== undefined ? ` ${entry.signature}` : ""})`;
  const features = graph.all("feature").map((feature) => {
    const owned = ownedBy(graph, feature.id);
    const seeds = graph.into(feature.id, "seeds").map((edge) => graph.node(edge.from)).filter((node): node is GraphNode => node !== undefined);
    const attached = graph.into(feature.id, "attaches").map((edge) => graph.node(edge.from)).filter((node): node is GraphNode => node !== undefined);
    const files = [...new Set(owned.map((id) => graph.node(id)?.evidence?.path).filter((path): path is string => path !== undefined))];
    const builds = graph.out(feature.id, "builds-on").map((edge) => edge.to!).filter((id) => graph.node(id) !== undefined);
    return [
      `- ${feature.id} - ${feature.about ?? ""}`,
      `  entries: ${seeds.map(entryLine).join("; ") || "none"}${attached.length > 0 ? ` | attached: ${attached.map(entryLine).join("; ")}` : ""}`,
      `  files: ${files.join(", ") || "none"}${builds.length > 0 ? ` | builds on: ${builds.join(", ")}` : ""}`,
      ...owned.slice(0, SHOWN_BEHAVIOURS).map((id) => `  - ${id} (${graph.node(id)?.visible ?? "user"}): ${graph.node(id)?.text ?? ""}`),
      ...(owned.length > SHOWN_BEHAVIOURS ? [`  - ... ${owned.length - SHOWN_BEHAVIOURS} more: read_feature ${feature.id}`] : []),
    ].join("\n");
  });
  const unowned = graph.all("behaviour").filter((node) => node.visible === "user" && node.plumbing !== undefined);
  return [
    `<features>\n${features.join("\n") || "None."}\n</features>`,
    ...(unowned.length > 0 ? [`<behaviours a user sees that no feature owns>\n${unowned.map((node) => `- ${node.id}: ${node.text ?? ""} (${node.plumbing})`).join("\n")}\n</behaviours a user sees that no feature owns>`] : []),
    `<glossary>\n${glossary.map((line) => `- ${line}`).join("\n") || "None."}\n</glossary>`,
  ];
}

/** The shaper's tool to read one feature whole: every behaviour it owns, the tests and docs that touch them. */
function readFeatureTool(graph: Graph) {
  return graphTool({
    name: "read_feature",
    label: "Read a feature",
    description: "One feature whole: every behaviour it owns with its line, and the tests and docs that touch them.",
    parameters: Type.Object({ id: Type.String() }),
    run: (params) => {
      const id = text(params.id);
      const node = graph.node(id);
      if (node?.kind !== "feature") return `${id} is no feature of the graph.`;
      return ownedBy(graph, id)
        .map((behaviour) => {
          const found = graph.node(behaviour);
          const tests = graph.into(behaviour, "tests").map((edge) => edge.from);
          return `- ${behaviour} (${found?.visible ?? "user"}): ${found?.text ?? ""} @ ${found?.evidence?.path}:${found?.evidence?.line}${tests.length > 0 ? ` | tests: ${tests.join(", ")}` : ""}`;
        })
        .join("\n") || "It owns no behaviour.";
    },
  });
}

/** Step 7b: the shaper molds the graph; code applies each operation, keeping what must hold. */
export async function shapeStep(context: FlowContext, concepts: ShapeConcepts, glossary: string[]): Promise<{ applied: number; refused: string[]; held?: boolean }> {
  const graph = context.graph;
  if (graph.all("feature").length < 2 && graph.all("behaviour").length < 2) return { applied: 0, refused: [] };
  const task = taskText("writer", renderPrompt("capture/graph/shaper"), [codebaseBlock(context.root), ...shapeView(graph, glossary)]);
  const made = await context.store.run({ step: "shape", task: "shaper", inputs: { task }, model: context.tiers.harness }, async (meter) => {
    const submit = submitTool(SHAPE_TOOL);
    const { answer } = await stepAgent(context, { label: "shaper", tier: "harness", task, reads: true, rules: false, tools: [readFeatureTool(graph), submit.tool] }, meter, (session) =>
      session.untilHolds("", submit, (shape) => [...shapeProblems(graph, shape.ops, concepts.known), ...shape.capabilities.flatMap((item) => item.entries.filter((id) => entryNamed(graph, id) === undefined).map((id) => `Capabilities of ${item.feature}: ${id} is no entry of the graph - name it by its id as listed.`))]),
    );
    return { value: answer ?? { ops: [], capabilities: [] }, ok: answer !== undefined };
  });
  // An answer that never held shapes nothing: the graph stays as code formed it, and the progress says so.
  if (made.ok === false) return { applied: 0, refused: [], held: false };
  let applied = 0;
  const refused: string[] = [];
  for (const op of made.value.ops) {
    if (op.op === "merge-concepts") {
      concepts.merge(op.keep!, op.concepts ?? [], op.text);
      applied += 1;
      continue;
    }
    let fragment: Fragment | undefined;
    try {
      fragment = shapeFragment(graph, op, "task:shape");
    } catch (error) {
      refused.push(`${op.op}: ${error instanceof Error ? error.message : String(error)}`);
      continue;
    }
    if (fragment === undefined) continue;
    // Code keeps what must hold: an operation that would leave a behaviour with no owner, or two, is not applied.
    const broken = applyOp(graph, fragment);
    if (broken.length > 0) refused.push(`${op.op} (${op.why}): ${broken.slice(0, 3).join("; ")}`);
    else applied += 1;
  }
  // Each feature's capabilities, on the feature as it ends up: what its writer writes a functional spec for, each.
  for (const item of made.value.capabilities) {
    const node = graph.node(item.feature);
    const entries = item.entries.map((id) => entryNamed(graph, id)).filter((id): id is string => id !== undefined);
    if (node?.kind === "feature" && entries.length > 0) graph.apply({ nodes: [{ ...node, capabilities: entries }] });
  }
  return { applied, refused };
}

/** An entry by its id, or by its name alone - `calc_cli.cli.main`, `add` - when one entry has it. */
function entryNamed(graph: Graph, given: string): string | undefined {
  if (graph.node(given)?.kind === "entry") return given;
  const named = graph.all("entry").filter((entry) => entry.name === given.trim() || entry.name === given.trim().replace(/^`|`$/g, ""));
  return named.length === 1 ? named[0]!.id : undefined;
}

/**
 * A feature's capabilities and their helpers: the shaper's naming when it gave one, else every entry a caller invokes
 * - a command, a route, a screen, a callable export - a capability, and the rest of its entries helpers.
 */
export function capabilitiesOf(graph: Graph, feature: string): { capabilities: GraphNode[]; helpers: GraphNode[] } {
  const entries = graph.into(feature, "seeds", "attaches").map((edge) => graph.node(edge.from)).filter((entry): entry is GraphNode => entry !== undefined);
  const named = graph.node(feature)?.capabilities;
  const invoked = (entry: GraphNode) => (named !== undefined ? named.includes(entry.id) : ["command", "route", "screen"].includes(entry.type ?? "") || (entry.type === "export" && (entry.signature ?? "").startsWith("(")));
  return { capabilities: entries.filter(invoked), helpers: entries.filter((entry) => !invoked(entry)) };
}
