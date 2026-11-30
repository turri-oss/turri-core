import { Type } from "typebox";
import { renderPrompt } from "../../prompts.ts";
import { record } from "../../regenerate/ledger.ts";
import { records, strings, text } from "../agents.ts";
import { submitTool } from "./agent.ts";
import { edgeFragment, edgeTools, type Card, type CardIndex } from "./cards.ts";
import { stepAgent, taskText, type FlowContext } from "./context.ts";
import { applyOp, featureOps, ownedBy } from "./features.ts";
import type { Graph, GraphNode } from "./graph.ts";

/**
 * The steward (docs/capture.md, "The chat and the steward"): built like the sentinel, a hidden agent on the harness model,
 * a fresh conversation for each thing flagged - but where the sentinel only tells, the steward acts. Code measures a
 * signal; the steward chooses a fix from a short list; code applies it and measures the signal again, twice at most.
 * Still off, the capture goes on as it is and the report says so: it never stops, and never asks. Checkpoint A comes
 * after the graph and the overview's root, B after the features - both before the writers, who are most of the cost.
 */

export type Checkpoint = "A" | "B";

export interface Signal {
  /** What looks off, in turri's words. */
  signal: "unresolved" | "carried-unloaded" | "thin-card" | "concept-unrelated" | "rule-contradicted" | "feature-large" | "features-one" | "unreached-visible" | "module-large";
  /** What it is about: a chunk, a folder, a concept, a rule, a feature or two, a module. */
  item: string;
  /** What code measured, for the steward and the report. */
  measured: string;
  fixes: string[];
}

/** The fixes a steward may choose, by signal (docs/capture.md's table). */
const FIXES: Record<Signal["signal"], string[]> = {
  unresolved: ["resolve", "keep"],
  "carried-unloaded": ["re-sort", "keep"],
  "thin-card": ["redo-card", "keep"],
  "concept-unrelated": ["split-concept", "keep"],
  "rule-contradicted": ["narrow-rule", "drop-rule", "keep"],
  "feature-large": ["split-feature", "keep"],
  "features-one": ["merge", "keep"],
  "unreached-visible": ["create-feature", "plumbing"],
  "module-large": ["split-module", "keep"],
};

/** Past these, a signal fires. */
export const LIMITS = { contradicting: 2, unresolved: 3, thinLinesPerBehaviour: 300, thinMinLines: 150, featureBehaviours: 40, moduleBehaviours: 150, sameSymbols: 0.5 };

/** The signals of checkpoint A: measured on the graph and the overview, by code. */
export function signalsA(graph: Graph, carried: string[]): Signal[] {
  const signals: Signal[] = [];
  const unresolved = graph.unresolved();
  if (unresolved.length >= LIMITS.unresolved) signals.push({ signal: "unresolved", item: "the graph", measured: `${unresolved.length} needs no agent could connect: ${unresolved.slice(0, 12).map((edge) => `${edge.from} ${edge.kind} ${edge.why ?? ""}`).join("; ")}`, fixes: FIXES.unresolved });
  const loaded = new Set(graph.edgesOf("loads").map((edge) => edge.to!.replace(/^file:/, "")));
  const folders = new Map<string, string[]>();
  for (const path of carried) {
    const folder = path.includes("/") ? path.slice(0, path.indexOf("/")) : ".";
    folders.set(folder, [...(folders.get(folder) ?? []), path]);
  }
  for (const [folder, paths] of folders) {
    if (folder === "." || paths.length < 3 || paths.some((path) => loaded.has(path))) continue;
    signals.push({ signal: "carried-unloaded", item: folder, measured: `${paths.length} carried files in ${folder}/ and no behaviour loads any of them`, fixes: FIXES["carried-unloaded"] });
  }
  for (const chunk of graph.all("chunk").filter((node) => node.type === "source")) {
    const lines = (chunk.files ?? []).reduce((sum, file) => sum + file.to - file.from + 1, 0);
    const behaviours = graph.all("behaviour").filter((node) => (chunk.files ?? []).some((file) => node.evidence?.path === file.path && node.evidence.line >= file.from && node.evidence.line <= file.to)).length;
    if (lines >= LIMITS.thinMinLines && behaviours * LIMITS.thinLinesPerBehaviour < lines) signals.push({ signal: "thin-card", item: chunk.id, measured: `${behaviours} behaviour${behaviours === 1 ? "" : "s"} for ${lines} lines`, fixes: FIXES["thin-card"] });
  }
  for (const concept of graph.all("concept")) {
    const chunks = graph.into(concept.id, "about").map((edge) => edge.from);
    if (chunks.length < 2) continue;
    const components = componentsOf(graph, chunks);
    if (components > 1) signals.push({ signal: "concept-unrelated", item: concept.id, measured: `${concept.name} is named by ${chunks.length} chunks in ${components} parts of the graph no edge joins: ${chunks.join(", ")}`, fixes: FIXES["concept-unrelated"] });
  }
  // A rule many cards' patterns contradict, as the overview's root counted them - or one a writer disputed.
  for (const rule of graph.all("rule")) {
    const against = rule.contradicted_by ?? [];
    if (against.length >= LIMITS.contradicting || rule.status === "disputed") signals.push({ signal: "rule-contradicted", item: rule.id, measured: rule.status === "disputed" ? `disputed: ${rule.why ?? ""}` : `${against.length} cards' patterns say otherwise: ${against.join(", ")}`, fixes: FIXES["rule-contradicted"] });
  }
  return signals;
}

