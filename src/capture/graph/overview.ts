import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Type } from "typebox";
import { renderPrompt } from "../../prompts.ts";
import { stdlibCatalogue } from "../../stdlib.ts";
import { definitionsOf, leftOutOf, records, strings, SURVEY_TOOL, text } from "../agents.ts";
import { partOf } from "../answers.ts";
import { surveyProblems } from "../checks.ts";
import type { CodeMap } from "../map.ts";
import type { Part, Survey } from "../state.ts";
import { submitTool } from "./agent.ts";
import { evidenceOf, type Card } from "./cards.ts";
import { briefBlock, codebaseBlock, stepAgent, taskText, type FlowContext } from "./context.ts";
import { inFiles, quoteProblem } from "./evidence-check.ts";
import { edgeId, type Evidence, type Fragment, type GraphEdge, type GraphNode } from "./graph.ts";
import { folderTree, type Sorted } from "./sort.ts";

/**
 * Step 4 of the graph capture (docs/capture.md, "4. The overview"): a tree of agents. Groups of about 8 cards,
 * neighbours in path order, each go to an agent; their answers go 8 at a time to the next level; a root settles the
 * parts, the stack, the test reqs, the rules every feature follows and the glossary - the concepts every feature names,
 * synonyms merged and homonyms split. No agent sees every card past one group; with one group, the root reads the cards.
 */

export const GROUP_SIZE = 8;

/** The rules the root writes by: implementation and test reqs, definitions and the stack - no functional spec. */
export const ROOT_RULES = ["impl-reqs", "test-reqs", "definitions", "stdlib", "bullet-continuation", "concise-specs", "semantic-ids"];

export interface Rule {
  text: string;
  part: string;
  scope: string;
  evidence: Evidence[];
  /** Behaviours that are nothing but a case of it, by node id: no feature describes them again. */
  instances: string[];
  /** The cards whose patterns say otherwise, by chunk id. */
  contradictedBy: string[];
}

export interface GlossaryEntry {
  concept: string;
  part: string;
  codeWords: string[];
  /** The cards' names for it that it merges. */
  fromCards: string[];
}

export interface Overview {
  survey: Survey;
  rules: Rule[];
  glossary: GlossaryEntry[];
}

/** What a group of the tree hands up: the facts of its cards merged, never decided for the whole. */
export interface GroupAnswer {
  summary: string;
  stack: string[];
  rules: Array<{ text: string; evidence: Evidence[]; instances: string[] }>;
  concepts: Array<{ name: string; definition: string; codeWords: string[]; mergedFrom: string[] }>;
  testing: string[];
}

const EvidenceList = Type.Array(Type.Object({ path: Type.String(), line: Type.Number(), quote: Type.String() }), { description: "Where the code decides it: a line or two, each quoted exactly." });

const RuleSchema = Type.Object({
  text: Type.String({ description: "The implementation req, exactly as the ***plain will say it, without the leading - ." }),
  scope: Type.String({ description: "Where it holds: the part, or the folders." }),
  evidence: EvidenceList,
  instances: Type.Array(Type.String(), { description: "Behaviours (bhv:... ids) that are nothing but a case of this rule, which no feature describes again - only those." }),
  contradicted_by: Type.Array(Type.String(), { description: "The cards (chunk ids) whose patterns say otherwise - a rule that does not hold everywhere. None when none." }),
});

const surveyPart = (SURVEY_TOOL.parameters.properties.parts as unknown as { items: { properties: Record<string, unknown> } }).items.properties;
const { conventions: _conventions, ...partFields } = surveyPart;

