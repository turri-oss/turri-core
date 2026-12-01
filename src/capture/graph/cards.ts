import { Type } from "typebox";
import { records, strings, text } from "../agents.ts";
import type { CodeMap } from "../map.ts";
import { graphTool, submitTool, type Submit } from "./agent.ts";
import { inFiles, linesOfFile, nearLine, quoteProblem } from "./evidence-check.ts";
import { edgeId, LINK_KINDS, type Evidence, type Fragment, type GraphEdge, type GraphNode, type LinkKind } from "./graph.ts";
import type { LibraryName } from "./library.ts";
import type { Chunk } from "./sort.ts";

/**
 * Steps 2 and 3 of the graph capture (docs/capture.md): a card per source chunk - what it defines, does, offers and
 * needs, and the concepts and key data it works with, every literal grepped at the line it cites - then, once every card
 * is there, the same agent in the same session turns each need that reaches another chunk into an edge, with tools that
 * search the published cards. The edges inside a chunk come with its card: each behaviour's links to the symbols and
 * state of its own chunk. One chunk has no other card to search, and no second pass.
 */

export interface CardLink {
  kind: LinkKind;
  /** A symbol or a state on the card, by name, or a file's path for `loads`. */
  to: string;
  why: string;
  evidence: Evidence;
  carries: string[];
}

export interface CardBehaviour {
  /** The card's own name for it, `b1`: what its links, needs and interface leads refer to. */
  id: string;
  text: string;
  evidence: Evidence;
  visible: "user" | "internal";
  links: CardLink[];
}

export interface Card {
  chunk: string;
  summary: string;
  symbols: Array<{ name: string; path: string; type: string; from: number; to: number; summary: string; key: boolean }>;
  states: Array<{ type: string; name: string; summary: string; evidence: Evidence }>;
  behaviours: CardBehaviour[];
  concepts: Array<{ name: string; definition: string; codeWords: string[] }>;
  needs: Array<{ behaviour: string; kind: LinkKind; what: string; why: string; evidence: Evidence }>;
  /** For a library's export, `signature` is its parameters and result as the code declares them. */
  interface: Array<{ type: string; name: string; path: string; line: number; behaviours: string[]; signature?: string }>;
  patterns: Array<{ text: string; evidence: Evidence }>;
}

const EvidenceSchema = (what: string) =>
  Type.Object(
    {
      path: Type.String({ description: "The file, relative to the codebase." }),
      line: Type.Number({ description: "The line, as numbered in the chunk or the file." }),
      quote: Type.String({ description: "The code at that line, copied exactly - a part of the line is enough." }),
    },
    { description: what },
  );

const LinkSchema = Type.Object({
  kind: Type.String({ description: `One of ${LINK_KINDS.join(", ")}.` }),
  to: Type.String({ description: "A symbol of this card by its name, a state of this card by its name, or - for loads - the path of the file loaded." }),
  why: Type.String({ description: "A few words: what for." }),
  carries: Type.Array(Type.String(), { description: "The concepts and key data that go along it." }),
  evidence: EvidenceSchema("The line that does it: the call, the read, the write, the load."),
});

