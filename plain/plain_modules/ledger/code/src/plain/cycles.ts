// Graph strongly connected components (Tarjan) and elementary cycles (Johnson).

export type Graph<T> = Map<T, Iterable<T>>;

export function stronglyConnectedComponents<T>(graph: Graph<T>): Array<Set<T>> {
  let index = 0;
  const indices = new Map<T, number>();
  const lowlink = new Map<T, number>();
  const onStack = new Set<T>();
  const stack: T[] = [];
  const components: Array<Set<T>> = [];

  function strongConnect(v: T): void {
    indices.set(v, index);
    lowlink.set(v, index);
    index += 1;
    stack.push(v);
    onStack.add(v);

    for (const w of graph.get(v) ?? []) {
      if (!indices.has(w)) {
        strongConnect(w);
        lowlink.set(v, Math.min(lowlink.get(v)!, lowlink.get(w)!));
      } else if (onStack.has(w)) {
        lowlink.set(v, Math.min(lowlink.get(v)!, indices.get(w)!));
      }
    }

    if (lowlink.get(v) === indices.get(v)) {
      const component = new Set<T>();
      while (stack.length > 0) {
        const w = stack.pop()!;
        onStack.delete(w);
        component.add(w);
        if (w === v) break;
      }
      components.push(component);
    }
  }

  for (const node of graph.keys()) {
    if (!indices.has(node)) strongConnect(node);
  }
  return components;
}

function buildSubgraph<T>(graph: Graph<T>, allowed: Set<T>): Map<T, T[]> {
  const sub = new Map<T, T[]>();
  for (const node of allowed) {
    const neighbors: T[] = [];
    for (const next of graph.get(node) ?? []) {
      if (allowed.has(next)) neighbors.push(next);
    }
    sub.set(node, neighbors);
  }
  return sub;
}

function unblockNode<T>(node: T, blocked: Set<T>, blockMap: Map<T, Set<T>>): void {
  const stack: T[] = [node];
  while (stack.length > 0) {
    const current = stack.pop()!;
    if (!blocked.has(current)) continue;
    blocked.delete(current);
    const dependents = blockMap.get(current);
    if (!dependents) continue;
    for (const dep of dependents) stack.push(dep);
    dependents.clear();
  }
}

function hasEdge<T>(sub: Map<T, T[]>, component: Set<T>): boolean {
  if (component.size > 1) return true;
  for (const node of component) {
    if (sub.get(node)?.includes(node)) return true;
  }
  return false;
}

function findLeastComponent<T>(nodes: T[], startIdx: number, indexOf: Map<T, number>, graph: Graph<T>): { least: T; subgraph: Map<T, T[]> } | null {
  const allowed = new Set<T>(nodes.slice(startIdx));
  const sub = buildSubgraph(graph, allowed);
  const sccs = stronglyConnectedComponents(sub);

  let bestIdx = Infinity;
  let bestScc: Set<T> | null = null;
  for (const scc of sccs) {
    if (!hasEdge(sub, scc)) continue;
    for (const node of scc) {
      const idx = indexOf.get(node)!;
      if (idx < bestIdx) {
        bestIdx = idx;
        bestScc = scc;
      }
    }
  }
  if (!bestScc) return null;
  return { least: nodes[bestIdx]!, subgraph: buildSubgraph(sub, bestScc) };
}

export function* simpleCycles<T>(graph: Graph<T>, limit?: number): Generator<T[]> {
  if (limit !== undefined && limit <= 0) return;

  const nodes = [...graph.keys()];
  const indexOf = new Map<T, number>();
  nodes.forEach((n, i) => indexOf.set(n, i));

  let yielded = 0;
  let startIdx = 0;

  while (startIdx < nodes.length) {
    const found = findLeastComponent(nodes, startIdx, indexOf, graph);
    if (!found) break;

    const { least, subgraph } = found;
    const blocked = new Set<T>();
    const blockMap = new Map<T, Set<T>>();
    const path: T[] = [];

    const addBlock = (w: T, v: T): void => {
      let set = blockMap.get(w);
      if (!set) {
        set = new Set<T>();
        blockMap.set(w, set);
      }
      set.add(v);
    };

    const reachedLimit = (): boolean => limit !== undefined && yielded >= limit;

    function* circuit(v: T): Generator<T[], boolean> {
      let foundCycle = false;
      path.push(v);
      blocked.add(v);

      for (const w of subgraph.get(v) ?? []) {
        if (w === least) {
          yield [...path];
          yielded += 1;
          foundCycle = true;
        } else if (!blocked.has(w)) {
          foundCycle = (yield* circuit(w)) || foundCycle;
        }
        if (reachedLimit()) {
          path.pop();
          return true;
        }
      }

      if (foundCycle) unblockNode(v, blocked, blockMap);
      else for (const w of subgraph.get(v) ?? []) addBlock(w, v);

      path.pop();
      return foundCycle;
    }

    yield* circuit(least);
    if (limit !== undefined && yielded >= limit) return;
    startIdx = indexOf.get(least)! + 1;
  }
}
