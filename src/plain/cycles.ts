/**
 * Graph strongly connected components and elementary cycle enumeration.
 * Implements `plain:order-definitions`.
 */

export type Graph<T> = Map<T, Iterable<T>>;

// plain:order-definitions: Tarjan's strongly connected components algorithm
export function stronglyConnectedComponents<T>(graph: Graph<T>): Array<Set<T>> {
  let index = 0;
  const indices = new Map<T, number>();
  const lowlink = new Map<T, number>();
  const onStack = new Set<T>();
  const stack: T[] = [];
  const sccs: Array<Set<T>> = [];

  function strongConnect(v: T): void {
    indices.set(v, index);
    lowlink.set(v, index);
    index++;
    stack.push(v);
    onStack.add(v);

    const neighbors = graph.get(v) ?? [];
    for (const w of neighbors) {
      if (!indices.has(w)) {
        strongConnect(w);
        lowlink.set(v, Math.min(lowlink.get(v)!, lowlink.get(w)!));
      } else if (onStack.has(w)) {
        lowlink.set(v, Math.min(lowlink.get(v)!, indices.get(w)!));
      }
    }

    if (lowlink.get(v) === indices.get(v)) {
      const scc = new Set<T>();
      let w: T;
      do {
        w = stack.pop()!;
        onStack.delete(w);
        scc.add(w);
      } while (w !== v);
      sccs.push(scc);
    }
  }

  for (const v of graph.keys()) {
    if (!indices.has(v)) {
      strongConnect(v);
    }
  }

  return sccs;
}

function buildSubGraph<T>(graph: Graph<T>, allowed: Set<T>): Graph<T> {
  const subGraph: Graph<T> = new Map();
  for (const u of allowed) {
    const filtered: T[] = [];
    for (const w of graph.get(u) ?? []) {
      if (allowed.has(w)) filtered.push(w);
    }
    subGraph.set(u, filtered);
  }
  return subGraph;
}

// plain:order-definitions: enumerate elementary cycles in a directed graph
export function* simpleCycles<T>(graph: Graph<T>, limit?: number): Generator<T[]> {
  let yielded = 0;
  const nodes = Array.from(graph.keys());
  const blocked = new Set<T>();
  const bMap = new Map<T, Set<T>>();
  const stack: T[] = [];

  function unblock(u: T): void {
    blocked.delete(u);
    const bSet = bMap.get(u);
    if (!bSet) return;
    for (const w of Array.from(bSet)) {
      bSet.delete(w);
      if (blocked.has(w)) unblock(w);
    }
  }

  function recordB(w: T, v: T): void {
    let bSet = bMap.get(w);
    if (!bSet) {
      bSet = new Set();
      bMap.set(w, bSet);
    }
    bSet.add(v);
  }

  function recordBlockedFor(v: T, scc: Set<T>): void {
    for (const w of graph.get(v) ?? []) {
      if (scc.has(w)) recordB(w, v);
    }
  }

  function* circuit(v: T, s: T, scc: Set<T>): Generator<T[], boolean> {
    let found = false;
    stack.push(v);
    blocked.add(v);

    for (const w of graph.get(v) ?? []) {
      if (!scc.has(w)) continue;
      if (w === s) {
        yield [...stack];
        yielded++;
        found = true;
      } else if (!blocked.has(w)) {
        if (yield* circuit(w, s, scc)) found = true;
      }
      if (limit !== undefined && yielded >= limit) {
        stack.pop();
        return true;
      }
    }

    if (found) unblock(v);
    else recordBlockedFor(v, scc);

    stack.pop();
    return found;
  }

  for (let i = 0; i < nodes.length; i++) {
    if (limit !== undefined && yielded >= limit) return;
    const s = nodes[i]!;
    const subGraph = buildSubGraph(graph, new Set(nodes.slice(i)));
    const targetScc = stronglyConnectedComponents(subGraph).find((c) => c.has(s));
    if (!targetScc) continue;
    const hasSelfLoop = Array.from(subGraph.get(s) ?? []).includes(s);
    if (targetScc.size === 1 && !hasSelfLoop) continue;

    blocked.clear();
    bMap.clear();
    yield* circuit(s, s, targetScc);
  }
}
