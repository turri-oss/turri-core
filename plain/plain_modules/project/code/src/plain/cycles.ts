export type Graph<T> = Map<T, Iterable<T>>;

// :Plain: func-id: order-definitions
export function stronglyConnectedComponents<T>(graph: Graph<T>): Array<Set<T>> {
  let index = 0;
  const indices = new Map<T, number>();
  const lowlink = new Map<T, number>();
  const onStack = new Set<T>();
  const stack: T[] = [];
  const components: Array<Set<T>> = [];

  function strongConnect(node: T): void {
    indices.set(node, index);
    lowlink.set(node, index);
    index++;
    stack.push(node);
    onStack.add(node);

    for (const neighbor of graph.get(node) ?? []) {
      if (!indices.has(neighbor)) {
        strongConnect(neighbor);
        lowlink.set(node, Math.min(lowlink.get(node)!, lowlink.get(neighbor)!));
      } else if (onStack.has(neighbor)) {
        lowlink.set(node, Math.min(lowlink.get(node)!, indices.get(neighbor)!));
      }
    }

    if (lowlink.get(node) === indices.get(node)) {
      const component = new Set<T>();
      while (stack.length > 0) {
        const member = stack.pop()!;
        onStack.delete(member);
        component.add(member);
        if (member === node) break;
      }
      components.push(component);
    }
  }

  for (const node of graph.keys()) {
    if (!indices.has(node)) strongConnect(node);
  }
  return components;
}

function inducedSubgraph<T>(graph: Graph<T>, allowed: Set<T>): Map<T, T[]> {
  const sub = new Map<T, T[]>();
  for (const node of allowed) {
    const edges: T[] = [];
    for (const next of graph.get(node) ?? []) {
      if (allowed.has(next)) edges.push(next);
    }
    sub.set(node, edges);
  }
  return sub;
}

function unblock<T>(node: T, blocked: Set<T>, blockMap: Map<T, Set<T>>): void {
  const stack: T[] = [node];
  while (stack.length > 0) {
    const current = stack.pop()!;
    if (!blocked.delete(current)) continue;
    const waiting = blockMap.get(current);
    if (!waiting) continue;
    for (const item of waiting) stack.push(item);
    waiting.clear();
  }
}

function addBlockWaiters<T>(node: T, neighbors: T[], blockMap: Map<T, Set<T>>): void {
  for (const next of neighbors) {
    let waiting = blockMap.get(next);
    if (!waiting) {
      waiting = new Set<T>();
      blockMap.set(next, waiting);
    }
    waiting.add(node);
  }
}

function collectFromComponent<T>(start: T, sub: Map<T, T[]>, limit: number | undefined, emitted: { count: number }): T[][] {
  const found: T[][] = [];
  const blocked = new Set<T>();
  const blockMap = new Map<T, Set<T>>();
  const path: T[] = [];
  const reachedLimit = () => limit !== undefined && emitted.count >= limit;

  function circuit(node: T): boolean {
    if (reachedLimit()) return false;
    let closed = false;
    path.push(node);
    blocked.add(node);

    const neighbors = sub.get(node) ?? [];
    for (const next of neighbors) {
      if (reachedLimit()) break;
      if (next === start) {
        found.push([...path]);
        emitted.count++;
        closed = true;
      } else if (!blocked.has(next) && circuit(next)) {
        closed = true;
      }
    }

    if (closed) unblock(node, blocked, blockMap);
    else addBlockWaiters(node, neighbors, blockMap);
    path.pop();
    return closed;
  }

  circuit(start);
  return found;
}

// :Plain: func-id: order-definitions
export function* simpleCycles<T>(graph: Graph<T>, limit?: number): Generator<T[]> {
  const nodes = [...graph.keys()];
  const remaining = new Set<T>(nodes);
  const emitted = { count: 0 };

  for (const start of nodes) {
    if (limit !== undefined && emitted.count >= limit) return;
    const sub = inducedSubgraph(graph, remaining);
    const sccs = stronglyConnectedComponents(sub);
    const component = sccs.find((scc) => scc.has(start));
    if (component && (component.size > 1 || (sub.get(start) ?? []).includes(start))) {
      const compSub = inducedSubgraph(sub, component);
      const cycles = collectFromComponent(start, compSub, limit, emitted);
      for (const cycle of cycles) yield cycle;
    }
    remaining.delete(start);
  }
}
