import { Type } from "typebox";
import { renderPrompt } from "../../prompts.ts";
import { records, strings, text } from "../agents.ts";
import { kebab } from "../area.ts";
import { sharedName } from "../assemble.ts";
import { submitTool } from "./agent.ts";
import { stepAgent, taskText, type FlowContext } from "./context.ts";
import { ownedBy } from "./features.ts";
import { edgeId, type Fragment, type Graph, type GraphEdge, type GraphNode } from "./graph.ts";

/**
 * Step 7 of the graph capture (docs/capture.md, "7. Modules"): the order is code - features sorted so each comes after
 * those it builds on, two that need each other in one module - and the concerns are agents: features that share concepts
 * gathered into a concern a person looks for in one file. One feature is one module, with no agent; a few features one
 * agent, the root; many a tree of them, each merging its neighbours' concerns.
 */

/** Features in build order: those each builds on first, a cycle kept together. */
export function buildOrder(graph: Graph, features: string[]): string[][] {
  const index = new Map(features.map((id, at) => [id, at]));
  const after = new Map(features.map((id) => [id, graph.out(id, "builds-on").map((edge) => edge.to!).filter((to) => index.has(to))]));
  // Tarjan's strongly connected components: a cycle is one group; the groups come out each after what it builds on.
  let counter = 0;
  const order = new Map<string, number>();
  const low = new Map<string, number>();
  const stack: string[] = [];
  const onStack = new Set<string>();
  const groups: string[][] = [];
  const visit = (id: string) => {
    order.set(id, counter);
    low.set(id, counter);
    counter += 1;
    stack.push(id);
    onStack.add(id);
    for (const next of after.get(id) ?? []) {
      if (!order.has(next)) {
        visit(next);
        low.set(id, Math.min(low.get(id)!, low.get(next)!));
      } else if (onStack.has(next)) low.set(id, Math.min(low.get(id)!, order.get(next)!));
    }
    if (low.get(id) === order.get(id)) {
      const group: string[] = [];
      let member: string;
      do {
        member = stack.pop()!;
        onStack.delete(member);
        group.push(member);
      } while (member !== id);
      groups.push(group.sort((a, b) => index.get(a)! - index.get(b)!));
    }
  };
  for (const id of features) if (!order.has(id)) visit(id);
  return groups;
}

export interface ModulePlan {
  name: string;
  concern: string;
  features: string[];
}

export const MODULES_TOOL = {
  name: "submit_capture_concerns",
  label: "Submit the concerns",
  description: "Gather the features into concerns - each what a person looks for in one ***plain file - every feature in exactly one. The harness orders them by what builds on what.",
  parameters: Type.Object({
    modules: Type.Array(
      Type.Object({
        name: Type.String({ description: "Short kebab-case, the concern: `arithmetic`, `output-formatting`." }),
        concern: Type.String({ description: "A line: what a person looks for in it." }),
        features: Type.Array(Type.String(), { description: "Its features, by id." }),
      }),
    ),
  }),
  convert: (params: Record<string, unknown>): ModulePlan[] => records(params.modules).map((item) => ({ name: kebab(text(item.name)) || text(item.name), concern: text(item.concern), features: strings(item.features) })),
};

/** A plan that does not hold: a feature in no module or two, a name taken, a cycle cut across modules. */
export function modulePlanProblems(plan: ModulePlan[], features: string[], cycles: string[][], reserved: Set<string>): string[] {
  const problems: string[] = [];
  const where = new Map<string, string>();
  const names = new Set<string>();
  for (const module of plan) {
    if (module.name === "" || reserved.has(module.name)) problems.push(`\`${module.name}\` cannot name a module: name it for its concern.`);
    if (names.has(module.name)) problems.push(`Two modules are named \`${module.name}\`.`);
    names.add(module.name);
    for (const feature of module.features) {
      if (!features.includes(feature)) problems.push(`${feature} is no feature.`);
      else if (where.has(feature)) problems.push(`${feature} is in ${where.get(feature)} and ${module.name}: each feature is in one module.`);
      where.set(feature, module.name);
    }
  }
  for (const feature of features) if (!where.has(feature)) problems.push(`${feature} is in no module.`);
  for (const cycle of cycles.filter((group) => group.length > 1)) {
    const modules = new Set(cycle.map((feature) => where.get(feature)));
    if (modules.size > 1) problems.push(`${cycle.join(", ")} need each other: put them in one module.`);
  }
  return problems;
}