export const OVERVIEW_TOOL = {
  name: "submit_capture_overview",
  label: "Submit the overview",
  description: "Settle the whole codebase's: its parts, each with its stack, implementation and test reqs and its concepts; the rules every feature follows, each citing the code; the glossary mapping the cards' concepts to the parts' ones; what is left out; what you assumed.",
  parameters: Type.Object({
    parts: Type.Array(Type.Object({ ...(partFields as Record<string, never>), rules: Type.Array(RuleSchema) })),
    glossary: Type.Array(
      Type.Object({
        concept: Type.String({ description: "The part's concept it is, :LikeThis:." }),
        part: Type.String(),
        code_words: Type.Array(Type.String(), { description: "The literals the code uses for it." }),
        from_cards: Type.Array(Type.String(), { description: "The cards' names for the same idea that it merges." }),
      }),
    ),
    left_out: SURVEY_TOOL.parameters.properties.left_out,
    assumptions: SURVEY_TOOL.parameters.properties.assumptions,
  }),
  convert: (params: Record<string, unknown>): Overview => {
    const parts = records(params.parts);
    const rules: Rule[] = parts.flatMap((part) =>
      records(part.rules).map((rule) => ({ text: text(rule.text).replace(/^-\s+/, ""), part: text(part.name), scope: text(rule.scope), evidence: records(rule.evidence).map(evidenceOf), instances: strings(rule.instances), contradictedBy: strings(rule.contradicted_by) })),
    );
    const survey: Survey = {
      parts: parts.map((part) => {
        const made = partOf({ ...part, conventions: [] });
        made.conventions = rules.filter((rule) => rule.part === made.name).map((rule) => ({ text: rule.text, where: [...new Set(rule.evidence.map((item) => item.path))] }));
        return made;
      }),
      leftOut: leftOutOf(params.left_out),
      assumptions: strings(params.assumptions),
    };
    const glossary = records(params.glossary).map((item) => ({ concept: text(item.concept), part: text(item.part), codeWords: strings(item.code_words), fromCards: strings(item.from_cards) }));
    return { survey, rules, glossary };
  },
};

export const GROUP_TOOL = {
  name: "submit_capture_group",
  label: "Submit the group",
  description: "Merge your cards' facts for the level above: a summary, what the stack is, the rules done the same way across them, the concepts merged and split, and how the code is tested.",
  parameters: Type.Object({
    summary: Type.String({ description: "What these chunks are for, in two or three lines." }),
    stack: Type.Array(Type.String(), { description: "What the code is built on, a fact each: language, framework, storage, the libraries that shape it." }),
    rules: Type.Array(Type.Object({ text: Type.String(), evidence: EvidenceList, instances: Type.Array(Type.String()) })),
    concepts: Type.Array(Type.Object({ name: Type.String(), definition: Type.String(), code_words: Type.Array(Type.String()), merged_from: Type.Array(Type.String({ description: "The names below it merges: the cards' or the groups'." }) ) })),
    testing: Type.Array(Type.String(), { description: "How the original's tests run, a fact each." }),
  }),
  convert: (params: Record<string, unknown>): GroupAnswer => ({
    summary: text(params.summary),
    stack: strings(params.stack),
    rules: records(params.rules).map((rule) => ({ text: text(rule.text), evidence: records(rule.evidence).map(evidenceOf), instances: strings(rule.instances) })),
    concepts: records(params.concepts).map((item) => ({ name: text(item.name), definition: text(item.definition), codeWords: strings(item.code_words), mergedFrom: strings(item.merged_from) })),
    testing: strings(params.testing),
  }),
};