export const CARD_TOOL = {
  name: "submit_capture_card",
  label: "Submit the card",
  description: "Hand over your chunk's card: what it defines, does, offers and needs, every fact citing the line that shows it. Call it once; the harness checks each quote at its line.",
  parameters: Type.Object({
    summary: Type.String({ description: "One line: what this chunk is for." }),
    symbols: Type.Array(
      Type.Object({
        name: Type.String({ description: "Exactly as the code names it: `add`, `Calculator.run`." }),
        path: Type.String(),
        type: Type.String({ description: "function, class, type, constant, record or variable." }),
        lines: Type.String({ description: "Its definition's lines: `12-30`." }),
        summary: Type.String({ description: "A few words." }),
        key: Type.Boolean({ description: "Key data: a type, record or variable that holds or carries state between chunks." }),
      }),
    ),
    states: Type.Array(
      Type.Object({
        type: Type.String({ description: "config, env, file, event, name, context or table." }),
        name: Type.String({ description: "The literal, exactly: the config key, the variable, the file's path, the event's or tool's name." }),
        summary: Type.String(),
        evidence: EvidenceSchema("Where this chunk reads, writes, emits, registers or defines it."),
      }),
      { description: "What chunks share without calling each other: config keys, environment variables, files, events, names registered or invoked, context, tables." },
    ),
    behaviours: Type.Array(
      Type.Object({
        id: Type.String({ description: "b1, b2, ..." }),
        text: Type.String({ description: "One thing the chunk does that can be observed, a sentence." }),
        visible: Type.String({ description: "user: a user or client could see it; internal: only the code does." }),
        evidence: EvidenceSchema("The line that does it."),
        links: Type.Array(LinkSchema, { description: "What it acts on in this chunk: its symbols and states, and files it loads." }),
      }),
    ),
    concepts: Type.Array(
      Type.Object({
        name: Type.String({ description: "The idea, in the domain's words: `conformance tests`, `operand`." }),
        definition: Type.String({ description: "One sentence." }),
        code_words: Type.Array(Type.String(), { description: "The literals the code uses for it." }),
      }),
    ),
    needs: Type.Array(
      Type.Object({
        behaviour: Type.String({ description: "The behaviour that needs it: b1." }),
        kind: Type.String({ description: `One of ${LINK_KINDS.join(", ")}.` }),
        what: Type.String({ description: "What it reaches in another chunk of this codebase: `loop.ts#bringUp`, the config key `conformance-tests`." }),
        why: Type.String(),
        evidence: EvidenceSchema("The line in this chunk that reaches out."),
      }),
      { description: "What its behaviours reach in other chunks of this codebase - never a library's." },
    ),
    interface: Type.Array(
      Type.Object({
        type: Type.String({ description: "command, argument, option, route, env, config, event, export or other." }),
        name: Type.String({ description: "Exactly as the code has it; a library's export by the import path its clients use: `app.settings.load_settings`." }),
        path: Type.String(),
        line: Type.Number(),
        behaviours: Type.Array(Type.String(), { description: "The behaviours using it makes happen: b1, b3. For an export, what calling it does, returns and raises." }),
        signature: Type.Optional(Type.String({ description: "For an export: its parameters and what it returns, as the code declares them - `(path: str, strict: bool = False) -> Settings`; a class's fields." })),
      }),
      { description: "What a user or client calls or sets here." },
    ),
    patterns: Type.Array(Type.Object({ text: Type.String({ description: "Done the same way across the code: how an error is written, what every exit code means." }), evidence: EvidenceSchema("One place it is done.") })),
  }),
  convert: (params: Record<string, unknown>): Omit<Card, "chunk"> => ({
    summary: text(params.summary),
    symbols: records(params.symbols).map((item) => {
      const [from, to] = text(item.lines).split(/\s*-\s*/).map(Number);
      return { name: text(item.name), path: text(item.path), type: text(item.type), from: from ?? 0, to: to ?? from ?? 0, summary: text(item.summary), key: item.key === true };
    }),
    states: records(params.states).map((item) => ({ type: text(item.type), name: text(item.name), summary: text(item.summary), evidence: evidenceOf(item.evidence) })),
    behaviours: records(params.behaviours).map((item) => ({
      id: text(item.id),
      text: text(item.text),
      visible: text(item.visible) === "internal" ? "internal" : "user",
      evidence: evidenceOf(item.evidence),
      links: records(item.links).map(linkOf),
    })),
    concepts: records(params.concepts).map((item) => ({ name: text(item.name), definition: text(item.definition), codeWords: strings(item.code_words) })),
    needs: records(params.needs).map((item) => ({ behaviour: text(item.behaviour), kind: text(item.kind) as LinkKind, what: text(item.what), why: text(item.why), evidence: evidenceOf(item.evidence) })),
    interface: records(params.interface).map((item) => ({ type: text(item.type), name: text(item.name), path: text(item.path), line: Number(item.line), behaviours: strings(item.behaviours), ...(text(item.signature) !== "" ? { signature: text(item.signature) } : {}) })),
    patterns: records(params.patterns).map((item) => ({ text: text(item.text), evidence: evidenceOf(item.evidence) })),
  }),
};