/** How many separate parts of the graph some chunks fall in: joined when a behaviour of one links to something of another. */
function componentsOf(graph: Graph, chunks: string[]): number {
  const chunkOf = (path: string, line: number) => graph.all("chunk").find((chunk) => (chunk.files ?? []).some((file) => file.path === path && line >= file.from && line <= file.to))?.id;
  const parent = new Map(chunks.map((chunk) => [chunk, chunk]));
  const find = (id: string): string => (parent.get(id) === id ? id : find(parent.get(id)!));
  for (const edge of graph.edgesOf("uses", "reads", "writes", "emits", "listens", "registers", "invokes")) {
    const from = graph.node(edge.from)?.evidence;
    const to = edge.evidence?.[1] ?? graph.node(edge.to!)?.evidence;
    if (from === undefined || to === undefined) continue;
    const a = chunkOf(from.path, from.line);
    const b = chunkOf(to.path, to.line);
    if (a !== undefined && b !== undefined && parent.has(a) && parent.has(b)) parent.set(find(a), find(b));
  }
  return new Set(chunks.map(find)).size;
}

/** The signals of checkpoint B: measured on the features, by code. */
export function signalsB(graph: Graph): Signal[] {
  const signals: Signal[] = [];
  const features = graph.all("feature");
  for (const feature of features) {
    const owned = ownedBy(graph, feature.id).length;
    if (owned > LIMITS.featureBehaviours) signals.push({ signal: "feature-large", item: feature.id, measured: `${owned} behaviours`, fixes: FIXES["feature-large"] });
  }
  const symbolsOf = (feature: string) => new Set(ownedBy(graph, feature).flatMap((behaviour) => graph.out(behaviour, "in", "uses").map((edge) => edge.to!)));
  for (let at = 0; at < features.length; at += 1) {
    for (let other = at + 1; other < features.length; other += 1) {
      const a = symbolsOf(features[at]!.id);
      const b = symbolsOf(features[other]!.id);
      if (a.size === 0 || b.size === 0) continue;
      const shared = [...a].filter((symbol) => b.has(symbol)).length;
      const jaccard = shared / new Set([...a, ...b]).size;
      if (jaccard >= LIMITS.sameSymbols) signals.push({ signal: "features-one", item: `${features[at]!.id} ${features[other]!.id}`, measured: `their behaviours sit in or use the same code: ${Math.round(jaccard * 100)}% of their symbols shared`, fixes: FIXES["features-one"] });
    }
  }
  const unreached = graph.all("behaviour").filter((node) => node.visible === "user" && node.plumbing?.startsWith("reached from no entry - a user sees it") === true);
  if (unreached.length > 0) signals.push({ signal: "unreached-visible", item: unreached.map((node) => node.id).join(" "), measured: `${unreached.length} behaviour${unreached.length === 1 ? "" : "s"} a user sees that no interface entry reaches: ${unreached.map((node) => `${node.id} "${node.text}"`).join("; ")}`, fixes: FIXES["unreached-visible"] });
  return signals;
}

/** A module too large, measured as soon as step 7 ends. */
export function signalsModules(graph: Graph): Signal[] {
  return graph
    .all("module")
    .map((module) => ({ module, behaviours: graph.out(module.id, "holds").reduce((sum, edge) => sum + ownedBy(graph, edge.to!).length, 0) }))
    .filter((item) => item.behaviours > LIMITS.moduleBehaviours)
    .map((item) => ({ signal: "module-large" as const, item: item.module.id, measured: `${item.behaviours} behaviours`, fixes: FIXES["module-large"] }));
}