/** A card as the overview reads it: what it is for, does, offers and names, with no code. */
export function cardDigest(card: Card): string {
  const behaviours = card.behaviours.map((behaviour) => `  - bhv:${behaviour.evidence.path}:${behaviour.evidence.line} (${behaviour.visible}) ${behaviour.text}`);
  return [
    `## ${card.chunk}: ${card.summary}`,
    ...(behaviours.length > 0 ? ["behaviours:", ...behaviours] : []),
    ...(card.interface.length > 0 ? [`interface: ${card.interface.map((lead) => `${lead.type} \`${lead.name}\``).join(", ")}`] : []),
    ...(card.concepts.length > 0 ? ["concepts:", ...card.concepts.map((concept) => `  - ${concept.name} (${concept.codeWords.map((word) => `\`${word}\``).join(", ")}): ${concept.definition}`)] : []),
    ...(card.patterns.length > 0 ? ["patterns:", ...card.patterns.map((pattern) => `  - ${pattern.text} (${pattern.evidence.path}:${pattern.evidence.line})`)] : []),
    ...(card.states.length > 0 ? [`states: ${card.states.map((state) => `${state.type} \`${state.name}\``).join(", ")}`] : []),
  ].join("\n");
}

function groupDigest(id: string, answer: GroupAnswer): string {
  return [
    `## ${id}: ${answer.summary}`,
    ...(answer.stack.length > 0 ? ["stack:", ...answer.stack.map((fact) => `  - ${fact}`)] : []),
    ...(answer.rules.length > 0 ? ["rules:", ...answer.rules.map((rule) => `  - ${rule.text} (${rule.evidence.map((item) => `${item.path}:${item.line}`).join(", ")})${rule.instances.length > 0 ? ` - instances ${rule.instances.join(", ")}` : ""}`)] : []),
    ...(answer.concepts.length > 0 ? ["concepts:", ...answer.concepts.map((concept) => `  - ${concept.name} (${concept.codeWords.map((word) => `\`${word}\``).join(", ")}): ${concept.definition}${concept.mergedFrom.length > 0 ? ` - merges ${concept.mergedFrom.join(", ")}` : ""}`)] : []),
    ...(answer.testing.length > 0 ? ["testing:", ...answer.testing.map((fact) => `  - ${fact}`)] : []),
  ].join("\n");
}

/** The manifests and READMEs near the root, cut short: what the codebase is built on, as it says itself. */
export function manifestsAndReadme(map: CodeMap): string {
  const near = (path: string, depth: number) => path.split("/").length <= depth;
  const pick = map.files.filter((file) => (file.kind === "manifest" && near(file.path, 3)) || (/^readme/i.test(file.path.split("/").at(-1)!) && near(file.path, 2)));
  const parts: string[] = [];
  let used = 0;
  for (const file of pick) {
    if (used > 20_000) break;
    try {
      const body = readFileSync(join(map.root, ...file.path.split("/")), "utf8");
      const cut = body.length > 5000 ? `${body.slice(0, 5000)}\n[... ${body.length - 5000} more characters]` : body;
      parts.push(`### ${file.path}\n${cut.trimEnd()}`);
      used += cut.length;
    } catch {
      /* unreadable: left out */
    }
  }
  return parts.join("\n\n") || "None found.";
}

/** What the root's answer must hold: the survey's checks, every rule at the lines it cites, every glossary entry a concept of its part. */
export function overviewProblems(root: string, map: CodeMap, captured: string[], answer: Overview, behaviours: Set<string>): string[] {
  const problems = surveyProblems(map, answer.survey);
  answer.rules.forEach((rule, at) => {
    const which = `Rule ${at + 1} of ${rule.part}`;
    if (rule.evidence.length === 0) problems.push(`${which}: cite where the code decides it.`);
    for (const item of rule.evidence) {
      const wrong = quoteProblem(root, item);
      if (wrong !== undefined) problems.push(`${which}: ${wrong}.`);
    }
    for (const id of rule.instances) if (!behaviours.has(id)) problems.push(`${which}: ${id} is no behaviour of the cards.`);
  });
  for (const entry of answer.glossary) {
    const part = answer.survey.parts.find((candidate) => candidate.name === entry.part);
    if (part === undefined) problems.push(`The glossary's ${entry.concept}: ${entry.part} is no part.`);
    else if (!part.definitions.some((definition) => definition.concept === entry.concept)) problems.push(`The glossary's ${entry.concept} is not one of ${entry.part}'s definitions.`);
    for (const word of entry.codeWords) if (!inFiles(root, captured, word)) problems.push(`The glossary's ${entry.concept}: the code word \`${word}\` is in no captured file.`);
  }
  return problems;
}