export function evidenceOf(value: unknown): Evidence {
  const item = (value !== null && typeof value === "object" ? value : {}) as Record<string, unknown>;
  return { path: text(item.path).replace(/^\.\//, ""), line: Number(item.line), quote: typeof item.quote === "string" ? item.quote : "" };
}

function linkOf(item: Record<string, unknown>): CardLink {
  return { kind: text(item.kind) as LinkKind, to: text(item.to), why: text(item.why), carries: strings(item.carries), evidence: evidenceOf(item.evidence) };
}

const symbolId = (path: string, name: string) => `sym:${path}#${name}`;
const stateId = (type: string, name: string) => `state:${type}:${name}`;

/** What a link on a card points at: a symbol or state of the card, or a file loaded. */
function linkTarget(card: Omit<Card, "chunk">, link: CardLink, map: CodeMap): string | undefined {
  if (link.kind === "loads") {
    const path = link.to.replace(/^\.\//, "");
    return map.files.some((file) => file.path === path) ? `file:${path}` : undefined;
  }
  const symbol = card.symbols.find((candidate) => candidate.name === link.to || `${candidate.path}#${candidate.name}` === link.to);
  if (symbol !== undefined) return symbolId(symbol.path, symbol.name);
  const state = card.states.find((candidate) => candidate.name === link.to);
  return state !== undefined ? stateId(state.type, state.name) : undefined;
}

/** What does not hold on a card: a quote not at its line, a link to nothing on the card, a code word the chunk lacks. */
export function cardProblems(root: string, map: CodeMap, chunk: Chunk, card: Omit<Card, "chunk">, library: LibraryName[] = []): string[] {
  const problems: string[] = [];
  const paths = chunk.files.map((file) => file.path);
  const kinds = new Set<string>(LINK_KINDS);
  if (card.summary === "") problems.push("Give the chunk's summary.");
  if (card.behaviours.length === 0) problems.push("Name the chunk's behaviours: what it does that can be observed, each with its line.");
  const ids = new Set<string>();
  for (const behaviour of card.behaviours) {
    if (ids.has(behaviour.id)) problems.push(`Two behaviours are ${behaviour.id}: give each its own id.`);
    ids.add(behaviour.id);
    const wrong = quoteProblem(root, behaviour.evidence);
    if (wrong !== undefined) problems.push(`Behaviour ${behaviour.id}: ${wrong}.`);
    for (const link of behaviour.links) {
      if (!kinds.has(link.kind)) problems.push(`Behaviour ${behaviour.id}: ${link.kind} is no kind of link - use one of ${LINK_KINDS.join(", ")}.`);
      if (linkTarget(card, link, map) === undefined) problems.push(`Behaviour ${behaviour.id} ${link.kind} \`${link.to}\`: that is no symbol or state on your card${link.kind === "loads" ? ", nor a file of the codebase" : ""} - put it on the card, or make it a need when it is in another chunk.`);
      const at = quoteProblem(root, link.evidence);
      if (at !== undefined) problems.push(`Behaviour ${behaviour.id} ${link.kind} \`${link.to}\`: ${at}.`);
    }
  }
  const listed = new Set(card.symbols.map((symbol) => `${symbol.path}#${symbol.name.split(".")[0]}`));
  const missing = definitionsIn(root, chunk).filter((item) => !listed.has(`${item.path}#${item.name}`));
  if (missing.length > 0) problems.push(`Your chunk defines ${missing.map((item) => `\`${item.name}\` (${item.path}:${item.line})`).join(", ")}, which your card does not list: put each in symbols - other cards link to them.`);
  for (const symbol of card.symbols) {
    if (!map.files.some((file) => file.path === symbol.path)) problems.push(`Symbol ${symbol.name}: ${symbol.path} is not a file of the codebase.`);
    else if (!(symbol.from >= 1 && symbol.to >= symbol.from && [...Array(symbol.to - symbol.from + 1).keys()].some((at) => nearLine(root, symbol.path, symbol.from + at, symbol.name.split(".").at(-1)!, 0))))
      problems.push(`Symbol ${symbol.name}: its name is not in ${symbol.path} at lines ${symbol.from}-${symbol.to}.`);
  }
  for (const state of card.states) {
    const wrong = quoteProblem(root, state.evidence);
    if (wrong !== undefined) problems.push(`State ${state.name}: ${wrong}.`);
    else if (!nearLine(root, state.evidence.path, state.evidence.line, state.name, 3) && state.type !== "context") problems.push(`State ${state.name}: the literal \`${state.name}\` is not near ${state.evidence.path}:${state.evidence.line}.`);
  }
  for (const concept of card.concepts) for (const word of concept.codeWords) if (!inFiles(root, paths, word)) problems.push(`Concept ${concept.name}: the code word \`${word}\` is not in your chunk.`);
  for (const need of card.needs) {
    if (!ids.has(need.behaviour)) problems.push(`A need names ${need.behaviour}, which is no behaviour of the card.`);
    if (!kinds.has(need.kind)) problems.push(`Need \`${need.what}\`: ${need.kind} is no kind of link.`);
    const wrong = quoteProblem(root, need.evidence);
    if (wrong !== undefined) problems.push(`Need \`${need.what}\`: ${wrong}.`);
  }
  // What the library's clients import from this chunk: each an export of the card's interface.
  const exports = card.interface.filter((lead) => lead.type === "export");
  const unlisted = library.filter((item) => !exports.some((lead) => lead.name === item.name || item.name.endsWith(`.${lead.name}`)));
  if (unlisted.length > 0) problems.push(`The library's clients import ${unlisted.map((item) => `\`${item.name}\` (${item.path}:${item.line})`).join(", ")} from your chunk, which your card's interface does not list: put each there as an export, by that import path, with its signature and the behaviours calling it makes happen.`);
  for (const lead of card.interface) {
    // `plain-parser parse` is defined where `parse` is: the last word of a name is what the code has; an export's import path ends in its own name.
    const last = lead.name.trim().split(/\s+/).at(-1)!.replace(/^-+/, "").split("=")[0]!;
    const word = lead.type === "export" ? last.split(".").at(-1)! : last;
    if (!nearLine(root, lead.path, lead.line, word, 3)) problems.push(`Interface \`${lead.name}\`: \`${word}\` is not near ${lead.path}:${lead.line}.`);
    for (const id of lead.behaviours) if (!ids.has(id)) problems.push(`Interface \`${lead.name}\` names ${id}, which is no behaviour of the card.`);
  }
  for (const pattern of card.patterns) {
    const wrong = quoteProblem(root, pattern.evidence);
    if (wrong !== undefined) problems.push(`Pattern "${pattern.text.slice(0, 60)}": ${wrong}.`);
  }
  return problems;
}

