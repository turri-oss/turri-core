import { renderPrompt } from "../../prompts.ts";
import { REFERENCE_CHECKED_TOOL, REFERENCE_TOOL, strings } from "../agents.ts";
import { renderArea } from "../area.ts";
import { referenceAnswerOf } from "../answers.ts";
import { referenceProblems } from "../checks.ts";
import { renderReference } from "../interface.ts";
import { INTERFACE_KINDS, type CodeMap } from "../map.ts";
import type { InterfaceBatch, InterfaceEntry, InterfaceExclusion } from "../state.ts";
import { submitTool } from "./agent.ts";
import type { Card } from "./cards.ts";
import { codebaseBlock, stepAgent, taskText, type FlowContext } from "./context.ts";
import { inFiles } from "./evidence-check.ts";
import { edgeId, type Fragment, type GraphEdge, type GraphNode } from "./graph.ts";
import { chunkText, type Chunk, type Sorted } from "./sort.ts";

/**
 * Step 5 of the graph capture (docs/capture.md, "5. The interface"): the contract the regenerated software must keep,
 * taken as data - by agents in batches, every literal checked by code within a few lines of where it is cited, then a
 * verifier agent a batch for what literals cannot show. Completeness is a set difference: what the map found in the
 * files and what the cards name as their interface, each listed or excluded with why. The batches start from the map
 * as soon as the files are sorted; the cards' leads the map missed go to an agent of their own once the cards are there.
 */

/** The most lines and files of code one agent takes the interface from. */
const REFERENCE_LINES = 4000;
const REFERENCE_FILES = 12;
/** A batch of so many lines or fewer is given whole. */
const INLINE_LINES = 1500;

function lineCount(map: CodeMap, path: string): number {
  return map.files.find((file) => file.path === path)?.lines ?? 0;
}

export interface TakenBatch {
  key: string;
  files: string[];
  batch: InterfaceBatch;
}

function batchesOf(files: Array<{ path: string; lines: number }>): string[][] {
  const batches: string[][] = [];
  let batch: string[] = [];
  let lines = 0;
  for (const file of files) {
    if (batch.length > 0 && (lines + file.lines > REFERENCE_LINES || batch.length >= REFERENCE_FILES)) {
      batches.push(batch);
      batch = [];
      lines = 0;
    }
    batch.push(file.path);
    lines += file.lines;
  }
  if (batch.length > 0) batches.push(batch);
  return batches;
}

/** The interface leads of the cards no entry names and no exclusion leaves out. */
export function missedLeads(cards: Card[], entries: InterfaceEntry[], excluded: InterfaceExclusion[]): Array<{ name: string; path: string; line: number; type: string }> {
  const named = new Set([...entries.flatMap((entry) => [entry.name, ...entry.aliases, ...(entry.command !== undefined ? [`${entry.command} ${entry.name}`] : [])]), ...excluded.map((item) => item.name)].map(normal));
  const leads = cards.flatMap((card) => card.interface).filter((lead) => lead.type !== "export");
  return leads.filter((lead) => !named.has(normal(lead.name)) && ![...named].some((name) => name.endsWith(` ${normal(lead.name)}`) || normal(lead.name).endsWith(` ${name}`)));
}

function normal(name: string): string {
  return name.trim().toLowerCase();
}

/** What a batch's agent must list or exclude: the map's surfaces in its files, and the cards' leads there. */
function leadProblems(leads: Array<{ name: string; path: string }>, answer: { entries: InterfaceEntry[]; excluded: InterfaceExclusion[] }): string[] {
  const missed = missedLeads([{ interface: leads.map((lead) => ({ ...lead, type: "lead", line: 0, behaviours: [] })) } as unknown as Card], answer.entries, answer.excluded);
  return missed.map((lead) => `\`${lead.name}\` (${lead.path}) is named as interface by the code's cards: list it as an entry, or exclude it with why.`);
}

