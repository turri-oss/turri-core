import { kebab } from "../area.ts";
import { edgeId, invariants, type Fragment, type Graph, type GraphEdge, type GraphNode, type Operation } from "./graph.ts";

/**
 * Step 6 of the graph capture (docs/capture.md, "6. Features"): arithmetic on the graph, no model. From each interface
 * entry, reach follows the way effects travel and collects every behaviour it sets off; a behaviour reached from one
 * feature's entries is that feature's, one reached from several a feature of its own the others refer to, one reached
 * from none plumbing - or, seen by a user, a signal for the steward. Then the operations that reorganise the feature
 * layer - merge, split, move, drop, create - each recorded with who made it and why, the invariants checked after it.
 */

/**
 * Every behaviour a node sets off: `exposes` forward; `uses` forward, then `in` backwards, from a symbol to the
 * behaviours inside it; through a state from its writers to its readers, from who emits to who listens, from who
 * invokes a name to who registered it - never from a reader back to its writers. An entry's own state is crossed both
 * ways: what a config key does is its readers and its writers alike.
 */
export function reach(graph: Graph, start: string): Set<string> {
  const found = new Set<string>();
  const queue: string[] = [];
  const behaviour = (id: string) => {
    if (found.has(id) || graph.node(id)?.kind !== "behaviour") return;
    found.add(id);
    queue.push(id);
  };
  const intoSymbol = (symbol: string) => {
    for (const edge of graph.into(symbol, "in")) behaviour(edge.from);
  };
  const start_ = graph.node(start);
  if (start_ === undefined) return found;
  if (start_.kind === "behaviour") behaviour(start);
  for (const edge of graph.out(start, "exposes")) behaviour(edge.to!);
  for (const edge of graph.out(start, "names")) {
    const named = graph.node(edge.to!);
    if (named?.kind === "symbol") intoSymbol(named.id);
    if (named?.kind === "state") for (const touch of graph.into(named.id, "reads", "writes", "emits", "listens", "registers", "invokes")) behaviour(touch.from);
  }
  while (queue.length > 0) {
    const id = queue.shift()!;
    for (const edge of graph.out(id)) {
      if (edge.to === undefined) continue;
      if (edge.kind === "uses") intoSymbol(edge.to);
      else if (edge.kind === "writes") for (const reader of graph.into(edge.to, "reads")) behaviour(reader.from);
      else if (edge.kind === "emits") for (const listener of graph.into(edge.to, "listens")) behaviour(listener.from);
      else if (edge.kind === "invokes") for (const registrar of graph.into(edge.to, "registers")) behaviour(registrar.from);
    }
  }
  return found;
}

export interface ProposedFeature {
  id: string;
  name: string;
  about: string;
  entries: string[];
  behaviours: string[];
  /** A library's exports with nothing of their own to do - an exception class, a record type - that its behaviours raise, return or use. */
  attached?: string[];
  /** Why code formed it so. */
  why: string;
}

/** Of all behaviours reached, the share past which an entry is the whole program's: it keeps only what nothing narrower reaches. */
const BROAD = 0.8;

/**
 * The first proposal, by code: entries into features - one entry whose exposed behaviours all sit in another's reach is
 * a facet of it (an option of its command) and joins it - then each behaviour given its owner.
 */