export interface Fix {
  fix: string;
  why: string;
  name?: string;
  about?: string;
  groups?: Array<{ name: string; about: string; members: string[] }>;
  fate?: string;
}

const FIX_TOOL = {
  name: "submit_capture_fix",
  label: "Submit the fix",
  description: "The one fix you chose from those listed, with why and what it needs: for a split, its groups and their members; for a new feature, its name and line; for a re-sort, the fate. Call it once.",
  parameters: Type.Object({
    fix: Type.String({ description: "One of the fixes listed." }),
    why: Type.String({ description: "Why, in a line - the person reads it first in the report." }),
    name: Type.Optional(Type.String({ description: "A new feature's or concept's name." })),
    about: Type.Optional(Type.String({ description: "A new feature's line: what a user does; a new concept's definition." })),
    groups: Type.Optional(Type.Array(Type.Object({ name: Type.String(), about: Type.String(), members: Type.Array(Type.String({ description: "Behaviour, feature or chunk ids." })) }))),
    fate: Type.Optional(Type.String({ description: "For re-sort: evidence or leave-out." })),
  }),
  convert: (params: Record<string, unknown>): Fix => ({
    fix: text(params.fix),
    why: text(params.why),
    ...(text(params.name) !== "" ? { name: text(params.name) } : {}),
    ...(text(params.about) !== "" ? { about: text(params.about) } : {}),
    ...(params.groups !== undefined ? { groups: records(params.groups).map((group) => ({ name: text(group.name), about: text(group.about), members: strings(group.members) })) } : {}),
    ...(text(params.fate) !== "" ? { fate: text(params.fate) } : {}),
  }),
};

function fixProblems(signal: Signal, fix: Fix, graph: Graph): string[] {
  const problems: string[] = [];
  if (!signal.fixes.includes(fix.fix)) problems.push(`Choose one of ${signal.fixes.join(", ")}.`);
  if (fix.why === "") problems.push("Say why.");
  if ((fix.fix === "split-feature" || fix.fix === "split-module" || fix.fix === "split-concept") && (fix.groups ?? []).length < 2) problems.push("A split gives two groups or more, each with its members.");
  if (fix.fix === "split-feature") {
    const owned = new Set(ownedBy(graph, signal.item));
    const given = (fix.groups ?? []).flatMap((group) => group.members);
    const missing = [...owned].filter((id) => !given.includes(id));
    if (missing.length > 0) problems.push(`Put every behaviour in a group: ${missing.join(", ")} are in none.`);
  }
  if (fix.fix === "create-feature" && (fix.name === undefined || fix.about === undefined)) problems.push("Give the new feature its name and its line.");
  if (fix.fix === "re-sort" && fix.fate !== "evidence" && fix.fate !== "leave-out") problems.push("Re-sort it as evidence or leave-out.");
  return problems;
}

export interface StewardEnv {
  index: CardIndex;
  /** Redo a card, on a stronger model, with what the steward saw. */
  redoCard: (chunk: string, note: string) => Promise<void>;
  /** Re-sort carried files as evidence or left out. */
  resort: (folder: string, fate: "evidence" | "leave-out", why: string) => void;
  /** Split a concept of the glossary in two. */
  splitConcept: (concept: string, groups: Array<{ name: string; about: string; members: string[] }>) => void;
  /** Narrow or drop a rule. */
  changeRule: (rule: string, fix: Fix) => void;
  /** Split a module's concern. */
  splitModule: (module: string, groups: Array<{ name: string; about: string; members: string[] }>) => void;
}

/** What a checkpoint did, for the report and the chat: each signal, the fix chosen, whether it held when measured again. */
export interface StewardLine {
  checkpoint: Checkpoint;
  signal: string;
  item: string;
  fix?: string;
  why?: string;
  held: boolean;
}

/** A checkpoint in a line, for the chat that started the capture: what the steward found, and what it did. */
export function checkpointLine(which: Checkpoint, lines: StewardLine[]): string {
  if (lines.length === 0) return `checkpoint ${which}: nothing looked off`;
  const said = lines.map((line) => `${SIGNAL_WORDS[line.signal as Signal["signal"]] ?? line.signal} - ${line.fix === undefined ? "no fix held" : `the steward chose ${line.fix}${line.why !== undefined ? `: ${line.why}` : ""}`}${line.held ? "" : " (still off)"}`);
  return `checkpoint ${which}: ${said.join("; ")}`;
}