/** One batch, a failure outright kept as the batch's: the interface's other batches and the capture go on. */
async function takeBatch(context: FlowContext, files: string[], leads: Array<{ name: string; path: string; line: number; type: string }>, label: string): Promise<TakenBatch> {
  try {
    return await takeBatchOnce(context, files, leads, label);
  } catch (error) {
    const why = error instanceof Error ? error.message : String(error);
    context.tracker.said(`${label} failed: ${why}`);
    return { key: files.join(", ") || "(the map found none)", files, batch: { failed: `its agent failed: ${why}` } };
  }
}

/** One batch: taken by an agent, its answer checked by code, then checked again by a verifier against the code. */
async function takeBatchOnce(context: FlowContext, files: string[], leads: Array<{ name: string; path: string; line: number; type: string }>, label: string): Promise<TakenBatch> {
  const key = files.join(", ") || "(the map found none)";
  const lines = files.reduce((sum, path) => sum + lineCount(context.map, path), 0);
  const listed = files.map((path) => {
    const file = context.map.files.find((candidate) => candidate.path === path)!;
    const names = [...new Set(file.surfaces.filter((surface) => INTERFACE_KINDS.has(surface.kind)).map((surface) => `\`${surface.name}\``))];
    const theirs = leads.filter((lead) => lead.path === path).map((lead) => `\`${lead.name}\` (${lead.type}, line ${lead.line})`);
    return `- ${path} - ${file.lines} lines${names.length > 0 ? `; the map found ${names.slice(0, 60).join(", ")}` : ""}${theirs.length > 0 ? `; the cards name ${theirs.join(", ")}` : ""}`;
  });
  const task = taskText("facts", renderPrompt("capture/reference"), [
    codebaseBlock(context.root),
    `<files>\n${listed.length > 0 ? listed.join("\n") : renderPrompt("capture/capture-no-interface")}\n</files>`,
    // A small batch is given whole, its lines numbered: no call spent reading it.
    ...(lines > 0 && lines <= INLINE_LINES ? [`<the files' code>\n${chunkText(context.root, { id: label, type: "source", files: files.map((path) => ({ path, from: 1, to: lineCount(context.map, path) })), lines })}\n</the files' code>`] : []),
    `<map>\n${renderArea(context.map, ["."], 12_000)}\n</map>`,
  ]);
  const taken = await context.store.run({ step: "interface", task: label, inputs: { task }, model: context.tiers["capture-exploration"] }, async (meter) => {
    const submit = submitTool({ ...REFERENCE_TOOL, convert: referenceAnswerOf });
    const { answer, problems } = await stepAgent(context, { label, tier: "capture-exploration", effort: "low", task, reads: true, rules: false, tools: [submit.tool], gate: "interface" }, meter, (session) =>
      session.untilHolds("", submit, (given) => [...referenceProblems(context.map, context.root, files, given), ...leadProblems(leads, given)]),
    );
    const batch: InterfaceBatch = answer ?? { failed: `what its agent handed over did not hold: ${problems.join(" ")}` };
    return { value: batch, ok: answer !== undefined };
  });
  if (!("entries" in taken.value)) return { key, files, batch: taken.value };
  const batch = taken.value;
  // What checking literals cannot see: a help cut to its first line, choices worked out at run time - by a fresh agent.
  const checkTask = taskText("facts", renderPrompt("capture/check-reference"), [
    codebaseBlock(context.root),
    `<the reference>\nAs it was taken from ${files.length > 0 ? files.join(", ") : "the code"}:\n\n${renderReference("the software", batch.entries)}\n${batch.entries.map((entry) => `- \`${entry.name}\`${entry.command !== undefined ? ` of \`${entry.command}\`` : ""}: ${entry.where}${entry.also.length > 0 ? `, also ${entry.also.join(", ")}` : ""}`).join("\n")}\n${batch.excluded.length > 0 ? `\nLeft out: ${batch.excluded.map((item) => `\`${item.name}\` (${item.path}) - ${item.why}`).join("; ")}\n` : ""}</the reference>`,
  ]);
  const checked = await context.store.run({ step: "interface", task: `check ${label}`, inputs: { task: checkTask }, model: context.tiers["capture-analysis"] }, async (meter) => {
    const submit = submitTool({ ...REFERENCE_CHECKED_TOOL, convert: (params: Record<string, unknown>) => ({ ...referenceAnswerOf(params), changes: strings(params.changes) }) });
    const { answer, problems } = await stepAgent(context, { label: `check ${label}`, tier: "capture-analysis", effort: "low", task: checkTask, reads: true, rules: false, tools: [submit.tool] }, meter, (session) =>
      session.untilHolds("", submit, (given) => [...(batch.entries.length > 0 && given.entries.length === 0 ? ["Give every entry as the code has it - those that hold too."] : []), ...referenceProblems(context.map, context.root, files, given)]),
    );
    const value: InterfaceBatch = answer !== undefined ? { entries: answer.entries, excluded: answer.excluded, checked: { changes: answer.changes } } : { ...batch, checked: { failed: `the check did not hold: ${problems.join(" ")}` } };
    return { value, ok: answer !== undefined };
  });
  return { key, files, batch: checked.value };
}