/**
 * The public top-level definitions of a chunk, by a pattern a language - Python, JavaScript and TypeScript, Go - for a
 * check of the card, never in its place: a card that leaves one out is sent back, as a reference that leaves out an
 * option the map found is.
 */
export function definitionsIn(root: string, chunk: Chunk): Array<{ path: string; name: string; line: number }> {
  const found: Array<{ path: string; name: string; line: number }> = [];
  for (const piece of chunk.files) {
    const lines = linesOfFile(root, piece.path) ?? [];
    const pattern = /\.py$/.test(piece.path)
      ? /^(?:async\s+def|def|class)\s+([A-Za-z]\w*)/
      : /\.[cm]?[jt]sx?$/.test(piece.path)
        ? /^export\s+(?:default\s+)?(?:async\s+)?(?:function\*?|class|const|let|interface|type|enum)\s+([A-Za-z_$][\w$]*)/
        : /\.go$/.test(piece.path)
          ? /^(?:func(?:\s+\([^)]*\))?|type)\s+([A-Z]\w*)/
          : undefined;
    if (pattern === undefined) continue;
    for (let at = piece.from - 1; at < Math.min(piece.to, lines.length); at += 1) {
      const name = pattern.exec(lines[at]!)?.[1];
      if (name !== undefined) found.push({ path: piece.path, name, line: at + 1 });
    }
  }
  return found;
}

/** A behaviour's node id, by where it is: `bhv:calc.py:24`. */
export function behaviourNodeId(card: Card, id: string): string | undefined {
  const behaviour = card.behaviours.find((candidate) => candidate.id === id);
  return behaviour === undefined ? undefined : `bhv:${behaviour.evidence.path}:${behaviour.evidence.line}${disambiguation(card, behaviour)}`;
}

function disambiguation(card: Card, behaviour: CardBehaviour): string {
  const same = card.behaviours.filter((candidate) => candidate.evidence.path === behaviour.evidence.path && candidate.evidence.line === behaviour.evidence.line);
  return same.length > 1 ? `~${same.indexOf(behaviour) + 1}` : "";
}