/**
 * The modules in build order: each after every module one of its features builds on; a plan whose modules need each
 * other gathered into one. Each module requires the one before it, as turri builds a chain.
 */
export function orderModules(graph: Graph, plan: ModulePlan[]): ModulePlan[] {
  const moduleOf = new Map(plan.flatMap((module) => module.features.map((feature) => [feature, module.name] as const)));
  const pseudo = new Map<string, Set<string>>(plan.map((module) => [module.name, new Set<string>()]));
  for (const module of plan) for (const feature of module.features) for (const edge of graph.out(feature, "builds-on")) {
    const other = moduleOf.get(edge.to!);
    if (other !== undefined && other !== module.name) pseudo.get(module.name)!.add(other);
  }
  const done: string[] = [];
  const visiting = new Set<string>();
  const visit = (name: string) => {
    if (done.includes(name) || visiting.has(name)) return;
    visiting.add(name);
    for (const before of [...pseudo.get(name)!].sort()) visit(before);
    visiting.delete(name);
    done.push(name);
  };
  for (const module of plan) visit(module.name);
  const byName = new Map(plan.map((module) => [module.name, module]));
  return done.map((name) => byName.get(name)!);
}

/** The modules as nodes: `holds` their features, `requires` the one before. */
export function moduleFragment(plan: ModulePlan[], made_by: string): Fragment {
  const nodes: GraphNode[] = [];
  const edges: GraphEdge[] = [];
  plan.forEach((module, at) => {
    const id = `module:${module.name}`;
    nodes.push({ id, kind: "module", made_by, status: "active", name: module.name, concern: module.concern });
    for (const feature of module.features) edges.push({ id: edgeId("holds", id, feature), from: id, to: feature, kind: "holds", made_by, status: "active" });
    if (at > 0) edges.push({ id: edgeId("requires", id, `module:${plan[at - 1]!.name}`), from: id, to: `module:${plan[at - 1]!.name}`, kind: "requires", made_by, status: "active" });
  });
  return { nodes, edges };
}

/** Step 7: one feature is one module; more go to an agent - a tree of them past what one should see - and code orders them. */
export async function modulesStep(context: FlowContext, part: string, features: string[]): Promise<ModulePlan[]> {
  const graph = context.graph;
  const cycles = buildOrder(graph, features);
  const ordered = cycles.flat();
  if (features.length === 0) return [];
  if (features.length === 1) {
    const only = graph.node(features[0]!)!;
    return [{ name: kebab(only.name ?? part) || part, concern: only.about ?? "", features }];
  }
  const line = (id: string) => {
    const node = graph.node(id)!;
    const owned = ownedBy(graph, id).length;
    const builds = graph.out(id, "builds-on").map((edge) => edge.to!);
    return `- ${id} - ${node.about ?? ""} (${owned} behaviour${owned === 1 ? "" : "s"}${builds.length > 0 ? `; builds on ${builds.join(", ")}` : ""})`;
  };
  const task = taskText("facts", renderPrompt("capture/graph/modules"), [`<part>\n${part}\n</part>`, `<features, in build order>\n${ordered.map(line).join("\n")}\n</features, in build order>`]);
  const reserved = new Set([sharedName(part)]);
  const made = await context.store.run({ step: "modules", task: `modules ${part}`, inputs: { task }, model: context.tiers["capture-analysis"] }, async (meter) => {
    const submit = submitTool(MODULES_TOOL);
    const { answer } = await stepAgent(context, { label: `modules ${part}`, tier: "capture-analysis", effort: "medium", task, reads: false, rules: false, tools: [submit.tool] }, meter, (session) =>
      session.untilHolds("", submit, (plan) => modulePlanProblems(plan, features, cycles, reserved)),
    );
    // A plan that never held: one module, the part's - what the order alone gives.
    return { value: answer ?? [{ name: kebab(part) || "main", concern: `everything of ${part}`, features: ordered }], ok: answer !== undefined };
  });
  return orderModules(graph, made.value.map((module) => ({ ...module, features: ordered.filter((feature) => module.features.includes(feature)) })));
}
