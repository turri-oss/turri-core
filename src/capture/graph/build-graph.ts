import { renderPrompt } from "../../prompts.ts";
import { briefBlock, codebaseBlock, stepAgent, taskText, type FlowContext } from "./context.ts";
import { CARD_TOOL, CardIndex, cardFragment, cardProblems, definitionsIn, edgeFragment, edgeTools, inEdges, needsText, type Card } from "./cards.ts";
import { submitTool } from "./agent.ts";
import type { Fragment, GraphNode } from "./graph.ts";
import { carry, chunkFiles, chunkText, folderTree, SORT_TOOL, sortFiles, sortProblems, type Chunk, type Sorted, type SortRule } from "./sort.ts";
import type { Meter } from "./tasks.ts";
import { chunkLibrary, libraryOf } from "./library.ts";

/**
 * Steps 1 to 3 of the graph capture: the files sorted, the carried ones copied, the rest chunked; a card per source chunk;
 * the edges between them. What comes out is the graph's first layer, which every later step works from.
 */

export interface GraphBuilt {
  sorted: Sorted;
  chunks: Chunk[];
  cards: Card[];
  index: CardIndex;
  /** Paths carried into the base folder. */
  carried: string[];
  leftOut: Array<{ path: string; why: string }>;
}

/** Step 1: the regex's fates, corrected by one agent shown the folders alone. */
export async function sortStep(context: FlowContext): Promise<{ sorted: Sorted; rules: SortRule[] }> {
  const tree = folderTree(context.map);
  const task = taskText("facts", renderPrompt("capture/graph/sort"), [codebaseBlock(context.root), `<folders>\n${tree}\n</folders>`, briefBlock(context)]);
  const result = await context.store.run({ step: "sort", task: "sort", inputs: { task }, model: context.tiers["capture-analysis"] }, async (meter) => {
    const submit = submitTool(SORT_TOOL);
    const { answer } = await stepAgent(context, { label: "sort", tier: "capture-analysis", effort: "low", task, reads: false, rules: false, tools: [submit.tool] }, meter, (session) =>
      session.untilHolds("", submit, (rules) => sortProblems(context.map, rules)),
    );
    // A sort that never held keeps the regex's fates: every path still has one.
    return { value: answer ?? [], ok: answer !== undefined };
  });
  const sorted = sortFiles(context.map, result.value);
  const fileNodes: GraphNode[] = [...sorted.fates].filter(([, fate]) => fate.fate !== "capture").map(([path, fate]) => ({ id: `file:${path}`, kind: "file", made_by: "sort", status: "active", path, fate: fate.fate, fate_why: fate.why }));
  context.graph.apply({ nodes: fileNodes });
  return { sorted, rules: result.value };
}

/** Steps 2 and 3: a card per source chunk, all at once; then, past one chunk, each card's needs linked across chunks. */
export async function cardsStep(context: FlowContext, chunks: Chunk[], options: { edges: boolean; published?: (card: Card) => void }): Promise<{ cards: Card[]; index: CardIndex }> {
  const sources = chunks.filter((chunk) => chunk.type === "source");
  const index = new CardIndex();
  const cross = sources.length > 1 && options.edges;
  // The one barrier of the flow: the other end of an edge must be there to link to.
  let left = sources.length;
  let release: () => void = () => {};
  const everyCard = new Promise<void>((resolve) => {
    release = resolve;
    if (left === 0) resolve();
  });
  const publish = (card: Card) => {
    index.add(card);
    options.published?.(card);
    left -= 1;
    if (left === 0) release();
  };
  const cards = await Promise.all(sources.map((chunk) => cardOf(context, chunk, index, { cross, publish, everyCard })));
  // The symbols the edge passes found that no card listed, at their definitions' lines.
  context.graph.apply({ nodes: index.found.map((item) => ({ id: `sym:${item.path}#${item.name}`, kind: "symbol" as const, made_by: "edges", status: "active" as const, name: item.name, file: item.path, lines: [item.line, item.line] as [number, number] })) });
  context.graph.apply({ edges: inEdges(context.graph.all("behaviour"), context.graph.all("symbol"), "code") });
  return { cards, index };
}