/** The batches the map's surfaces give, started at once - before any card. */
export function mapBatches(map: CodeMap, sorted: Sorted, chunks: Chunk[]): string[][] {
  const captured = new Set(chunks.filter((chunk) => chunk.type === "source").flatMap((chunk) => chunk.files.map((file) => file.path)));
  const files = map.files.filter((file) => captured.has(file.path) && sorted.fates.get(file.path)?.fate === "capture" && file.surfaces.some((surface) => INTERFACE_KINDS.has(surface.kind)));
  return batchesOf(files);
}

/** Step 5 whole: the map's batches at once; once the cards are there, an agent for the leads they missed. */
export async function interfaceStep(context: FlowContext, sorted: Sorted, chunks: Chunk[], cards: Promise<Card[]>): Promise<TakenBatch[]> {
  const fromMap = mapBatches(context.map, sorted, chunks);
  const first = Promise.all(fromMap.map((files, at) => takeBatch(context, files, [], `interface ${at + 1}`)));
  const [taken, allCards] = await Promise.all([first, cards]);
  const entries = taken.flatMap((item) => ("entries" in item.batch ? item.batch.entries : []));
  const excluded = taken.flatMap((item) => ("entries" in item.batch ? item.batch.excluded : []));
  const missed = missedLeads(allCards, entries, excluded).filter((lead) => sorted.fates.get(lead.path)?.fate === "capture");
  if (missed.length === 0) return taken;
  const byFile = [...new Set(missed.map((lead) => lead.path))].map((path) => ({ path, lines: context.map.files.find((file) => file.path === path)?.lines ?? 0 }));
  const more = await Promise.all(batchesOf(byFile).map((files, at) => takeBatch(context, files, missed.filter((lead) => files.includes(lead.path)), `interface leads ${at + 1}`)));
  return [...taken, ...more];
}