/** The card as nodes and edges: the chunk, its behaviours, symbols and states, and the links inside it. */
export function cardFragment(card: Card, chunk: Chunk, made_by: string, map: CodeMap): Fragment {
  const nodes: GraphNode[] = [{ id: chunk.id, kind: "chunk", made_by, status: "active", files: chunk.files, type: chunk.type, summary: card.summary }];
  const edges: GraphEdge[] = [];
  for (const symbol of card.symbols) {
    nodes.push({ id: symbolId(symbol.path, symbol.name), kind: "symbol", made_by, status: "active", name: symbol.name, file: symbol.path, lines: [symbol.from, symbol.to], type: symbol.key ? `${symbol.type} (key data)` : symbol.type, summary: symbol.summary });
  }
  for (const state of card.states) nodes.push({ id: stateId(state.type, state.name), kind: "state", made_by, status: "active", type: state.type, name: state.name, summary: state.summary });
  for (const behaviour of card.behaviours) {
    const id = behaviourNodeId(card, behaviour.id)!;
    nodes.push({ id, kind: "behaviour", made_by, status: "active", text: behaviour.text, evidence: behaviour.evidence, visible: behaviour.visible });
    for (const link of behaviour.links) {
      const to = linkTarget(card, link, map);
      if (to === undefined) continue;
      if (to.startsWith("file:") && !nodes.some((node) => node.id === to)) nodes.push({ id: to, kind: "file", made_by, status: "active", path: to.slice("file:".length) });
      edges.push({ id: edgeId(link.kind, id, to), from: id, to, kind: link.kind, why: link.why, evidence: [link.evidence], carries: link.carries, made_by, status: "active" });
    }
  }
  return { nodes, edges };
}

/** The behaviour `in` symbol edges, by code: each behaviour inside the innermost symbol whose lines hold it. */
export function inEdges(behaviours: GraphNode[], symbols: GraphNode[], made_by: string): GraphEdge[] {
  const edges: GraphEdge[] = [];
  for (const behaviour of behaviours) {
    const at = behaviour.evidence;
    if (at === undefined) continue;
    const holding = symbols
      .filter((symbol) => symbol.file === at.path && symbol.lines !== undefined && symbol.lines[0] <= at.line && at.line <= symbol.lines[1])
      .sort((a, b) => a.lines![1] - a.lines![0] - (b.lines![1] - b.lines![0]));
    const innermost = holding[0];
    if (innermost !== undefined) edges.push({ id: edgeId("in", behaviour.id, innermost.id), from: behaviour.id, to: innermost.id, kind: "in", made_by, status: "active" });
  }
  return edges;
}

/** What one card offers the search: each symbol, state and concept with the words it is found by. */
interface Indexed {
  card: string;
  node: string;
  words: Set<string>;
  line: string;
}

function wordsOf(value: string): string[] {
  return value
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((word) => word.length > 1);
}

/** The published cards, for the edge pass's tools: a search that ranks candidates and never decides, and each card read whole. */
export class CardIndex {
  readonly cards = new Map<string, Card>();
  private items: Indexed[] = [];

  add(card: Card): void {
    this.cards.set(card.chunk, card);
    for (const symbol of card.symbols) this.items.push({ card: card.chunk, node: symbolId(symbol.path, symbol.name), words: new Set([...wordsOf(symbol.name), ...wordsOf(symbol.path), ...wordsOf(symbol.summary)]), line: `symbol \`${symbol.name}\` (${symbol.type}) in ${symbol.path}:${symbol.from}-${symbol.to} - ${symbol.summary}` });
    for (const state of card.states) this.items.push({ card: card.chunk, node: stateId(state.type, state.name), words: new Set([...wordsOf(state.name), ...wordsOf(state.summary), state.name.toLowerCase()]), line: `${state.type} \`${state.name}\` - ${state.summary}` });
    for (const concept of card.concepts) this.items.push({ card: card.chunk, node: card.chunk, words: new Set([...wordsOf(concept.name), ...concept.codeWords.flatMap(wordsOf)]), line: `concept ${concept.name} (${concept.codeWords.join(", ")}) - ${concept.definition}` });
    this.items.push({ card: card.chunk, node: card.chunk, words: new Set(wordsOf(card.summary)), line: `chunk: ${card.summary}` });
  }