async function cardOf(context: FlowContext, chunk: Chunk, index: CardIndex, wait: { cross: boolean; publish: (card: Card) => void; everyCard: Promise<void> }): Promise<Card> {
  const label = `card ${chunk.id.replace(/^chunk:source:/, "")}`;
  const task = taskText("facts", renderPrompt("capture/graph/card"), [
    codebaseBlock(context.root),
    `<your chunk ${chunk.id}>\n${chunkText(context.root, chunk)}\n</your chunk ${chunk.id}>`,
    definitionsBlock(context.root, chunk),
    libraryBlock(context, chunk),
    `<the codebase's folders>\n${folderTree(context.map)}\n</the codebase's folders>`,
  ]);
  const model = context.tiers["capture-analysis"];
  const session: Meter = { cost: 0, sentBack: 0, problems: [] };
  const empty = (why: string): Card => ({ chunk: chunk.id, summary: why, symbols: [], states: [], behaviours: [], concepts: [], needs: [], interface: [], patterns: [] });
  const holder = { card: empty("its card was never made") };
  let published = false;
  const submit = submitTool(CARD_TOOL);
  const edges = edgeTools(context.root, index, holder);
  // What one phase of the session spent, on its own task's meter.
  const phase = async <T>(meter: Meter, work: () => Promise<T>): Promise<T> => {
    const before = { cost: session.cost, sentBack: session.sentBack, problems: session.problems.length };
    try {
      return await context.pacer(model).run(work);
    } finally {
      meter.cost += session.cost - before.cost;
      meter.sentBack += session.sentBack - before.sentBack;
      meter.problems.push(...session.problems.slice(before.problems));
      if (session.session !== undefined) meter.session = session.session;
    }
  };
  // A card's agent goes on in its session to link its needs: the card, then - once every card is there - its edges.
  const tools = wait.cross ? [submit.tool, ...edges.tools, edges.submit.tool] : [submit.tool];
  try {
    await stepAgent(context, { label, tier: "capture-analysis", effort: "medium", task, reads: true, rules: false, tools, paced: false, gate: "cards" }, session, async (agent) => {
      const made = await context.store.run({ step: "cards", task: label, inputs: { task }, model }, async (meter) => {
        const { answer } = await phase(meter, () => agent.untilHolds("", submit, (given) => cardProblems(context.root, context.map, chunk, given, chunkLibrary(context.root, libraryOf(context.map), chunk)), wait.cross ? [submit.name] : undefined));
        const value: Card = answer !== undefined ? { ...answer, chunk: chunk.id } : empty("its card did not hold");
        return { value, fragment: cardFragment(value, chunk, `task:cards/${label}`, context.map), ok: answer !== undefined };
      });
      holder.card = made.value;
      context.graph.apply(made.fragment);
      published = true;
      wait.publish(holder.card);
      if (!wait.cross || holder.card.needs.length === 0) return;
      await wait.everyCard;
      const message = renderPrompt("capture/graph/edges", { needs: needsText(holder.card) });
      const digest = [...index.cards.values()].map((item) => ({ chunk: item.chunk, summary: item.summary, symbols: item.symbols.map((symbol) => symbol.name), states: item.states.map((state) => state.name) }));
      const linked = await context.store.run({ step: "edges", task: `edges ${label.slice("card ".length)}`, inputs: { task, card: holder.card, cards: digest, message }, model }, async (meter) => {
        const { answer } = await phase(meter, () => agent.untilHolds(message, edges.submit, () => edges.check(), [...edges.tools.map((tool) => tool.name), edges.submit.name]));
        return { value: answer ?? edges.answer, fragment: edgeFragment(holder.card, answer ?? edges.answer, `task:edges/${label}`), ok: answer !== undefined };
      });
      context.graph.apply(linked.fragment);
    });
  } catch (error) {
    // A card that failed outright is an empty one: the capture goes on, and the report counts what it has.
    context.tracker.said(`${label} failed: ${error instanceof Error ? error.message : String(error)} - its chunk has no card`);
  } finally {
    // A card that failed outright still lets the others past the barrier.
    if (!published) wait.publish(holder.card);
  }
  return holder.card;
}