export function proposeFeatures(graph: Graph): { features: ProposedFeature[]; unreached: string[]; ruled: string[] } {
  const all = graph.all("entry").filter((entry) => entry.excluded === undefined);
  // A library's export with nothing of its own to do - an exception class, a record type, one the cards link to no
  // behaviour - is no feature: what it is raised for, or what its fields hold, is the contract of the code that raises or
  // returns it. It is attached to the features whose behaviours use it (below), and seeds none.
  const bare = new Set(all.filter((entry) => isBareExport(graph, entry)).map((entry) => entry.id));
  const entries = all.filter((entry) => !bare.has(entry.id));
  const reaches = new Map(entries.map((entry) => [entry.id, reach(graph, entry.id)]));
  const exposed = new Map(entries.map((entry) => [entry.id, new Set(graph.out(entry.id, "exposes").map((edge) => edge.to!))]));
  const ruled = new Set(graph.edgesOf("instance").filter((edge) => graph.node(edge.from) !== undefined).map((edge) => edge.to!));
  const reachable = new Set([...reaches.values()].flatMap((set) => [...set]));
  const broad = new Set(entries.filter((entry) => reachable.size >= 5 && reaches.get(entry.id)!.size >= BROAD * reachable.size && entries.length > 1).map((entry) => entry.id));
  // Union-find: an entry joins the one whose reach holds everything it exposes - a facet of it.
  const parent = new Map(entries.map((entry) => [entry.id, entry.id]));
  const find = (id: string): string => (parent.get(id) === id ? id : find(parent.get(id)!));
  const sorted = [...entries].sort((a, b) => reaches.get(b.id)!.size - reaches.get(a.id)!.size || a.id.localeCompare(b.id));
  for (const entry of sorted) {
    const mine = exposed.get(entry.id)!;
    const reachMine = reaches.get(entry.id)!;
    // A command is a feature of its own; its options, arguments and settings go by their names (below). What is left -
    // an export, an event - is a facet of another entry when all it sets off lies within that one's reach.
    if (broad.has(entry.id) || ["command", "route", "option", "argument", "env", "other"].includes(entry.type ?? "")) continue;
    // A facet: what it exposes all lies within a narrower-than-broad entry's reach, and that one is not a facet of it. A
    // library's export never joins another package's: `calc_lib.sum` is the library's, however much of it `calc_cli`'s
    // main reaches - the layers stay apart.
    const host = sorted.find((other) => other.id !== entry.id && !broad.has(other.id) && samePackage(entry, other) && (mine.size > 0 ? [...mine].every((id) => reaches.get(other.id)!.has(id)) : reachMine.size > 0 && [...reachMine].every((id) => reaches.get(other.id)!.has(id))) && reaches.get(other.id)!.size > reachMine.size);
    if (host !== undefined) parent.set(find(entry.id), find(host.id));
  }
  // A command and its options are one feature. An option several commands take - `--template-dir` of `check` and of
  // `parse` - and the config key or variable of its name are one feature of their own, which the commands refer to.
  const normal = (name: string | undefined) => (name ?? "").replace(/^-+/, "").replace(/_/g, "-").toLowerCase();
  const commandNamed = (name: string) => entries.find((other) => other.type === "command" && (other.name === name || name.endsWith(` ${other.name}`)));
  const settings = new Map<string, typeof entries>();
  for (const entry of entries.filter((candidate) => candidate.type === "option" || candidate.type === "env" || candidate.type === "other")) settings.set(normal(entry.name), [...(settings.get(normal(entry.name)) ?? []), entry]);
  for (const named of settings.values()) {
    const commands = new Set(named.filter((entry) => entry.command !== undefined).map((entry) => entry.command!));
    const host = commands.size === 1 ? commandNamed([...commands][0]!) : undefined;
    for (const entry of named) {
      if (host !== undefined) parent.set(find(entry.id), find(host.id));
      else if (entry !== named[0]) parent.set(find(entry.id), find(named[0]!.id));
    }
  }
  for (const entry of entries.filter((candidate) => candidate.type === "argument" && candidate.command !== undefined)) {
    const host = commandNamed(entry.command!);
    if (host !== undefined) parent.set(find(entry.id), find(host.id));
  }
  const groups = new Map<string, string[]>();
  for (const entry of entries) groups.set(find(entry.id), [...(groups.get(find(entry.id)) ?? []), entry.id]);
  // Who reaches each behaviour, by group; the broad groups only where nothing narrower does.
  const reachedBy = new Map<string, Set<string>>();
  for (const [root, members] of groups) {
    for (const member of members) for (const id of reaches.get(member)!) if (!ruled.has(id)) reachedBy.set(id, new Set([...(reachedBy.get(id) ?? []), root]));
  }
  const features = new Map<string, ProposedFeature>();
  const featureOf = (root: string) => {
    let feature = features.get(root);
    if (feature === undefined) {
      const members = groups.get(root)!;
      const named = graph.node(root)!;
      feature = { id: `feature:${kebab(named.name ?? root) || "feature"}`, name: kebab(named.name ?? root) || "feature", about: "", entries: members, behaviours: [], why: members.length > 1 ? `from ${members.join(", ")}: the others' reach lies within the first's` : `from ${root}` };
      features.set(root, feature);
    }
    return feature;
  };
  for (const root of groups.keys()) featureOf(root);
  const shared = new Map<string, string[]>();
  // What a group reaches, all its entries together: a group whose reach holds another's whole is broader than it.
  const groupReach = new Map([...groups].map(([root, members]) => [root, new Set(members.flatMap((member) => [...reaches.get(member)!]))]));
  const within = (inner: Set<string>, outer: Set<string>) => inner.size < outer.size && [...inner].every((id) => outer.has(id));
  for (const [id, roots] of reachedBy) {
    const narrow = [...roots].filter((root) => !groups.get(root)!.some((member) => broad.has(member)));
    const candidates = narrow.length > 0 ? narrow : [...roots];
    // The whole program reaches everything and keeps only what nothing narrower reaches.
    const owners = candidates.filter((root) => !candidates.some((other) => other !== root && within(groupReach.get(other)!, groupReach.get(root)!)));
    if (owners.length === 1) featureOf(owners[0]!).behaviours.push(id);
    else {
      const key = owners.sort().join("+");
      shared.set(key, [...(shared.get(key) ?? []), id]);
    }
  }
  // Reached from several: a feature of its own, named after where most of its behaviours sit.
  for (const [key, behaviours] of shared) {
    const name = sharedName(graph, behaviours);
    const roots = key.split("+");
    features.set(`shared:${key}`, { id: `feature:${name}`, name, about: "", entries: [], behaviours, why: `reached from ${roots.length} features: ${roots.map((root) => featureOf(root).name).join(", ")}` });
  }
  const unreached = graph
    .all("behaviour")
    .map((node) => node.id)
    .filter((id) => !reachedBy.has(id) && !ruled.has(id));
  // A feature that owns no behaviour has nothing of its own to write: its entries join the feature that owns what they
  // reach - a command whose code another entry's feature holds is written there, once, not again from outside.
  for (const [root, feature] of [...features]) {
    if (feature.behaviours.length > 0 || feature.entries.length === 0) continue;
    const owners = new Map<ProposedFeature, number>();
    for (const member of feature.entries) for (const id of reaches.get(member) ?? []) {
      const owner = [...features.values()].find((candidate) => candidate !== feature && candidate.behaviours.includes(id));
      if (owner !== undefined) owners.set(owner, (owners.get(owner) ?? 0) + 1);
    }
    // An owner of its own package first: the CLI's main never joins the library it calls.
    const own = (candidate: ProposedFeature) => candidate.entries.some((id) => feature.entries.some((member) => samePackage(graph.node(id)!, graph.node(member)!) && graph.node(id)?.type === "export" && graph.node(member)?.type === "export"));
    const host = [...owners].sort((a, b) => Number(own(b[0])) - Number(own(a[0])) || b[1] - a[1])[0]?.[0] ?? nearestOwner(graph, feature, [...features.values()]);
    if (host === undefined) continue;
    host.entries.push(...feature.entries);
    host.why = `${host.why}; joined by ${feature.entries.join(", ")}, which own nothing of their own`;
    features.delete(root);
  }
  // Each bare export, to the features whose behaviours use it - raise it, build it, return it.
  const ownerOf = new Map([...features.values()].flatMap((feature) => feature.behaviours.map((id) => [id, feature] as const)));
  for (const id of bare) {
    const users = new Set(
      graph
        .out(id, "names")
        .flatMap((edge) => graph.into(edge.to!, "uses"))
        .map((edge) => ownerOf.get(edge.from))
        .filter((feature): feature is ProposedFeature => feature !== undefined),
    );
    for (const feature of users) feature.attached = [...(feature.attached ?? []), id];
  }
  const result = uniqueIds([...features.values()]);
  for (const feature of result) feature.about = aboutOf(graph, feature);
  return { features: result, unreached, ruled: [...ruled] };
}

