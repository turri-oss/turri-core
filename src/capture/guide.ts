import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { assemble } from "./assemble.ts";
import { Graph, type Fragment, type GraphNode } from "./graph/graph.ts";
import { captureStageText, CAPTURE_PHASES, phaseOf, workOf, duration, type CaptureStatus } from "./progress.ts";
import { captureDir, readState, reportFile } from "./state.ts";

/**
 * The chat's guide to a capture (docs/capture.md, "The chat"): what the `capture` tool answers about a capture running
 * or finished - how far it is, what it settled as rules, which features it found in a folder, where a behaviour of the
 * code went and which code a functional spec comes from - reading only what the question needs from the graph the
 * capture wrote, never the whole of it into the chat. After a capture it leads the review in the order mistakes cost
 * most: the rules and the glossary, what was disputed and dropped, the scenarios no trial tried, each module in order.
 */

export const CAPTURE_QUESTIONS = ["progress", "rules", "features", "feature", "spec", "line", "steward", "review"] as const;
export type CaptureQuestion = (typeof CAPTURE_QUESTIONS)[number];

/** The most lines an answer lists before saying how many more there are. */
const LISTED = 40;

/** The captured project a question is about: the folder itself when it is one, else its `plain/`. */
export function findCapture(cwd: string): string | undefined {
  for (const dir of [cwd, join(cwd, "plain")]) if (existsSync(join(dir, ".turri", "capture"))) return dir;
  return undefined;
}

/** The graph a capture last wrote, read back. */
export function readGraph(plainDir: string): Graph | undefined {
  const dir = join(captureDir(plainDir), "graph");
  if (!existsSync(join(dir, "nodes.jsonl"))) return undefined;
  const lines = (name: string) => (existsSync(join(dir, name)) ? readFileSync(join(dir, name), "utf8").split("\n").filter((line) => line !== "").map((line) => JSON.parse(line)) : []);
  const graph = new Graph();
  graph.apply({ nodes: lines("nodes.jsonl"), edges: lines("edges.jsonl"), ops: lines("ops.jsonl") } as Fragment);
  return graph;
}

function listed(lines: string[], none: string): string {
  if (lines.length === 0) return none;
  return [...lines.slice(0, LISTED), ...(lines.length > LISTED ? [`... and ${lines.length - LISTED} more`] : [])].join("\n");
}

const where = (node: GraphNode | undefined) => (node?.evidence !== undefined ? `${node.evidence.path}:${node.evidence.line}` : "");

/** A capture answering one question: from its graph, its state and its report, or its live status while it runs. */
export function captureAnswer(plainDir: string, question: CaptureQuestion, name: string | undefined, running?: CaptureStatus): string {
  if (question === "progress") return progressOf(plainDir, running);
  const graph = readGraph(plainDir);
  if (graph === undefined) return running !== undefined ? `${progressOf(plainDir, running)}\nIts graph is written after its first step; ask again then.` : `No capture's graph is in ${plainDir}: it was captured before the graph capture, or not at all.`;
  switch (question) {
    case "rules":
      return rulesOf(graph);
    case "features":
      return featuresOf(graph, name);
    case "feature":
      return name === undefined ? "Name the feature: its id (feature:...), as features lists them." : featureOf(graph, name);
    case "spec":
      return name === undefined ? "Name the functional spec by its func-id." : specOf(graph, name);
    case "line":
      return name === undefined ? "Name the line of the original as path:line." : lineOf(graph, name);
    case "steward":
      return stewardOf(plainDir, graph);
    case "review":
      return reviewOf(plainDir, graph);
  }
}

function progressOf(plainDir: string, running: CaptureStatus | undefined): string {
  if (running !== undefined) {
    const phase = CAPTURE_PHASES[phaseOf(running.stage)];
    return [
      `Running for ${duration(Date.now() - running.started)}, $${running.cost.toFixed(2)} so far: ${phase}, phase ${phaseOf(running.stage) + 1} of ${CAPTURE_PHASES.length} - ${captureStageText(running, workOf(running))}.`,
      ...(running.agents.length > 0 ? [`At work: ${running.agents.map((agent) => agent.label).join(", ")}.`] : []),
      ...(running.last !== undefined ? [`Last: ${running.last}`] : []),
    ].join("\n");
  }
  const state = readState(plainDir);
  if (state?.finished !== undefined && existsSync(reportFile(plainDir))) return `Finished ${state.finished}. ${readFileSync(reportFile(plainDir), "utf8").split("\n").slice(2, 3).join("")} The report: ${reportFile(plainDir)}.`;
  return state !== undefined ? `Stopped part-way, started ${state.started}: run /capture again to go on from where it was.` : `No capture in ${plainDir}.`;
}

