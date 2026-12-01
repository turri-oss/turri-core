import { Type } from "typebox";
import { renderPrompt } from "../../prompts.ts";
import { records, strings, text } from "../agents.ts";
import { kebab } from "../area.ts";
import { sharedName } from "../assemble.ts";
import { submitTool } from "./agent.ts";
import { stepAgent, taskText, type FlowContext } from "./context.ts";
import { ownedBy } from "./features.ts";
import { edgeId, type Fragment, type Graph, type GraphEdge, type GraphNode } from "./graph.ts";
import type { CodeMap } from "../map.ts";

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
 * The modules in build order: each after every module one of its features builds on - by the graph's `builds-on`, and by
 * the code's own imports, a feature's files importing another's - and, where neither decides, in the order the plan
 * gives, core first. A plan whose modules need each other keeps its own order between them. Each module requires the
 * one before it, as turri builds a chain.
 */
export function orderModules(graph: Graph, plan: ModulePlan[], map?: CodeMap): ModulePlan[] {
  const moduleOf = new Map(plan.flatMap((module) => module.features.map((feature) => [feature, module.name] as const)));
  const pseudo = new Map<string, Set<string>>(plan.map((module) => [module.name, new Set<string>()]));
  for (const module of plan) for (const feature of module.features) for (const edge of graph.out(feature, "builds-on")) {
    const other = moduleOf.get(edge.to!);
    if (other !== undefined && other !== module.name) pseudo.get(module.name)!.add(other);
  }
  if (map !== undefined) for (const [feature, others] of importDependencies(graph, map, [...moduleOf.keys()])) {
    for (const other of others) {
      const [mine, theirs] = [moduleOf.get(feature)!, moduleOf.get(other)!];
      if (mine !== theirs) pseudo.get(mine)!.add(theirs);
    }
  }
  // Each next module: the first in the plan's order whose modules before it are all placed - the plan's order kept
  // wherever what builds on what does not decide. Modules that need each other: the first of them in the plan's order.
  const done: string[] = [];
  const left = plan.map((module) => module.name);
  while (left.length > 0) {
    const next = left.find((name) => [...pseudo.get(name)!].every((before) => done.includes(before))) ?? left[0]!;
    done.push(next);
    left.splice(left.indexOf(next), 1);
  }
  const byName = new Map(plan.map((module) => [module.name, module]));
  return done.map((name) => byName.get(name)!);
}

/** The files a feature's code is in: where its behaviours are, and its exports - those that seed it and those attached. */
export function featureFiles(graph: Graph, feature: string): Map<string, number> {
  const files = new Map<string, number>();
  const add = (path: string | undefined) => {
    if (path !== undefined && path !== "") files.set(path, (files.get(path) ?? 0) + 1);
  };
  for (const id of ownedBy(graph, feature)) add(graph.node(id)?.evidence?.path);
  for (const edge of graph.into(feature, "seeds", "attaches")) add(graph.node(edge.from)?.where?.replace(/:\d+$/, ""));
  return files;
}

/**
 * What each feature needs built before it, by the code's own imports: a feature whose files import a file another
 * feature's code is mostly in. The import graph is there whatever the cards linked.
 */
export function importDependencies(graph: Graph, map: CodeMap, features: string[]): Map<string, Set<string>> {
  const filesOf = new Map(features.map((feature) => [feature, featureFiles(graph, feature)]));
  // Each file's feature: the one with most of its code there.
  const ownerOfFile = new Map<string, { feature: string; count: number }>();
  for (const [feature, files] of filesOf) for (const [path, count] of files) if ((ownerOfFile.get(path)?.count ?? 0) < count) ownerOfFile.set(path, { feature, count });
  const imports = new Map(map.files.map((file) => [file.path, file.imports]));
  const needs = new Map<string, Set<string>>();
  for (const [feature, files] of filesOf) {
    const found = new Set<string>();
    for (const path of files.keys()) for (const target of imports.get(path) ?? []) {
      const owner = ownerOfFile.get(target)?.feature;
      if (owner !== undefined && owner !== feature) found.add(owner);
    }
    needs.set(feature, found);
  }
  return needs;
}

/**
 * A feature whose ***plain calls what a later module builds - an operation of the library, a command - moved up to the
 * module that builds the last of it, with what it builds on: a module is built and conformance tested before anything
 * is built on it, so its scenarios can use only what it and the modules below it build. `provides` names each callable
 * by the feature that builds it; `calls` gives what a feature's ***plain calls of them.
 */