/** The entries as nodes: each named by what it is, linked to what it names and to the behaviours the cards say it sets off. */
export function interfaceFragment(batches: TakenBatch[], cards: Card[], partOf: (path: string) => string | undefined, nodes: Map<string, GraphNode>): Fragment {
  const made: GraphNode[] = [];
  const edges: GraphEdge[] = [];
  const seen = new Set<string>();
  for (const { batch } of batches) {
    if (!("entries" in batch)) continue;
    for (const entry of batch.entries) {
      const id = entryId(entry);
      if (seen.has(id)) continue;
      seen.add(id);
      const path = entry.where.replace(/:\d+$/, "");
      made.push({ id, kind: "entry", made_by: "task:interface", status: "active", type: entry.kind, name: entry.name, aliases: entry.aliases, ...(entry.command !== undefined ? { command: entry.command } : {}), where: entry.where, ...(partOf(path) !== undefined ? { part: partOf(path)! } : {}), ...(entry.help !== undefined ? { summary: entry.help } : {}) });
      // What it names: a state or a symbol of that literal.
      const bare = entry.name.replace(/^-+/, "");
      for (const node of nodes.values()) {
        if ((node.kind === "state" && node.name === entry.name) || (node.kind === "symbol" && node.file === path && node.name !== undefined && (node.name === bare || node.name === `${bare}_command`))) {
          edges.push({ id: edgeId("names", id, node.id), from: id, to: node.id, kind: "names", made_by: "code", status: "active" });
        }
      }
      // What it sets off, as the cards said: each lead of its name exposes its behaviours.
      for (const card of cards) {
        for (const lead of card.interface) {
          if (!sameName(lead.name, entry)) continue;
          for (const behaviour of lead.behaviours) {
            const found = card.behaviours.find((candidate) => candidate.id === behaviour);
            if (found === undefined) continue;
            const to = `bhv:${found.evidence.path}:${found.evidence.line}`;
            if (nodes.has(to)) edges.push({ id: edgeId("exposes", id, to), from: id, to, kind: "exposes", made_by: "code", status: "active" });
          }
        }
      }
    }
    for (const item of batch.excluded) made.push({ id: `entry:excluded:${item.name}`, kind: "entry", made_by: "task:interface", status: "active", name: item.name, where: item.path, excluded: item.why });
  }
  return { nodes: made, edges };
}

export function entryId(entry: InterfaceEntry): string {
  return `entry:${entry.kind}:${entry.command !== undefined && entry.command !== entry.name ? `${entry.command} ` : ""}${entry.name}`;
}

function sameName(lead: string, entry: InterfaceEntry): boolean {
  const names = [entry.name, ...entry.aliases, ...(entry.command !== undefined ? [`${entry.command} ${entry.name}`] : [])].map(normal);
  return names.includes(normal(lead)) || names.some((name) => name.endsWith(` ${normal(lead)}`));
}

/**
 * The names the original's tests use that no entry, alias or exclusion has - one more list of the interface compared as
 * a set - taken from the captured files that hold them, by an agent of their own, beside the writers.
 */
export async function testNamedInterface(context: FlowContext, sorted: Sorted, used: string[], known: TakenBatch[]): Promise<TakenBatch[]> {
  const entries = known.flatMap((item) => ("entries" in item.batch ? item.batch.entries : []));
  const excluded = known.flatMap((item) => ("entries" in item.batch ? item.batch.excluded : []));
  // An export is named by its import path; a test may use its own name alone.
  const exports = new Set(context.graph.all("entry").filter((entry) => entry.type === "export").flatMap((entry) => [entry.name!, ...(entry.aliases ?? [])].flatMap((name) => [name, name.split(".").at(-1)!])));
  const missing = [...new Set(used)].filter((name) => !exports.has(name) && missedLeads([{ interface: [{ type: "lead", name, path: "", line: 0, behaviours: [] }] } as unknown as Card], entries, excluded).length > 0);
  if (missing.length === 0) return [];
  const captured = [...sorted.fates].filter(([, fate]) => fate.fate === "capture").map(([path]) => path);
  const leads = missing.flatMap((name) => {
    const word = name.trim().split(/\s+/).at(-1)!.replace(/^-+/, "");
    const path = captured.find((candidate) => inFiles(context.root, [candidate], word));
    return path === undefined ? [] : [{ name, path, line: 0, type: "named by a test" }];
  });
  if (leads.length === 0) return [];
  const files = [...new Set(leads.map((lead) => lead.path))].map((path) => ({ path, lines: lineCount(context.map, path) }));
  // Kept apart from the batches of the same files taken before: a reference adds them, never replaces those.
  const taken = await Promise.all(batchesOf(files).map((batch, at) => takeBatch(context, batch, leads.filter((lead) => batch.includes(lead.path)), `interface tests ${at + 1}`)));
  return taken.map((item) => ({ ...item, key: `named by the tests: ${item.key}` }));
}