function rulesOf(graph: Graph): string {
  const rules = graph.all("rule").map((rule) => `- ${rule.id}${rule.status === "disputed" ? " (disputed)" : ""}: ${rule.text} (${where(rule)}${rule.scope !== undefined ? `; holds in ${rule.scope}` : ""})${graph.out(rule.id, "instance").length > 0 ? ` - ${graph.out(rule.id, "instance").length} behaviours are its cases` : ""}`);
  const concepts = graph.all("concept").map((concept) => `- ${concept.name} (${concept.part}): ${concept.definition}${(concept.code_words ?? []).length > 0 ? ` - the code says ${concept.code_words!.map((word) => `\`${word}\``).join(", ")}` : ""}${(concept.merged_from ?? []).length > 0 ? `; merges the cards' ${concept.merged_from!.join(", ")}` : ""}`);
  return [`The rules every feature follows, settled once from the code at the lines cited:`, listed(rules, "None."), "", "The glossary:", listed(concepts, "None.")].join("\n");
}

function owned(graph: Graph, feature: string): GraphNode[] {
  return graph.out(feature, "owns").map((edge) => graph.node(edge.to!)).filter((node): node is GraphNode => node !== undefined);
}

function featuresOf(graph: Graph, folder: string | undefined): string {
  const inFolder = (node: GraphNode) => folder === undefined || node.evidence?.path.startsWith(folder.replace(/\/+$/, "") + "/") === true || node.evidence?.path === folder;
  const features = graph.all("feature").filter((feature) => folder === undefined || owned(graph, feature.id).some(inFolder));
  const lines = features.map((feature) => {
    const mine = owned(graph, feature.id);
    const there = folder !== undefined ? mine.filter(inFolder).length : mine.length;
    return `- ${feature.id} (${feature.phase ?? "proposed"}, ${there}${folder !== undefined ? ` of ${mine.length}` : ""} behaviour${mine.length === 1 ? "" : "s"}): ${feature.about ?? ""}`;
  });
  return `${folder !== undefined ? `The features with behaviours in ${folder}:` : "The features:"}\n${listed(lines, "None.")}\nAsk about one with about: feature and its id.`;
}

function featureOf(graph: Graph, name: string): string {
  const id = name.startsWith("feature:") ? name : `feature:${name}`;
  const feature = graph.nodes.get(id);
  if (feature === undefined) return `No feature ${id}. ${featuresOf(graph, undefined)}`;
  const specs = graph.all("spec").filter((spec) => graph.out(spec.id, "captures").some((edge) => graph.out(id, "owns").some((own) => own.to === edge.to)));
  const why = graph.ops.filter((op) => op.feature === id || op.into === id).map((op) => `- ${op.op} by ${op.by}: ${op.why}`);
  return [
    `${id}${feature.status === "removed" ? ` - removed: ${feature.why ?? ""}` : ""}: ${feature.about ?? ""}`,
    ...(feature.why !== undefined && feature.status !== "removed" ? [`Formed: ${feature.why}`] : []),
    `Its entries: ${graph.into(id, "seeds").map((edge) => edge.from).join(", ") || "none"}.`,
    "Its behaviours:",
    listed(owned(graph, id).map((node) => `- ${node.id} (${node.visible ?? "user"}): ${node.text} - ${where(node)}`), "None."),
    "Its functional specs:",
    listed(specs.map((spec) => `- ${spec.func_id}`), "None written yet."),
    "Dropped by its writer:",
    listed(graph.out(id, "drops").map((edge) => `- ${edge.to}: ${edge.why ?? ""}`), "Nothing."),
    ...(why.length > 0 ? ["How it came to be as it is:", ...why] : []),
  ].join("\n");
}

function specOf(graph: Graph, funcId: string): string {
  const spec = graph.all("spec").find((candidate) => candidate.func_id === funcId || candidate.id === funcId);
  if (spec === undefined) return `No functional spec ${funcId} in the capture's graph.`;
  const behaviours = graph.out(spec.id, "captures").map((edge) => graph.node(edge.to!)).filter((node): node is GraphNode => node !== undefined);
  const scenarios = [...graph.edges.values()].filter((edge) => edge.kind === "from-test" && edge.from.startsWith(`${spec.id}#`)).map((edge) => `- scenario ${edge.from.slice(spec.id.length + 1)} recasts ${edge.to}`);
  return [`${spec.func_id} comes from these behaviours of the original, at these lines:`, listed(behaviours.map((node) => `- ${where(node)} - ${node.text} (owned by ${graph.into(node.id, "owns").map((edge) => edge.from).join(", ") || "none"})`), "None recorded."), ...(scenarios.length > 0 ? ["Its scenarios from the original's tests:", ...scenarios] : [])].join("\n");
}

function lineOf(graph: Graph, at: string): string {
  const match = /^(.*):(\d+)$/.exec(at.trim());
  if (match === null) return "Name the line as path:line, as the original has it.";
  const [, path, line] = match;
  const near = graph.all("behaviour").filter((node) => node.evidence?.path === path && Math.abs(node.evidence.line - Number(line)) <= 3);
  if (near.length === 0) {
    const symbol = graph.all("symbol").find((node) => node.file === path && node.lines !== undefined && node.lines[0] <= Number(line) && Number(line) <= node.lines[1]);
    return symbol !== undefined ? `No behaviour is at ${at}; it is inside ${symbol.id}, whose behaviours are: ${graph.into(symbol.id, "in").map((edge) => edge.from).join(", ") || "none"}.` : `No behaviour or symbol of the graph is at ${at}.`;
  }
  return near
    .map((node) => {
      const owners = graph.into(node.id, "owns", "instance").map((edge) => edge.from);
      const specs = graph.into(node.id, "captures").map((edge) => graph.node(edge.from)?.func_id ?? edge.from);
      const ops = graph.ops.filter((op) => op.behaviours?.includes(node.id)).map((op) => `${op.op} by ${op.by}: ${op.why}`);
      const dropped = graph.into(node.id, "drops").map((edge) => `dropped by ${edge.from}: ${edge.why ?? ""}`);
      return [
        `${node.id}: ${node.text}`,
        `  owned by ${owners.join(", ") || (node.plumbing !== undefined ? `nobody - plumbing: ${node.plumbing}` : "nobody")}`,
        `  captured in ${specs.join(", ") || "no functional spec"}${dropped.length > 0 ? `; ${dropped.join("; ")}` : ""}`,
        ...(ops.length > 0 ? [`  put there by: ${ops.join("; ")}`] : []),
      ].join("\n");
    })
    .join("\n");
}

function stewardOf(plainDir: string, graph: Graph): string {
  const report = existsSync(reportFile(plainDir)) ? readFileSync(reportFile(plainDir), "utf8") : "";
  const section = report.split("## What the steward changed")[1]?.split("\n## ")[0]?.trim();
  if (section !== undefined && section !== "") return `What the steward changed:\n${section}`;
  const fixes = graph.ops.filter((op) => op.by.startsWith("steward")).map((op) => `- ${op.op}${op.feature !== undefined ? ` ${op.feature}` : ""}: ${op.why}`);
  return `What the steward changed so far:\n${listed(fixes, "Nothing yet: no signal fired, or the checkpoints have not run.")}`;
}

/** The review, in the order mistakes cost most. */
function reviewOf(plainDir: string, graph: Graph): string {
  const state = readState(plainDir);
  const disputed = [...graph.nodes.values()].filter((node) => node.status === "disputed").map((node) => `- ${node.id}: ${node.why ?? ""}`);
  const dropped = graph.edgesOf("drops").map((edge) => `- ${edge.to} by ${edge.from}: ${edge.why ?? ""}`);
  const removedFeatures = graph.ops.filter((op) => op.op === "drop" || op.op === "merge").map((op) => `- ${op.op} ${op.feature ?? ""}${op.into !== undefined ? ` into ${op.into}` : ""} (${op.by}): ${op.why}`);
  const untried = Object.entries(state?.trials ?? {}).flatMap(([module, batches]) =>
    Object.values(batches).flatMap((batch) => ("results" in batch ? batch.results.filter((result) => result.outcome === "untried").map((result) => `- ${module}:${result.funcId}, scenario ${result.scenarioId}: ${result.why ?? ""}`) : [`- ${module}: a batch was not tried - ${batch.failed}`])),
  );
  const modules = state !== undefined && state.survey !== undefined ? assemble(state).modules.map((module) => `- ${module.name}.plain${module.requires !== undefined ? ` (after ${module.requires})` : ""}: ${module.about} - ${module.features.flatMap((feature) => feature.specs).map((spec) => spec.funcId).join(", ")}`) : [];
  return [
    "Review the capture in the order mistakes cost most - each one higher up is inherited by everything below it:",
    "",
    "1. The rules and the glossary: every feature follows them.",
    rulesOf(graph),
    "",
    "2. What was disputed and dropped: a writer judged a card wrong, or left a behaviour out.",
    listed([...disputed, ...dropped, ...removedFeatures], "Nothing was disputed or dropped."),
    "",
    "3. The scenarios no trial tried: nobody has run them against the original.",
    listed(untried, "Every scenario was tried on the original."),
    "",
    "4. Each module, in the order it is built:",
    listed(modules, "No module was written."),
    "",
    "Where a functional spec comes from: about spec with its func-id. Where a line of the original went: about line with path:line.",
  ].join("\n");
}