/** Whether two entries may be one feature: any two but exports of different packages - a library's and its client's. */
function samePackage(a: GraphNode, b: GraphNode): boolean {
  if (a.type !== "export" || b.type !== "export") return true;
  return (a.name ?? "").split(".")[0] === (b.name ?? "").split(".")[0];
}

/**
 * The feature that owns the behaviour nearest where an empty feature's entries are defined, in the same file: a command
 * `if args[0] == "add":` whose branch the card linked to no entry is the feature's that owns that branch's code.
 */
function nearestOwner(graph: Graph, feature: ProposedFeature, features: ProposedFeature[]): ProposedFeature | undefined {
  let best: { owner: ProposedFeature; distance: number } | undefined;
  for (const member of feature.entries) {
    const [path, line] = (graph.node(member)?.where ?? "").split(/:(?=\d+$)/);
    if (path === undefined || line === undefined) continue;
    for (const owner of features) {
      if (owner === feature) continue;
      for (const id of owner.behaviours) {
        const evidence = graph.node(id)?.evidence;
        if (evidence?.path !== path) continue;
        const distance = Math.abs(evidence.line - Number(line));
        if (best === undefined || distance < best.distance) best = { owner, distance };
      }
    }
  }
  return best?.owner;
}

/**
 * Whether an export has nothing of its own to do: an exception class, whose behaviour is where it is raised; or one the
 * cards set off no behaviour of - a record type, a constant.
 */