/** The tree: groups of cards, then groups of groups, then the root - each agent waiting only for its own inputs. */
export async function overviewStep(context: FlowContext, cards: Promise<Card>[], sorted: Sorted): Promise<{ overview?: Overview; problems: string[] }> {
  let level: Array<Promise<{ id: string; digest: string }>> = cards.map((card) => card.then((made) => ({ id: made.chunk, digest: cardDigest(made) })));
  let depth = 0;
  while (level.length > GROUP_SIZE) {
    depth += 1;
    const next: Array<Promise<{ id: string; digest: string }>> = [];
    for (let at = 0; at < level.length; at += GROUP_SIZE) {
      const members = level.slice(at, at + GROUP_SIZE);
      const id = `group ${depth}.${at / GROUP_SIZE + 1}`;
      next.push(Promise.all(members).then(async (given) => ({ id, digest: groupDigest(id, await groupOf(context, id, given)) })));
    }
    level = next;
  }
  const given = await Promise.all(level);
  return rootOf(context, given, sorted, cards);
}

async function groupOf(context: FlowContext, id: string, given: Array<{ id: string; digest: string }>): Promise<GroupAnswer> {
  const task = taskText("facts", renderPrompt("capture/graph/overview-group"), [codebaseBlock(context.root), `<below you>\n${given.map((item) => item.digest).join("\n\n")}\n</below you>`]);
  const model = context.tiers["capture-analysis"];
  const made = await context.store.run({ step: "overview", task: `overview ${id}`, inputs: { task }, model }, async (meter) => {
    const submit = submitTool(GROUP_TOOL);
    const { answer } = await stepAgent(context, { label: `overview ${id}`, tier: "capture-analysis", effort: "medium", task, reads: true, rules: false, tools: [submit.tool] }, meter, (session) =>
      session.untilHolds("", submit, (group) => group.rules.flatMap((rule) => rule.evidence.map((item) => quoteProblem(context.root, item)).filter((problem): problem is string => problem !== undefined))),
    );
    return { value: answer ?? { summary: given.map((item) => item.id).join(", "), stack: [], rules: [], concepts: [], testing: [] }, ok: answer !== undefined };
  });
  return made.value;
}

async function rootOf(context: FlowContext, given: Array<{ id: string; digest: string }>, sorted: Sorted, cards: Promise<Card>[]): Promise<{ overview?: Overview; problems: string[] }> {
  const allCards = await Promise.all(cards);
  const behaviours = new Set(allCards.flatMap((card) => card.behaviours.map((behaviour) => `bhv:${behaviour.evidence.path}:${behaviour.evidence.line}`)));
  const captured = [...sorted.fates].filter(([, fate]) => fate.fate === "capture").map(([path]) => path);
  const task = taskText("writer", renderPrompt("capture/graph/overview-root"), [
    codebaseBlock(context.root),
    `<the cards>\n${given.map((item) => item.digest).join("\n\n")}\n</the cards>`,
    `<the codebase's folders, with each file's fate>\n${folderTree(context.map)}\n</the codebase's folders, with each file's fate>`,
    `<evidence and carried files>\n${[...sorted.fates].filter(([, fate]) => fate.fate !== "capture").map(([path, fate]) => `- ${path}: ${fate.fate} - ${fate.why}`).join("\n")}\n</evidence and carried files>`,
    `<manifests and readme>\n${manifestsAndReadme(context.map)}\n</manifests and readme>`,
    `<standard library>\n${stdlibCatalogue()}\n</standard library>`,
    briefBlock(context),
  ]);
  const model = context.tiers.capture;
  let problems: string[] = [];
  const made = await context.store.run({ step: "overview", task: "overview root", inputs: { task }, model }, async (meter) => {
    const submit = submitTool(OVERVIEW_TOOL);
    const result = await stepAgent(context, { label: "overview root", tier: "capture", effort: "high", task, reads: true, rules: ROOT_RULES, tools: [submit.tool] }, meter, (session) =>
      session.untilHolds("", submit, (overview) => overviewProblems(context.root, context.map, captured, overview, behaviours)),
    );
    problems = result.problems;
    return { value: result.answer, fragment: result.answer !== undefined ? overviewFragment(result.answer, allCards) : undefined, ok: result.answer !== undefined };
  });
  if (made.value === undefined) return { problems: made.problems ?? problems };
  context.graph.apply(made.fragment);
  return { overview: made.value, problems: [] };
}