export function placeByCalls(
  plan: ModulePlan[],
  provides: Map<string, string>,
  calls: (feature: string) => string[],
  buildsOn: (feature: string) => string[],
): { plan: ModulePlan[]; moves: Array<{ feature: string; from: string; to: string; because: string[] }> } {
  const modules = plan.map((module) => ({ ...module, features: [...module.features] }));
  const moves: Array<{ feature: string; from: string; to: string; because: string[] }> = [];
  const indexOf = () => new Map(modules.flatMap((module, at) => module.features.map((feature) => [feature, at] as const)));
  // Each move only goes up the chain, so this ends: at most every feature to the last module.
  for (let round = 0; round <= modules.length * modules.reduce((sum, module) => sum + module.features.length, 0); round += 1) {
    const at = indexOf();
    let moved = false;
    for (const [feature, here] of at) {
      const needed = [
        ...calls(feature).flatMap((name) => (provides.has(name) && provides.get(name) !== feature && at.has(provides.get(name)!) ? [{ at: at.get(provides.get(name)!)!, why: `\`${name}\`` }] : [])),
        ...buildsOn(feature).flatMap((other) => (at.has(other) ? [{ at: at.get(other)!, why: other }] : [])),
      ];
      const target = Math.max(here, ...needed.map((item) => item.at));
      if (target <= here) continue;
      modules[here]!.features = modules[here]!.features.filter((candidate) => candidate !== feature);
      modules[target]!.features.push(feature);
      moves.push({ feature, from: modules[here]!.name, to: modules[target]!.name, because: needed.filter((item) => item.at === target).map((item) => item.why) });
      moved = true;
      break;
    }
    if (!moved) break;
  }
  return { plan: modules.filter((module) => module.features.length > 0), moves };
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

/** Past this many features, the concerns are a tree: groups of `MODULE_GROUP` neighbours, then a root that merges them. */
export const MODULE_TREE = 40;
export const MODULE_GROUP = 20;

export const MERGE_TOOL = {
  name: "submit_capture_concerns_merged",
  label: "Submit the merged concerns",
  description: "Merge the concerns the groups found: those that are the same concern in different groups become one module, named for it. Every concern goes into exactly one module. Call it once.",
  parameters: Type.Object({
    modules: Type.Array(Type.Object({ name: Type.String({ description: "Short kebab-case, the concern." }), concern: Type.String(), from: Type.Array(Type.String({ description: "The groups' concerns it merges, by name, as listed." })) })),
  }),
  convert: (params: Record<string, unknown>) => records(params.modules).map((item) => ({ name: kebab(text(item.name)) || text(item.name), concern: text(item.concern), from: strings(item.from) })),
};

/** Step 7: one feature is one module, with no agent; a few features one agent; many a tree of them, a root merging the groups' concerns. */
export async function modulesStep(context: FlowContext, part: string, features: string[]): Promise<ModulePlan[]> {
  if (features.length > MODULE_TREE) return modulesTree(context, part, features);
  return modulesOf(context, part, features, `modules ${part}`);
}

/** The tree: each group of neighbouring features gathered into concerns, then the concerns that are one merged by a root. */
async function modulesTree(context: FlowContext, part: string, features: string[]): Promise<ModulePlan[]> {
  const ordered = buildOrder(context.graph, features).flat();
  const groups: string[][] = [];
  for (let at = 0; at < ordered.length; at += MODULE_GROUP) groups.push(ordered.slice(at, at + MODULE_GROUP));
  const proposed = (await Promise.all(groups.map((group, at) => modulesOf(context, part, group, `modules ${part} ${at + 1}`)))).flatMap((plan, at) => plan.map((module) => ({ ...module, name: `${module.name}@${at + 1}` })));
  const task = taskText("facts", renderPrompt("capture/graph/modules-merge"), [`<part>\n${part}\n</part>`, `<the groups' concerns>\n${proposed.map((module) => `- ${module.name}: ${module.concern} (${module.features.length} features)`).join("\n")}\n</the groups' concerns>`]);
  const names = proposed.map((module) => module.name);
  const made = await context.store.run({ step: "modules", task: `modules ${part} root`, inputs: { task }, model: context.tiers["capture-analysis"] }, async (meter) => {
    const submit = submitTool(MERGE_TOOL);
    const { answer } = await stepAgent(context, { label: `modules ${part} root`, tier: "capture-analysis", effort: "medium", task, reads: false, rules: false, tools: [submit.tool] }, meter, (session) =>
      session.untilHolds("", submit, (merged) => {
        const used = merged.flatMap((module) => module.from);
        return [...names.filter((name) => !used.includes(name)).map((name) => `${name} is in no module.`), ...used.filter((name, at) => used.indexOf(name) !== at).map((name) => `${name} is in two modules.`), ...used.filter((name) => !names.includes(name)).map((name) => `${name} is no concern of the groups.`)];
      }),
    );
    return { value: answer ?? proposed.map((module) => ({ name: module.name.replace(/@\d+$/, ""), concern: module.concern, from: [module.name] })), ok: answer !== undefined };
  });
  const plan = made.value.map((module) => ({ name: module.name, concern: module.concern, features: ordered.filter((feature) => proposed.some((group) => module.from.includes(group.name) && group.features.includes(feature))) }));
  return orderModules(context.graph, uniqueNames(plan), context.map);
}

function uniqueNames(plan: ModulePlan[]): ModulePlan[] {
  const taken = new Set<string>();
  return plan.map((module) => {
    let name = module.name;
    for (let n = 2; taken.has(name); n += 1) name = `${module.name}-${n}`;
    taken.add(name);
    return { ...module, name };
  });
}

/** One agent gathers some features into concerns; code orders them. */
async function modulesOf(context: FlowContext, part: string, features: string[], label: string): Promise<ModulePlan[]> {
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
  const made = await context.store.run({ step: "modules", task: label, inputs: { task }, model: context.tiers["capture-analysis"] }, async (meter) => {
    const submit = submitTool(MODULES_TOOL);
    const { answer } = await stepAgent(context, { label, tier: "capture-analysis", effort: "medium", task, reads: false, rules: false, tools: [submit.tool] }, meter, (session) =>
      session.untilHolds("", submit, (plan) => modulePlanProblems(plan, features, cycles, reserved)),
    );
    // A plan that never held: one module, the part's - what the order alone gives.
    return { value: answer ?? [{ name: kebab(part) || "main", concern: `everything of ${part}`, features: ordered }], ok: answer !== undefined };
  });
  return orderModules(graph, made.value.map((module) => ({ ...module, features: ordered.filter((feature) => module.features.includes(feature)) })), context.map);
}