  find(query: string, limit = 12): string {
    const words = wordsOf(query);
    const exact = query.trim().toLowerCase();
    const scored = this.items
      .map((item) => ({ item, score: words.filter((word) => item.words.has(word)).length + (item.line.toLowerCase().includes(`\`${exact}\``) ? 3 : 0) }))
      .filter((entry) => entry.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, limit);
    if (scored.length === 0) return `No card matches "${query}". Grep the codebase for it, then read the card of the chunk it is in.`;
    return scored.map(({ item }) => `- ${item.node} - ${item.line} (card ${item.card})`).join("\n");
  }

  read(id: string): string {
    const card = this.cards.get(id) ?? [...this.cards.values()].find((candidate) => candidate.symbols.some((symbol) => symbolId(symbol.path, symbol.name) === id));
    if (card === undefined) return `No card ${id}. Cards are named by their chunk: ${[...this.cards.keys()].slice(0, 20).join(", ")}.`;
    return [
      `card ${card.chunk}: ${card.summary}`,
      "symbols:",
      ...card.symbols.map((symbol) => `- ${symbolId(symbol.path, symbol.name)} - ${symbol.type}, lines ${symbol.from}-${symbol.to}: ${symbol.summary}`),
      "states:",
      ...card.states.map((state) => `- ${stateId(state.type, state.name)} - ${state.summary} (${state.evidence.path}:${state.evidence.line})`),
      "behaviours:",
      ...card.behaviours.map((behaviour) => `- ${behaviourNodeId(card, behaviour.id)} - ${behaviour.text}`),
    ].join("\n");
  }

  /** A symbol an edge pass found that no card listed: its definition's line checked, searchable from now on. */
  readonly found: Array<{ path: string; name: string; line: number }> = [];

  addSymbol(path: string, name: string, line: number): void {
    this.found.push({ path, name, line });
    this.items.push({ card: "found", node: symbolId(path, name), words: new Set([...wordsOf(name), ...wordsOf(path)]), line: `symbol \`${name}\` in ${path}:${line} - found by an edge pass` });
  }

  /** Whether a node an edge points at is on a published card. */
  has(node: string): boolean {
    if (node.startsWith("file:")) return true;
    return this.items.some((item) => item.node === node);
  }
}

/** One edge the edge pass made, or a need it could not connect. */
export interface EdgeAnswer {
  linked: Array<{ need: number; to: string; kind: LinkKind; why: string; carries: string[]; at: Evidence; there: Evidence }>;
  unresolved: Array<{ need: number; why: string }>;
}

/**
 * The edge pass's tools over the published cards: find_cards, read_card, link and unresolved - each link checked at
 * both ends as it is made - and the submit that ends the pass once every need is accounted for.
 */