/** What each signal is, in a few words. */
const SIGNAL_WORDS: Record<Signal["signal"], string> = {
  unresolved: "needs no agent could connect",
  "carried-unloaded": "a carried folder nothing loads",
  "thin-card": "a card with almost nothing",
  "concept-unrelated": "one concept on unrelated code",
  "rule-contradicted": "a rule a writer disputes",
  "feature-large": "a feature too large",
  "features-one": "two features that are one",
  "unreached-visible": "behaviours a user sees that no entry reaches",
  "module-large": "a module too large",
};

/** A checkpoint: each signal to a steward of its own, all at once; each fix applied by code and the signal measured again. */
export async function checkpoint(context: FlowContext, which: Checkpoint, measure: () => Signal[], env: StewardEnv): Promise<StewardLine[]> {
  const lines: StewardLine[] = [];
  let signals = measure();
  for (let round = 1; round <= 2 && signals.length > 0; round += 1) {
    // A steward that fails outright fixes nothing: the capture goes on as it is, and the report says so.
    const fixed = await Promise.all(signals.map((signal) => steward(context, which, signal, round, env).catch((): StewardLine => ({ checkpoint: which, signal: signal.signal, item: signal.item, held: false }))));
    lines.push(...fixed);
    const after = measure();
    for (const line of fixed) line.held = !after.some((signal) => signal.signal === line.signal && signal.item === line.item) || line.fix === "keep" || line.fix === "plumbing";
    signals = after.filter((signal) => !fixed.some((line) => line.signal === signal.signal && line.item === signal.item && (line.fix === "keep" || line.fix === "plumbing")));
  }
  for (const line of lines) record({ kind: "capture.steward", checkpoint: which, signal: line.signal, item: line.item, ...(line.fix !== undefined ? { fix: line.fix } : {}), held: line.held }, { project: context.plainDir });
  context.tracker.said(checkpointLine(which, lines));
  return lines;
}

async function steward(context: FlowContext, which: Checkpoint, signal: Signal, round: number, env: StewardEnv): Promise<StewardLine> {
  const graph = context.graph;
  const items = signal.item.split(" ").map((id) => graph.node(id)).filter((node): node is GraphNode => node !== undefined);
  const describe = (node: GraphNode) => {
    if (node.kind === "feature") return `${node.id} - ${node.about ?? ""}\n  owns: ${ownedBy(graph, node.id).map((id) => `${id} "${graph.node(id)?.text ?? ""}"`).join("; ")}`;
    if (node.kind === "module") return `${node.id} - ${node.concern ?? ""}\n  holds: ${graph.out(node.id, "holds").map((edge) => `${edge.to} (${ownedBy(graph, edge.to!).length} behaviours)`).join(", ")}`;
    return `${node.id}: ${node.text ?? node.summary ?? node.definition ?? node.name ?? ""}`;
  };
  const task = taskText("facts", renderPrompt("capture/graph/steward"), [
    `<checkpoint>\n${which}\n</checkpoint>`,
    `<what looks off>\n${signal.signal}: ${signal.measured}\n</what looks off>`,
    `<about>\n${items.map(describe).join("\n") || signal.item}\n</about>`,
    `<the features>\n${graph.all("feature").map((feature) => `- ${feature.id} - ${feature.about ?? ""} (${ownedBy(graph, feature.id).length} behaviours)`).join("\n") || "None yet."}\n</the features>`,
    `<the fixes you may choose>\n${signal.fixes.join(", ")}\n</the fixes you may choose>`,
  ]);
  const made = await context.store.run({ step: `checkpoint-${which.toLowerCase()}`, task: `steward ${signal.signal} ${signal.item.slice(0, 40)} ${round}`, inputs: { task }, model: context.tiers.harness }, async (meter) => {
    const submit = submitTool(FIX_TOOL);
    const { answer } = await stepAgent(context, { label: `steward ${signal.signal}`, tier: "harness", task, reads: true, rules: false, tools: [submit.tool] }, meter, (session) => session.untilHolds("", submit, (fix) => fixProblems(signal, fix, graph)));
    return { value: answer, ok: answer !== undefined };
  });
  const fix = made.value;
  if (fix === undefined) return { checkpoint: which, signal: signal.signal, item: signal.item, held: false };
  await applyFix(context, signal, fix, env);
  return { checkpoint: which, signal: signal.signal, item: signal.item, fix: fix.fix, why: fix.why, held: false };
}