export function isBareExport(graph: Graph, entry: GraphNode): boolean {
  if (entry.type !== "export") return false;
  if (/^class\b[^(]*\((?:[\w.]*\.)?\w*(?:Exception|Error)\)/.test(entry.signature ?? "") || /(?:Error|Exception)$/.test(entry.name ?? "")) return true;
  // A constant - no call, no class - holds what a capability uses: `HELP_TEXT` is the help command's.
  const signature = entry.signature?.trim() ?? "";
  if (!signature.startsWith("(") && !signature.startsWith("class") && !/^[\w.]+\s*\(/.test(signature)) return true;
  return reach(graph, entry.id).size === 0;
}

function sharedName(graph: Graph, behaviours: string[]): string {
  const counts = new Map<string, number>();
  for (const id of behaviours) {
    const symbol = graph.out(id, "in")[0]?.to;
    const name = symbol !== undefined ? (graph.node(symbol)?.name ?? "") : "";
    if (name !== "") counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  const top = [...counts].sort((a, b) => b[1] - a[1])[0]?.[0];
  return kebab(top?.replace(/^_+/, "") ?? "") || "shared";
}

function uniqueIds(features: ProposedFeature[]): ProposedFeature[] {
  const taken = new Set<string>();
  for (const feature of features) {
    let name = feature.name;
    for (let n = 2; taken.has(name); n += 1) name = `${feature.name}-${n}`;
    taken.add(name);
    feature.name = name;
    feature.id = `feature:${name}`;
  }
  return features.filter((feature) => feature.behaviours.length > 0 || feature.entries.length > 0);
}

/** A feature's line: what a user does, from its entries and its first behaviours a user sees. */
function aboutOf(graph: Graph, feature: ProposedFeature): string {
  const entries = feature.entries.map((id) => graph.node(id)).filter((node): node is GraphNode => node !== undefined);
  const seen = feature.behaviours.map((id) => graph.node(id)).filter((node) => node?.visible === "user");
  const lead = entries.length > 0 ? `${entries.map((entry) => `${entry.type} \`${entry.name}\``).join(", ")}: ` : "";
  return `${lead}${(seen[0] ?? graph.node(feature.behaviours[0] ?? ""))?.text ?? ""}`.trim();
}

/** The proposal as nodes and edges: features, `seeds` from their entries, `owns` to their behaviours, plumbing marked. */
export function featureFragment(graph: Graph, proposal: { features: ProposedFeature[]; unreached: string[] }, made_by: string): Fragment {
  const nodes: GraphNode[] = [];
  const edges: GraphEdge[] = [];
  for (const feature of proposal.features) {
    nodes.push({ id: feature.id, kind: "feature", made_by, status: "active", name: feature.name, about: feature.about, phase: "proposed", why: feature.why });
    for (const entry of feature.entries) edges.push({ id: edgeId("seeds", entry, feature.id), from: entry, to: feature.id, kind: "seeds", made_by, status: "active" });
    for (const entry of feature.attached ?? []) edges.push({ id: edgeId("attaches", entry, feature.id), from: entry, to: feature.id, kind: "attaches", made_by, status: "active", why: "an export with nothing of its own to do, used by this feature's behaviours" });
    for (const behaviour of feature.behaviours) edges.push({ id: edgeId("owns", feature.id, behaviour), from: feature.id, to: behaviour, kind: "owns", made_by, status: "active" });
  }
  for (const id of proposal.unreached) {
    const node = graph.node(id)!;
    // Seen by no user and set off by no entry: plumbing. Seen by one: the steward's to settle - until then, plumbing too.
    nodes.push({ ...node, plumbing: node.visible === "user" ? "reached from no entry - a user sees it, so the steward looks at it" : "reached from no entry, and no user sees it" });
  }
  return { nodes, edges };
}

/** Features that build on each other, by code: A builds on B when a behaviour A owns links to something B's behaviours sit in or touch. */
export function featureEdges(graph: Graph): GraphEdge[] {
  const ownerOf = new Map<string, string>();
  for (const edge of graph.edgesOf("owns")) if (graph.node(edge.from) !== undefined) ownerOf.set(edge.to!, edge.from);
  const found = new Map<string, GraphEdge>();
  for (const [behaviour, owner] of ownerOf) {
    for (const edge of graph.out(behaviour)) {
      if (edge.to === undefined || edge.kind === "in") continue;
      const reached = edge.kind === "uses" ? graph.into(edge.to, "in").map((item) => item.from) : graph.into(edge.to).filter((item) => item.from !== behaviour && item.kind !== "reads").map((item) => item.from);
      for (const other of reached) {
        const otherOwner = ownerOf.get(other);
        if (otherOwner === undefined || otherOwner === owner) continue;
        const id = edgeId("builds-on", owner, otherOwner);
        found.set(id, { id, from: owner, to: otherOwner, kind: "builds-on", made_by: "code", status: "active", why: `${behaviour} ${edge.kind} ${edge.to}` });
      }
    }
  }
  return [...found.values()];
}

/**
 * A behaviour an interface entry makes happen directly is that entry's feature's, never only a case of a rule: the rule
 * says how it is done everywhere, the feature what it does. Such an `instance` edge is taken back, with why.
 */
export function exposedInstances(graph: Graph): Fragment {
  const exposed = new Set(graph.edgesOf("exposes").filter((edge) => graph.node(edge.from) !== undefined).map((edge) => edge.to!));
  const taken = graph.edgesOf("instance").filter((edge) => exposed.has(edge.to!));
  return {
    edges: taken.map((edge) => ({ ...edge, status: "removed" as const, why: "an interface entry makes it happen directly: its feature's, not only the rule's case" })),
    ops: taken.length > 0 ? [{ op: "move" as const, by: "code", why: "behaviours an entry makes happen directly are its feature's, not only a rule's case", behaviours: taken.map((edge) => edge.to!) }] : [],
  };
}

/** The behaviours a feature owns, by id. */
export function ownedBy(graph: Graph, feature: string): string[] {
  return graph.out(feature, "owns").map((edge) => edge.to!);
}

/**
 * The operations that reorganise the feature layer, each a fragment: what it changes and the operation recorded. Merge
 * and drop only while no ***plain is written for the feature; the invariants are checked by the caller after each.
 */
export const featureOps = {
  merge(graph: Graph, from: string, into: string, by: string, why: string): Fragment {
    const gone = graph.node(from);
    if (gone === undefined || graph.node(into) === undefined) return {};
    if (gone.phase === "written") throw new Error(`${from} is written: merging it would throw away ***plain already paid for`);
    const edges: GraphEdge[] = [];
    for (const edge of graph.out(from, "owns")) {
      edges.push({ ...edge, status: "removed", why: `merged into ${into}` });
      edges.push({ id: edgeId("owns", into, edge.to!), from: into, to: edge.to!, kind: "owns", made_by: by, status: "active" });
    }
    for (const edge of graph.into(from, "seeds")) {
      edges.push({ ...edge, status: "removed", why: `merged into ${into}` });
      edges.push({ id: edgeId("seeds", edge.from, into), from: edge.from, to: into, kind: "seeds", made_by: by, status: "active" });
    }
    return { nodes: [{ ...gone, status: "removed", why: `merged into ${into}: ${why}` }], edges, ops: [{ op: "merge", by, why, feature: from, into }] };
  },
  split(graph: Graph, feature: string, groups: Array<{ name: string; about: string; behaviours: string[]; entries?: string[] }>, by: string, why: string): Fragment {
    const node = graph.node(feature);
    if (node === undefined) return {};
    const nodes: GraphNode[] = [{ ...node, status: "removed", why: `split: ${why}` }];
    const edges: GraphEdge[] = [...graph.out(feature, "owns"), ...graph.into(feature, "seeds")].map((edge) => ({ ...edge, status: "removed" as const, why: `split: ${why}` }));
    for (const group of groups) {
      const id = `feature:${kebab(group.name) || "part"}`;
      nodes.push({ id, kind: "feature", made_by: by, status: "active", name: kebab(group.name), about: group.about, phase: "proposed", why: `split from ${feature}` });
      for (const behaviour of group.behaviours) edges.push({ id: edgeId("owns", id, behaviour), from: id, to: behaviour, kind: "owns", made_by: by, status: "active" });
      for (const entry of group.entries ?? []) edges.push({ id: edgeId("seeds", entry, id), from: entry, to: id, kind: "seeds", made_by: by, status: "active" });
    }
    return { nodes, edges, ops: [{ op: "split", by, why, feature, behaviours: groups.flatMap((group) => group.behaviours) }] };
  },
  move(graph: Graph, behaviour: string, to: string, by: string, why: string): Fragment {
    const edges: GraphEdge[] = graph.into(behaviour, "owns").map((edge) => ({ ...edge, status: "removed" as const, why: `moved to ${to}` }));
    edges.push({ id: edgeId("owns", to, behaviour), from: to, to: behaviour, kind: "owns", made_by: by, status: "active" });
    const node = graph.node(behaviour);
    const nodes = node?.plumbing !== undefined ? [{ ...node, plumbing: undefined }] : [];
    return { nodes, edges, ops: [{ op: "move", by, why, into: to, behaviours: [behaviour] }] };
  },
  drop(graph: Graph, feature: string, by: string, why: string): Fragment {
    const node = graph.node(feature);
    if (node === undefined) return {};
    if (node.phase === "written") throw new Error(`${feature} is written: dropping it would throw away ***plain already paid for`);
    const owned = graph.out(feature, "owns");
    return {
      nodes: [{ ...node, status: "removed", why: `dropped: ${why}` }, ...owned.map((edge) => ({ ...graph.node(edge.to!)!, plumbing: `its feature ${feature} was dropped: ${why}` }))],
      edges: [...owned, ...graph.into(feature, "seeds")].map((edge) => ({ ...edge, status: "removed" as const, why: `dropped: ${why}` })),
      ops: [{ op: "drop", by, why, feature, behaviours: owned.map((edge) => edge.to!) }],
    };
  },
  create(graph: Graph, name: string, about: string, behaviours: string[], by: string, why: string, entries: string[] = []): Fragment {
    const id = `feature:${kebab(name) || "feature"}`;
    const edges: GraphEdge[] = [];
    for (const behaviour of behaviours) {
      for (const edge of graph.into(behaviour, "owns")) edges.push({ ...edge, status: "removed", why: `moved to ${id}` });
      edges.push({ id: edgeId("owns", id, behaviour), from: id, to: behaviour, kind: "owns", made_by: by, status: "active" });
    }
    for (const entry of entries) edges.push({ id: edgeId("seeds", entry, id), from: entry, to: id, kind: "seeds", made_by: by, status: "active" });
    const nodes: GraphNode[] = [{ id, kind: "feature", made_by: by, status: "active", name: kebab(name), about, phase: "proposed", why }];
    for (const behaviour of behaviours) {
      const node = graph.node(behaviour);
      if (node?.plumbing !== undefined) nodes.push({ ...node, plumbing: undefined });
    }
    return { nodes, edges, ops: [{ op: "create", by, why, feature: id, behaviours }] };
  },
};

/** Apply an operation, and check what must always hold: it is refused, with why, when it breaks an invariant. */
export function applyOp(graph: Graph, fragment: Fragment): string[] {
  const before = { nodes: new Map(graph.nodes), edges: new Map(graph.edges), ops: graph.ops.length };
  const was = new Set(invariants(graph, { owners: true }));
  graph.apply(fragment);
  const broken = invariants(graph, { owners: true }).filter((problem) => !was.has(problem));
  if (broken.length === 0) return [];
  graph.nodes.clear();
  for (const [id, node] of before.nodes) graph.nodes.set(id, node);
  graph.edges.clear();
  for (const [id, edge] of before.edges) graph.edges.set(id, edge);
  graph.ops.splice(before.ops);
  return broken;
}

export type { Operation };