/** The public top-level definitions the harness found in a chunk: each goes on its card - the check that sends a card back for one left out, said up front. */
function definitionsBlock(root: string, chunk: Chunk): string {
  const found = definitionsIn(root, chunk);
  return found.length === 0 ? "" : `<what your chunk defines, as the harness found it>\n${found.map((item) => `- \`${item.name}\` (${item.path}:${item.line})`).join("\n")}\nEach goes in your card's symbols, with its lines.\n</what your chunk defines, as the harness found it>`;
}

/** The library's public names the chunk defines: each goes on its card as an export - the check that sends a card back for one left out, said up front. */
function libraryBlock(context: FlowContext, chunk: Chunk): string {
  const found = chunkLibrary(context.root, libraryOf(context.map), chunk);
  return found.length === 0 ? "" : renderPrompt("capture/graph/card-library", { names: found.map((item) => `- \`${item.row}\` (${item.path}:${item.line})`).join("\n") });
}

/** Step 1 whole: sorted, carried and chunked. */
export async function sortCarryChunk(context: FlowContext): Promise<{ sorted: Sorted; chunks: Chunk[]; carried: string[]; leftOut: Array<{ path: string; why: string }> }> {
  const { sorted } = await sortStep(context);
  const carried = [...sorted.fates].filter(([, fate]) => fate.fate === "carry").map(([path]) => path);
  // Carried at once: nothing waits for them, and no agent reads them as code.
  carry(context.map, context.plainDir, carried);
  const leftOut = [...sorted.fates].filter(([, fate]) => fate.fate === "leave-out").map(([path, fate]) => ({ path, why: fate.why }));
  const chunks = chunkFiles(context.map, sorted);
  context.graph.apply({ nodes: chunks.filter((chunk) => chunk.type !== "source").map((chunk) => ({ id: chunk.id, kind: "chunk" as const, made_by: "sort", status: "active" as const, files: chunk.files, type: chunk.type })) });
  return { sorted, chunks, carried, leftOut };
}

/** A card done again, on the writing tier, told what the steward saw: its facts replace the old card's. */
export async function redoCard(context: FlowContext, chunk: Chunk, note: string): Promise<void> {
  const label = `card ${chunk.id.replace(/^chunk:source:/, "")} again`;
  const task = taskText("facts", renderPrompt("capture/graph/card"), [
    codebaseBlock(context.root),
    `<your chunk ${chunk.id}>\n${chunkText(context.root, chunk)}\n</your chunk ${chunk.id}>`,
    libraryBlock(context, chunk),
    `<what the steward saw>\nAn earlier card of this chunk looked off: ${note}\n</what the steward saw>`,
  ]);
  const made = await context.store.run({ step: "cards", task: label, inputs: { task }, model: context.tiers.capture }, async (meter) => {
    const submit = submitTool(CARD_TOOL);
    const { answer } = await stepAgent(context, { label, tier: "capture", effort: "medium", task, reads: true, rules: false, tools: [submit.tool] }, meter, (session) =>
      session.untilHolds("", submit, (given) => cardProblems(context.root, context.map, chunk, given, chunkLibrary(context.root, libraryOf(context.map), chunk))),
    );
    if (answer === undefined) return { value: undefined, ok: false };
    const value: Card = { ...answer, chunk: chunk.id };
    return { value, fragment: cardFragment(value, chunk, `task:cards/${label}`, context.map), ok: true };
  });
  if (made.value === undefined || made.fragment === undefined) return;
  const kept = new Set((made.fragment.nodes ?? []).map((node) => node.id));
  const stale = context.graph.all("behaviour").filter((node) => node.made_by === `task:cards/card ${chunk.id.replace(/^chunk:source:/, "")}` && !kept.has(node.id));
  context.graph.apply({ nodes: stale.map((node) => ({ ...node, status: "removed" as const, why: "the card was redone at the steward's word" })) });
  context.graph.apply(made.fragment);
  context.graph.apply({ edges: inEdges(context.graph.all("behaviour"), context.graph.all("symbol"), "code") });
}