export function edgeTools(root: string, index: CardIndex, holder: { card: Card }): { tools: ReturnType<typeof graphTool>[]; submit: Submit<EdgeAnswer>; answer: EdgeAnswer; check: () => string[] } {
  const answer: EdgeAnswer = { linked: [], unresolved: [] };
  const needOf = (value: unknown) => Number(value);
  const find = graphTool({
    name: "find_cards",
    label: "Find cards",
    description: "Search the published cards - their symbols, states, concepts and summaries - for what a need reaches. Returns candidates ranked by how well they match, with their node ids; it never decides. Read one with read_card, and the code itself, before you link.",
    parameters: Type.Object({ query: Type.String({ description: "A name or a few words: `bringUp`, `conformance-tests`, `the ledger record`." }) }),
    run: (params) => index.find(text(params.query)),
  });
  const read = graphTool({
    name: "read_card",
    label: "Read a card",
    description: "Read one published card whole: its chunk's symbols, states and behaviours with their node ids. Give a chunk id or a symbol's node id.",
    parameters: Type.Object({ id: Type.String() }),
    run: (params) => index.read(text(params.id)),
  });
  const link = graphTool({
    name: "link",
    label: "Link a need",
    description: "Turn one of your needs into an edge: to a symbol or state node of another card (from find_cards or read_card), with the line in your chunk that reaches out and the line there that it reaches. Both quotes are checked at their lines; a link that does not hold is refused with why.",
    parameters: Type.Object({
      need: Type.Number({ description: "The need's number, as listed." }),
      to: Type.String({ description: "The node id it reaches: sym:path#name, state:type:name or file:path." }),
      kind: Type.String({ description: `One of ${LINK_KINDS.join(", ")}.` }),
      why: Type.String(),
      carries: Type.Array(Type.String(), { description: "The concepts and key data that go along it." }),
      there: EvidenceSchema("The line it reaches: the definition, the read, the listener."),
    }),
    run: (params) => {
      const at = needOf(params.need);
      const need = holder.card.needs[at - 1];
      if (need === undefined) return `There is no need ${params.need}: your needs are numbered 1 to ${holder.card.needs.length}.`;
      const to = text(params.to);
      const there = evidenceOf(params.there);
      const wrong = quoteProblem(root, there) ?? quoteProblem(root, need.evidence);
      if (wrong !== undefined) return `Not linked: ${wrong}.`;
      if (!index.has(to)) {
        // A symbol no card listed: linked to where it is defined, which the harness checks, and added for the others.
        const symbol = /^sym:(.+)#(.+)$/.exec(to);
        if (symbol === null || symbol[1] !== there.path || !there.quote.includes(symbol[2]!.split(".").at(-1)!)) return `${to} is on no published card. Link a symbol no card lists as sym:<path>#<name>, with \`there\` quoting its definition's line - or call unresolved for this need.`;
        index.addSymbol(symbol[1]!, symbol[2]!, there.line);
      }
      const kind = (LINK_KINDS as readonly string[]).includes(text(params.kind)) ? (text(params.kind) as LinkKind) : need.kind;
      answer.linked.push({ need: at, to, kind, why: text(params.why), carries: strings(params.carries), at: need.evidence, there });
      return `Linked need ${at} to ${to}.`;
    },
  });
  const unresolved = graphTool({
    name: "unresolved",
    label: "A need not found",
    description: "Say a need's other end could not be found, with why: it is recorded, and a resolver looks for it later.",
    parameters: Type.Object({ need: Type.Number(), why: Type.String() }),
    run: (params) => {
      const at = needOf(params.need);
      if (holder.card.needs[at - 1] === undefined) return `There is no need ${params.need}.`;
      answer.unresolved.push({ need: at, why: text(params.why) });
      return `Need ${at} recorded as unresolved.`;
    },
  });
  const submit = submitTool({
    name: "submit_capture_edges",
    label: "The edges are done",
    description: "Say your needs are all linked or unresolved. Call it once, when every need is accounted for.",
    parameters: Type.Object({}),
    convert: () => answer,
  });
  const check = () => {
    const done = new Set([...answer.linked.map((item) => item.need), ...answer.unresolved.map((item) => item.need)]);
    const left = holder.card.needs.map((_, at) => at + 1).filter((at) => !done.has(at));
    return left.length === 0 ? [] : [`Needs ${left.join(", ")} are neither linked nor unresolved: link each, or say why its other end could not be found.`];
  };
  return { tools: [find, read, link, unresolved], submit, answer, check };
}

/** The edge pass's result as edges: linked needs, and needs with no `to`, unresolved. */
export function edgeFragment(card: Card, answer: EdgeAnswer, made_by: string): Fragment {
  const edges: GraphEdge[] = [];
  for (const item of answer.linked) {
    const need = card.needs[item.need - 1]!;
    const from = behaviourNodeId(card, need.behaviour);
    if (from === undefined) continue;
    edges.push({ id: edgeId(item.kind, from, item.to), from, to: item.to, kind: item.kind, why: item.why || need.why, evidence: [item.at, item.there], carries: item.carries, made_by, status: "active" });
  }
  for (const item of answer.unresolved) {
    const need = card.needs[item.need - 1]!;
    const from = behaviourNodeId(card, need.behaviour);
    if (from === undefined) continue;
    edges.push({ id: edgeId(need.kind, from, undefined, need.what), from, kind: need.kind, why: `${need.what}: ${item.why}`, evidence: [need.evidence], made_by, status: "unresolved" });
  }
  return { edges };
}

/** The needs of a card, numbered, for its edge pass. */
export function needsText(card: Card): string {
  return card.needs.map((need, at) => `${at + 1}. ${need.behaviour} ${need.kind} ${need.what} - ${need.why} (${need.evidence.path}:${need.evidence.line})`).join("\n");
}