/** A fix applied by code: an operation on the features, a card redone, a re-sort, a resolver - each recorded with why. */
async function applyFix(context: FlowContext, signal: Signal, fix: Fix, env: StewardEnv): Promise<void> {
  const graph = context.graph;
  const by = `steward ${signal.signal}`;
  const op = (fragment: ReturnType<typeof featureOps.merge>) => {
    const broken = applyOp(graph, fragment);
    if (broken.length > 0) context.tracker.said(`the steward's ${fix.fix} was refused: ${broken.join("; ")}`);
  };
  switch (fix.fix) {
    case "merge": {
      const [into, from] = signal.item.split(" ");
      op(featureOps.merge(graph, from!, into!, by, fix.why));
      return;
    }
    case "split-feature":
      op(featureOps.split(graph, signal.item, (fix.groups ?? []).map((group) => ({ name: group.name, about: group.about, behaviours: group.members.filter((id) => graph.node(id)?.kind === "behaviour"), entries: group.members.filter((id) => graph.node(id)?.kind === "entry") })), by, fix.why));
      return;
    case "create-feature":
      op(featureOps.create(graph, fix.name!, fix.about!, signal.item.split(" ").filter((id) => graph.node(id)?.kind === "behaviour"), by, fix.why));
      return;
    case "plumbing":
      graph.apply({ nodes: signal.item.split(" ").map((id) => graph.node(id)).filter((node): node is GraphNode => node !== undefined).map((node) => ({ ...node, plumbing: `the steward: ${fix.why}` })) });
      return;
    case "redo-card":
      await env.redoCard(signal.item, `${signal.measured}. ${fix.why}`);
      return;
    case "re-sort":
      env.resort(signal.item, fix.fate as "evidence" | "leave-out", fix.why);
      return;
    case "split-concept":
      env.splitConcept(signal.item, fix.groups ?? []);
      return;
    case "narrow-rule":
    case "drop-rule":
      env.changeRule(signal.item, fix);
      return;
    case "split-module":
      env.splitModule(signal.item, fix.groups ?? []);
      return;
    case "resolve":
      await resolveNeeds(context, env.index);
      return;
    default:
      return;
  }
}

/** A resolver agent a need no agent could connect: it finds the other end, or says again why not. */
export async function resolveNeeds(context: FlowContext, index: CardIndex): Promise<void> {
  const graph = context.graph;
  await Promise.all(
    graph.unresolved().map(async (edge, at) => {
      const node = graph.node(edge.from);
      if (node?.evidence === undefined) return;
      const card: Card = {
        chunk: `resolver ${at + 1}`,
        summary: "",
        symbols: [],
        states: [],
        behaviours: [{ id: "b1", text: node.text ?? "", evidence: node.evidence, visible: node.visible ?? "user", links: [] }],
        concepts: [],
        needs: [{ behaviour: "b1", kind: edge.kind as Card["needs"][number]["kind"], what: (edge.why ?? "").split(":")[0] ?? "", why: edge.why ?? "", evidence: edge.evidence?.[0] ?? node.evidence }],
        interface: [],
        patterns: [],
      };
      const tools = edgeTools(context.root, index, { card });
      const task = taskText("facts", renderPrompt("capture/graph/edges", { needs: `1. ${node.id} ${edge.kind} ${edge.why ?? ""}` }), []);
      const made = await context.store.run({ step: "resolvers", task: `resolver ${edge.id.slice(0, 60)}`, inputs: { task }, model: context.tiers["capture-analysis"] }, async (meter) => {
        const { answer } = await stepAgent(context, { label: `resolver ${at + 1}`, tier: "capture-analysis", effort: "medium", task, reads: true, rules: false, tools: [...tools.tools, tools.submit.tool] }, meter, (session) => session.untilHolds("", tools.submit, () => tools.check()));
        return { value: answer ?? tools.answer, ok: answer !== undefined };
      });
      if (made.value.linked.length > 0) {
        graph.apply({ nodes: index.found.map((item) => ({ id: `sym:${item.path}#${item.name}`, kind: "symbol" as const, made_by: "resolvers", status: "active" as const, name: item.name, file: item.path, lines: [item.line, item.line] as [number, number] })) });
        graph.apply({ edges: [{ ...edge, status: "removed", why: "resolved" }] });
        graph.apply(edgeFragment(card, made.value, "task:resolvers"));
      }
    }),
  );
}