/** The overview as nodes: parts, rules with their instances, the glossary's concepts with the chunks about them. */
export function overviewFragment(overview: Overview, cards: Card[]): Fragment {
  const nodes: GraphNode[] = [];
  const edges: GraphEdge[] = [];
  const made_by = "task:overview/root";
  for (const part of overview.survey.parts) {
    nodes.push({ id: `part:${part.name}`, kind: "part", made_by, status: "active", name: part.name, about: part.about, stack: part.stdlibStack ?? part.implementationReqs.join("; "), test_reqs: part.testReqs });
    for (const definition of part.definitions) {
      const entry = overview.glossary.find((candidate) => candidate.concept === definition.concept && candidate.part === part.name);
      nodes.push({ id: `concept:${part.name}:${definition.concept}`, kind: "concept", made_by, status: "active", name: definition.concept, part: part.name, definition: definition.text, code_words: entry?.codeWords ?? [], merged_from: entry?.fromCards ?? [] });
      for (const card of cards) {
        if (card.concepts.some((concept) => entry?.fromCards.some((name) => name.toLowerCase() === concept.name.toLowerCase()) === true)) {
          edges.push({ id: edgeId("about", card.chunk, `concept:${part.name}:${definition.concept}`), from: card.chunk, to: `concept:${part.name}:${definition.concept}`, kind: "about", made_by, status: "active" });
        }
      }
    }
  }
  overview.rules.forEach((rule, at) => {
    const id = `rule:${rule.part}:${at + 1}`;
    nodes.push({ id, kind: "rule", made_by, status: "active", text: rule.text, scope: rule.scope, part: rule.part, evidence: rule.evidence[0], ...(rule.contradictedBy.length > 0 ? { contradicted_by: rule.contradictedBy } : {}) });
    for (const instance of rule.instances) edges.push({ id: edgeId("instance", id, instance), from: id, to: instance, kind: "instance", made_by, status: "active" });
  });
  return { nodes, edges };
}

/** The definitions every writer is given: the parts' own, from the glossary. */
export function definitionsOfPart(part: Part): Array<{ concept: string; text: string }> {
  return definitionsOf(part.definitions.map((definition) => ({ concept: definition.concept, text: definition.text })));
}

/**
 * The edges relabelled with the glossary: each concept or key datum an edge carries, in a card's words or the code's,
 * named as the glossary names it - so an edge says what it carries in the words every writer uses.
 */
export function relabelCarries(graph: import("./graph.ts").Graph, glossary: GlossaryEntry[]): GraphEdge[] {
  const named = new Map<string, string>();
  for (const entry of glossary) for (const word of [...entry.fromCards, ...entry.codeWords, entry.concept]) named.set(word.toLowerCase(), entry.concept);
  return [...graph.edges.values()]
    .filter((edge) => (edge.carries ?? []).some((word) => named.has(word.toLowerCase()) && named.get(word.toLowerCase()) !== word))
    .map((edge) => ({ ...edge, carries: [...new Set(edge.carries!.map((word) => named.get(word.toLowerCase()) ?? word))] }));
}
