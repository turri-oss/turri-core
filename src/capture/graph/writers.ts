import { Type } from "typebox";
import { renderPrompt } from "../../prompts.ts";
import { records, REVIEW_TEXT_RULES, strings, text } from "../agents.ts";
import { featureKey } from "../assemble.ts";
import { capturedOf, referenceBlock, stackBlock } from "../answers.ts";
import { definitionCycles, definitionProblems, featureProblems, gapProblems, isKebab, undefinedConcepts } from "../checks.ts";
import { entrySurface, interfaceConcept } from "../interface.ts";
import type { CapturedFeature, Definition, InterfaceEntry, InterfaceSurface, Part } from "../state.ts";
import { graphTool, submitTool } from "./agent.ts";
import { evidenceOf, type CardIndex } from "./cards.ts";
import { briefBlock, codebaseBlock, stepAgent, taskText, type FlowContext } from "./context.ts";
import { quoteProblem } from "./evidence-check.ts";
import { ownedBy } from "./features.ts";
import { edgeId, LINK_KINDS, type Fragment, type Graph, type GraphEdge, type GraphNode, type LinkKind } from "./graph.ts";
import { capabilitiesOf } from "./shape.ts";

/**
 * Step 9 of the graph capture (docs/capture.md, "9. Writers"): one writer per feature, all at once, each given its
 * feature's behaviours with their lines, its interface entries, its tests and the rules and concepts as settled. It
 * reads the original as it likes, writes what it finds that the cards missed back into the graph, and submits a record,
 * never a file: functional specs, scenarios, which behaviour each spec captures, what it dropped with why. The harness
 * settles names as they come - the first writer to claim a func-id keeps it - and concepts through the glossary.
 */

/** What all writers of a capture share: the func-ids taken, by part, and the glossary as it grows. */
export class WriterShared {
  readonly funcIds = new Map<string, Map<string, string>>();
  readonly glossary = new Map<string, Definition[]>();
  readonly proposed: Array<{ part: string; definition: Definition; by: string }> = [];
  /** Each import path of the library by the one it is defined at: a re-export is the same operation. */
  readonly importPaths = new Map<string, string>();

  concepts(part: string): Definition[] {
    return this.glossary.get(part) ?? [];
  }

  /** A concept proposed: refused when the glossary has it, or one of its words; added for every writer otherwise. */
  propose(part: string, definition: Definition, by: string): string {
    const known = this.concepts(part);
    const same = known.find((candidate) => candidate.concept.toLowerCase() === definition.concept.toLowerCase());
    if (same !== undefined) return `${same.concept} is in the glossary already: ${same.text} Use it.`;
    // One operation of the library is one concept, whoever names it first, by whichever of its import paths: two
    // concepts that each are it - ":X: is the operation `pkg.mod.fn(...)`" - never one that only mentions it.
    const subject = (text: string) => {
      const path = subjectPathOf(text);
      return path !== undefined && this.importPaths.has(path) ? this.importPaths.get(path) : undefined;
    };
    const mine = subject(definition.text);
    const named = mine === undefined ? undefined : known.find((candidate) => subject(candidate.text) === mine);
    if (named !== undefined) return `${named.concept} is that already: ${named.text} Use it.`;
    const problems = definitionProblems([definition], new Set(known.map((candidate) => candidate.concept)));
    if (problems.length > 0) return `Not added: ${problems.join(" ")}`;
    // A definition that names a concept the glossary has not: every module would fail to parse - the glossary stays whole.
    const missing = undefinedConcepts(`The definition of ${definition.concept}`, definition.text, new Set([...known.map((candidate) => candidate.concept), definition.concept]));
    if (missing.length > 0) return `Not added: ${missing.join(" ")} Propose each first, or say it without them.`;
    // A definition that closes a circle with the glossary - a record "answered by" the operation that answers it - is
    // one ***plain refuses: every module would fail to parse.
    const circle = definitionCycles([...known, definition]);
    if (circle.length > 0) return `Not added: ${circle.join(" ")}`;
    this.glossary.set(part, [...known, definition]);
    this.proposed.push({ part, definition, by });
    return `Added ${definition.concept} to the glossary, for every writer.`;
  }

  /** The func-ids another feature has taken first. */
  clashes(part: string, feature: string, ids: string[]): string[] {
    const taken = this.funcIds.get(part) ?? new Map<string, string>();
    return ids.filter((id) => taken.has(id) && taken.get(id) !== feature).map((id) => `The func-id \`${id}\` is taken by ${taken.get(id)}: choose another.`);
  }

  claim(part: string, feature: string, ids: string[]): void {
    const taken = this.funcIds.get(part) ?? new Map<string, string>();
    for (const id of ids) if (!taken.has(id)) taken.set(id, feature);
    this.funcIds.set(part, taken);
  }
}

/**
 * The most functional specs a writer's record may hold: one for each capability a caller invokes that its feature is
 * seeded by - a command, a route, a screen, an operation of the library - and, for a feature reached from several, or
 * a sub-writer's share of a large one, one for every four behaviours; at least one.
 */
export function mostSpecs(graph: Graph, feature: string, behaviours: number): number {
  const { capabilities } = capabilitiesOf(graph, feature);
  // The shaper's capabilities bind: a feature it named them for is written as that many, whatever its behaviours.
  if (graph.node(feature)?.capabilities !== undefined) return Math.max(1, capabilities.length);
  return Math.max(1, capabilities.length, Math.ceil(behaviours / 4));
}

/** The import paths a text names in code: `plain_parser.plain_file.plain_file_parser(...)`, `app.errors.NotFound`. */
export function importPathsIn(text: string): string[] {
  return [...text.matchAll(/`([A-Za-z_]\w*(?:\.[A-Za-z_]\w*)+)(?=[`(\s])/g)].map((match) => match[1]!);
}

/** The import path a concept's definition says it is - ":X: is the operation `pkg.mod.fn(...)`", "is the record `pkg.R`" - if it says one. */
export function subjectPathOf(text: string): string | undefined {
  return /^\s*:[^:\s]+:\s+is\s+(?:the|an?)\s+[^`]{0,40}?`([A-Za-z_]\w*(?:\.[A-Za-z_]\w*)+)/.exec(text)?.[1];
}

export interface WrittenFeature {
  captured: CapturedFeature;
  /** Which behaviours each functional spec captures, by func-id. */
  captures: Record<string, string[]>;
  droppedBehaviours: Array<{ behaviour: string; why: string }>;
  fromTests: Array<{ funcId: string; scenarioId: string; test: string }>;
}

const ScenarioSchema = Type.Array(Type.Object({ scenario_id: Type.String(), text: Type.String(), from_test: Type.Optional(Type.String({ description: "The test (test:... id) it checks what it checks, when it is one of the original's tests recast." })) }));

export const WRITER_TOOL = {
  name: "submit_capture_feature",
  label: "Submit the feature",
  description: "Your feature as a record: its functional specs in build order, each with its scenarios and the behaviours it captures; the behaviours you dropped with why; what you assumed, are unsure of and judged incidental. Call it once; the harness checks it and sends it back with what is wrong - then send only the functional specs you change, and name the rest in unchanged.",
  parameters: Type.Object({
    unchanged: Type.Optional(Type.Array(Type.String(), { description: "When your record was sent back: the func-ids of the functional specs you sent last that stand as they were - leave those out of functional_specs. A functional spec you send replaces the one of its func-id; one you neither send nor name here is gone. The lists you leave empty are kept as you sent them last." })),
    functional_specs: Type.Array(
      Type.Object({
        func_id: Type.String({ description: "Short kebab-case, unique in the part: the first writer to claim one keeps it." }),
        text: Type.String({ description: "What the software does, as ***plain: its first line the behaviour, then its detail." }),
        captures: Type.Array(Type.String(), { description: "The behaviours (bhv:... ids) it captures." }),
        conformance: Type.Optional(ScenarioSchema),
        acceptance: Type.Optional(ScenarioSchema),
      }),
    ),
    dropped_behaviours: Type.Array(Type.Object({ behaviour: Type.String(), why: Type.String() }), { description: "Behaviours you were given and left out, each with why." }),
    assumptions: Type.Array(Type.String(), { description: "What you decided where the code left it open." }),
    uncertain: Type.Array(Type.String(), { description: "What you captured without being sure of it." }),
    dropped: Type.Array(Type.String(), { description: "Interface you judged not the software's - by its exact name - and behaviour judged incidental, a line each with why." }),
  }),
  convert: (params: Record<string, unknown>): WrittenFeature => {
    const specs = records(params.functional_specs);
    const captured = capturedOf({ ...params, definitions: [] });
    return {
      captured,
      captures: Object.fromEntries(specs.map((spec) => [text(spec.func_id), strings(spec.captures)])),
      droppedBehaviours: records(params.dropped_behaviours).map((item) => ({ behaviour: text(item.behaviour), why: text(item.why) })),
      fromTests: specs.flatMap((spec) =>
        [...records(spec.conformance), ...records(spec.acceptance)].filter((scenario) => text(scenario.from_test) !== "").map((scenario) => ({ funcId: text(spec.func_id), scenarioId: text(scenario.scenario_id), test: text(scenario.from_test) })),
      ),
    };
  },
};

/**
 * A record sent again after a send-back, laid over the last one: the functional specs sent replace theirs by func-id,
 * those named unchanged stand, in the last record's order with the new ones after; an empty list is kept as it was.
 */
export function resubmitted(last: Record<string, unknown> | undefined, given: Record<string, unknown>): Record<string, unknown> {
  const { unchanged, ...rest } = given;
  const kept = new Set(strings(unchanged));
  if (last === undefined || kept.size === 0) return rest;
  const sent = new Map(records(rest.functional_specs).map((spec) => [text(spec.func_id), spec]));
  const specs: Record<string, unknown>[] = [];
  for (const spec of records(last.functional_specs)) {
    const id = text(spec.func_id);
    if (sent.has(id)) {
      specs.push(sent.get(id)!);
      sent.delete(id);
    } else if (kept.has(id)) specs.push(spec);
  }
  const lists = Object.fromEntries(["dropped_behaviours", "assumptions", "uncertain", "dropped"].map((key) => [key, Array.isArray(rest[key]) && rest[key].length > 0 ? rest[key] : (last[key] ?? [])]));
  return { ...rest, ...lists, functional_specs: [...specs, ...sent.values()] };
}

export interface WriterInput {
  part: Part;
  feature: string;
  /** Behaviours it must account for: those it owns, and any added for a gap. */
  behaviours: string[];
  entries: InterfaceEntry[];
  /** For a gap writer of the interface: surfaces it captures or drops by name. */
  surfaces?: InterfaceSurface[];
  pythonApi?: string;
  /** The module its feature is in, and what the modules before it build: its scenarios use only that. */
  module?: WriterModule;
}

/** A feature's module, as its writer is told it: its place in the chain, what it and the modules before it build. */
export interface WriterModule {
  name: string;
  concern: string;
  /** Its place in the part's chain, from 1, of how many. */
  at: number;
  of: number;
  /** The capabilities its features are seeded by: commands by their names, operations by their import paths. */
  builds: string[];
  before: Array<{ name: string; concern: string; builds: string[] }>;
  after: string[];
}

/** A feature's capabilities - one functional spec each - and their helpers, written as part of them. */
function capabilitiesBlock(graph: Graph, feature: string): string {
  const { capabilities, helpers } = capabilitiesOf(graph, feature);
  if (capabilities.length === 0 && helpers.length === 0) return "";
  const named = (entries: GraphNode[]) => entries.map((entry) => `\`${entry.name}\``).join(", ");
  return [
    `<capabilities of your feature>`,
    capabilities.length > 0 ? `One functional spec each: ${named(capabilities)}.` : "No entry of its own: one functional spec for what its behaviours do.",
    ...(helpers.length > 0 ? [`Helpers of them, written as part of them and never specs of their own: ${named(helpers)}.`] : []),
    `</capabilities of your feature>`,
  ].join("\n");
}

/** Where the feature's module sits, for its writer: what is built when its scenarios run, and what is not yet. */
function moduleBlock(module: WriterModule): string {
  const builds = (list: string[]) => (list.length > 0 ? `: ${list.map((name) => `\`${name}\``).join(", ")}` : "");
  return [
    `<your module>`,
    `${module.name} - ${module.concern} - module ${module.at} of ${module.of}${builds(module.builds)}.`,
    ...(module.before.length > 0 ? ["Built before it, there when its scenarios run:", ...module.before.map((before) => `- ${before.name} - ${before.concern}${builds(before.builds)}`)] : ["Nothing is built before it."]),
    ...(module.after.length > 0 ? [`Built after it, not there when its scenarios run: ${module.after.join(", ")}.`] : []),
    `</your module>`,
  ].join("\n");
}

/** What the writer's tools can reach and record: the cards, the graph, and what it writes back. */
function writerTools(context: FlowContext, index: CardIndex, shared: WriterShared, input: WriterInput, added: { nodes: GraphNode[]; edges: GraphEdge[]; behaviours: string[] }): ReturnType<typeof graphTool>[] {
  const graph = context.graph;
  const by = `task:writers/${input.feature}`;
  return [
    graphTool({ name: "read_card", label: "Read a card", description: "Read one card whole: its chunk's symbols, states and behaviours with their node ids.", parameters: Type.Object({ id: Type.String() }), run: (params) => index.read(text(params.id)) }),
    graphTool({ name: "find_cards", label: "Find cards", description: "Search the cards for a name or a few words: candidates with node ids, ranked; it never decides.", parameters: Type.Object({ query: Type.String() }), run: (params) => index.find(text(params.query)) }),
    graphTool({
      name: "owner_of",
      label: "Who owns it",
      description: "Which feature or rule owns a behaviour - by its node id, or the behaviours whose text has some words - so you refer to another feature's behaviour rather than capturing it.",
      parameters: Type.Object({ name: Type.String() }),
      run: (params) => {
        const asked = text(params.name);
        const behaviours = graph.node(asked)?.kind === "behaviour" ? [graph.node(asked)!] : graph.all("behaviour").filter((node) => node.text?.toLowerCase().includes(asked.toLowerCase()));
        if (behaviours.length === 0) return `No behaviour is ${asked}.`;
        return behaviours.slice(0, 12).map((node) => `- ${node.id} ${node.text}: ${graph.into(node.id, "owns", "instance").map((edge) => edge.from).join(", ") || (node.plumbing !== undefined ? `plumbing - ${node.plumbing}` : "no owner")}`).join("\n");
      },
    }),
    graphTool({
      name: "tests_of",
      label: "Tests of it",
      description: "The original's tests that exercise a behaviour (by node id) or a feature (by its id): each test's name, file and line.",
      parameters: Type.Object({ name: Type.String() }),
      run: (params) => {
        const asked = text(params.name);
        const behaviours = graph.node(asked)?.kind === "feature" ? ownedBy(graph, asked) : [asked];
        const tests = [...new Set(behaviours.flatMap((id) => graph.into(id, "tests").map((edge) => edge.from)))].map((id) => graph.node(id)).filter((node): node is GraphNode => node !== undefined);
        return tests.length === 0 ? `No test of ${asked} is known.` : tests.map((test) => `- ${test.id} "${test.name}" (${test.through_public === true ? "through its interface" : "calls its code"})`).join("\n");
      },
    }),
    graphTool({
      name: "add_behaviour",
      label: "Add a behaviour",
      description: "A behaviour no card named that your feature does, with the line that does it, quoted - grepped like a card's. You then capture it or drop it with why, as your own.",
      parameters: Type.Object({ text: Type.String(), visible: Type.String({ description: "user or internal" }), evidence: Type.Object({ path: Type.String(), line: Type.Number(), quote: Type.String() }) }),
      run: (params) => {
        const evidence = evidenceOf(params.evidence);
        const wrong = quoteProblem(context.root, evidence);
        if (wrong !== undefined) return `Not added: ${wrong}.`;
        const id = `bhv:${evidence.path}:${evidence.line}`;
        if (graph.node(id) !== undefined || added.behaviours.includes(id)) return `${id} is a behaviour already: ${graph.node(id)?.text ?? ""}`;
        added.nodes.push({ id, kind: "behaviour", made_by: by, status: "active", text: text(params.text), evidence, visible: text(params.visible) === "internal" ? "internal" : "user" });
        added.edges.push({ id: edgeId("owns", input.feature, id), from: input.feature, to: id, kind: "owns", made_by: by, status: "active" });
        added.behaviours.push(id);
        return `Added ${id}: capture it, or drop it with why.`;
      },
    }),
    graphTool({
      name: "link",
      label: "Link two things",
      description: `An edge both cards missed: from a behaviour to a symbol, state or file (node ids), with the line at each end quoted. Kinds: ${LINK_KINDS.join(", ")}.`,
      parameters: Type.Object({ from: Type.String(), to: Type.String(), kind: Type.String(), why: Type.String(), at: Type.Object({ path: Type.String(), line: Type.Number(), quote: Type.String() }), there: Type.Object({ path: Type.String(), line: Type.Number(), quote: Type.String() }) }),
      run: (params) => {
        const from = text(params.from);
        const to = text(params.to);
        if (graph.node(from) === undefined && !added.behaviours.includes(from)) return `${from} is no behaviour.`;
        if (graph.node(to) === undefined) return `${to} is no node of the graph.`;
        const ends = [evidenceOf(params.at), evidenceOf(params.there)];
        const wrong = ends.map((item) => quoteProblem(context.root, item)).find((problem) => problem !== undefined);
        if (wrong !== undefined) return `Not linked: ${wrong}.`;
        const kind = (LINK_KINDS as readonly string[]).includes(text(params.kind)) ? (text(params.kind) as LinkKind) : "uses";
        added.edges.push({ id: edgeId(kind, from, to), from, to, kind, why: text(params.why), evidence: ends, made_by: by, status: "active" });
        return `Linked ${from} ${kind} ${to}.`;
      },
    }),
    graphTool({
      name: "dispute",
      label: "Dispute a fact",
      description: "A fact on a card or a rule you hold wrong - a behaviour, a symbol, a rule - with the line that shows it. The harness checks the line and marks the fact disputed.",
      parameters: Type.Object({ id: Type.String(), why: Type.String(), evidence: Type.Object({ path: Type.String(), line: Type.Number(), quote: Type.String() }) }),
      run: (params) => {
        const id = text(params.id);
        const node = graph.node(id);
        if (node === undefined) return `${id} is no node of the graph.`;
        const wrong = quoteProblem(context.root, evidenceOf(params.evidence));
        if (wrong !== undefined) return `Not disputed: ${wrong}.`;
        added.nodes.push({ ...node, status: "disputed", why: `${by}: ${text(params.why)}` });
        return `${id} is marked disputed.`;
      },
    }),
    graphTool({
      name: "propose_concept",
      label: "Propose a concept",
      description: "A concept your functional specs need that the glossary lacks: its name (:LikeThis:) and one plain sentence starting with it. Refused when the glossary has the same idea; added for every writer otherwise.",
      parameters: Type.Object({ concept: Type.String(), text: Type.String() }),
      run: (params) => shared.propose(input.part.name, { concept: text(params.concept), text: text(params.text) }, input.feature),
    }),
  ];
}

/** What does not hold in a writer's record: the feature checks, every behaviour accounted for, func-ids free, tests real. */
export function writtenProblems(context: FlowContext, shared: WriterShared, input: WriterInput, behaviours: string[], answer: WrittenFeature, claimant: string = input.feature): string[] {
  const problems = featureProblems(answer.captured, shared.concepts(input.part.name), Number.POSITIVE_INFINITY, { uncapped: true, mayBeEmpty: input.surfaces !== undefined });
  const ids = new Set(answer.captured.specs.map((spec) => spec.funcId));
  const captured = new Set(Object.values(answer.captures).flat());
  const dropped = new Set(answer.droppedBehaviours.map((item) => item.behaviour));
  const left = behaviours.filter((id) => !captured.has(id) && !dropped.has(id));
  if (left.length > 0) problems.push(`Account for every behaviour you were given: ${left.join(", ")} - capture each in a functional spec's captures, or drop it with why.`);
  for (const [funcId, list] of Object.entries(answer.captures)) for (const id of list) if (!behaviours.includes(id) && context.graph.node(id)?.kind !== "behaviour") problems.push(`${funcId} captures ${id}, which is no behaviour.`);
  for (const item of answer.droppedBehaviours) if (item.why === "") problems.push(`Say why ${item.behaviour} is dropped.`);
  for (const test of answer.fromTests) {
    if (!ids.has(test.funcId)) continue;
    if (context.graph.node(test.test)?.kind !== "test") problems.push(`Scenario ${test.scenarioId} of ${test.funcId}: ${test.test} is no test - give a test:... id, or none.`);
  }
  // One functional spec per capability a caller invokes, its cases its bullets and scenarios: never more specs than that.
  const most = mostSpecs(context.graph, input.feature, behaviours.length);
  if (input.surfaces === undefined && answer.captured.specs.length > most)
    problems.push(
      `Your record has ${answer.captured.specs.length} functional specs, and your feature ${most === 1 ? "one capability" : `${most} capabilities`} a caller invokes: one functional spec each - fold the rest into them, their refusals, edge cases and errors as bullets and scenarios of the capability they are of.`,
    );
  problems.push(...shared.clashes(input.part.name, claimant, [...ids]));
  if (input.surfaces !== undefined) problems.push(...gapProblems(answer.captured, input.surfaces));
  for (const funcId of ids) if (!isKebab(funcId)) problems.push(`${funcId} is not short kebab-case.`);
  return problems;
}

/** The writer's context: the stack and rules, the glossary, the other features, its own with its behaviours, entries and tests. */
function writerContext(context: FlowContext, shared: WriterShared, input: WriterInput): string[] {
  const graph = context.graph;
  const node = graph.node(input.feature);
  const behaviour = (id: string) => {
    const found = graph.node(id);
    return found === undefined ? `- ${id}` : `- ${id} (${found.visible ?? "user"}): ${found.text}`;
  };
  const tests = [...new Set(input.behaviours.flatMap((id) => graph.into(id, "tests").map((edge) => edge.from)))].map((id) => graph.node(id)).filter((test): test is GraphNode => test !== undefined);
  const docs = [...new Set(input.behaviours.flatMap((id) => graph.into(id, "documents").map((edge) => edge.from)))].map((id) => graph.node(id)).filter((doc): doc is GraphNode => doc !== undefined);
  const others = graph.all("feature").filter((other) => other.id !== input.feature);
  const concept = interfaceConcept(input.part.name);
  // The library's operations the feature is reached through - the exports that seed it or make its behaviours happen -
  // and what they raise or return: the exports attached to it.
  const operations = [...new Set([...graph.into(input.feature, "seeds", "attaches").map((edge) => edge.from), ...input.behaviours.flatMap((id) => graph.into(id, "exposes").map((edge) => edge.from))])]
    .map((id) => graph.node(id))
    .filter((entry): entry is GraphNode => entry?.kind === "entry" && entry.type === "export");
  return [
    codebaseBlock(context.root),
    briefBlock(context),
    `<part>\n${input.part.name} - ${input.part.about}\n</part>`,
    ...(input.module !== undefined ? [moduleBlock(input.module)] : []),
    capabilitiesBlock(graph, input.feature),
    stackBlock(input.part),
    `<concepts>\n${shared.concepts(input.part.name).map((definition) => `- ${definition.text}`).join("\n") || "None given."}\n</concepts>`,
    `<the other features>\n${others.map((other) => `- ${other.id} - ${other.about ?? ""}`).join("\n") || "None."}\n</the other features>`,
    [`<your feature ${input.feature}>`, node?.about ?? "", "", "Its behaviours - each to capture or drop with why:", ...input.behaviours.map(behaviour), `</your feature ${input.feature}>`].join("\n"),
    input.surfaces !== undefined
      ? referenceBlock("the interface to capture", renderPrompt("capture/capture-gaps"), input.entries, input.surfaces.filter((surface) => !input.entries.some((entry) => entrySurface(entry).name === surface.name)))
      : referenceBlock("the interface of your feature", renderPrompt("capture/capture-reference-yours", { concept }), input.entries, []),
    ...(operations.length > 0 ? [`<the library's operations of your feature>\n${operations.map((entry) => `- \`${entry.name}${entry.signature !== undefined && !entry.signature.startsWith("class ") ? entry.signature : ""}\`${entry.signature?.startsWith("class ") === true ? ` - \`${entry.signature}\`` : ""}${(entry.aliases ?? []).length > 0 ? `, also imported as ${entry.aliases!.map((alias) => `\`${alias}\``).join(", ")}` : ""} (${entry.where})`).join("\n")}\n</the library's operations of your feature>`] : []),
    ...(input.pythonApi !== undefined ? [renderPrompt("capture/capture-python-api", { concept, api: input.pythonApi.slice(0, 12_000) })] : []),
    `<its tests>\n${tests.map((test) => `- ${test.id} "${test.name}" (${test.through_public === true ? "through its interface" : "calls its code"}): ${graph.out(test.id, "tests").map((edge) => edge.to).join(", ")}`).join("\n") || "The original has no test of it."}\n</its tests>`,
    ...(docs.length > 0 ? [`<its docs>\n${docs.map((doc) => `- ${doc.id}: ${doc.text}`).join("\n")}\n</its docs>`] : []),
  ];
}

/** One writer: its feature written as a record, checked, stored under the feature's id. */
export async function writeFeature(context: FlowContext, index: CardIndex, shared: WriterShared, input: WriterInput, label = `writer ${input.feature.replace(/^feature:/, "")}`): Promise<{ written?: WrittenFeature; fragment: Fragment }> {
  const task = taskText("writer", renderPrompt("capture/graph/writer"), writerContext(context, shared, input));
  const made = await context.store.run({ step: "writers", task: label, inputs: { task, glossary: shared.concepts(input.part.name) }, model: context.tiers.capture }, async (meter) => {
    const added = { nodes: [] as GraphNode[], edges: [] as GraphEdge[], behaviours: [] as string[] };
    // Sent back, a writer sends only the functional specs it changes: the record is the last one with those laid over it.
    let last: Record<string, unknown> | undefined;
    const submit = submitTool({ ...WRITER_TOOL, convert: (params: Record<string, unknown>) => WRITER_TOOL.convert((last = resubmitted(last, params))) });
    const tools = [...writerTools(context, index, shared, input, added), submit.tool];
    // Writers hand over records - functional specs, scenarios, the behaviours each captures - so they get the rules for
    // those alone: never a module's frontmatter, its imports or its reqs, which code writes.
    const { answer } = await stepAgent(context, { label, tier: "capture", effort: "high", task, reads: true, rules: REVIEW_TEXT_RULES, tools, gate: "writers" }, meter, (session) =>
      session.untilHolds("", submit, (written) => {
        // A sub-writer claims as itself: two writers of one feature never share a func-id either.
        const problems = writtenProblems(context, shared, input, [...input.behaviours, ...added.behaviours], written, label);
        // The first to claim a func-id keeps it: claimed as soon as a record holds.
        if (problems.length === 0) shared.claim(input.part.name, label, written.captured.specs.map((spec) => spec.funcId));
        return problems;
      }),
    );
    const fragment = writtenFragment(context, input, answer, added);
    return { value: answer, fragment, ok: answer !== undefined };
  });
  if (made.cached && made.value !== undefined) shared.claim(input.part.name, label, made.value.captured.specs.map((spec) => spec.funcId));
  return { ...(made.value !== undefined ? { written: made.value } : {}), fragment: made.fragment ?? {} };
}

/** A written feature in the graph: its specs, what each captures, what was dropped, the scenarios recast from tests. */
function writtenFragment(context: FlowContext, input: WriterInput, answer: WrittenFeature | undefined, added: { nodes: GraphNode[]; edges: GraphEdge[] }): Fragment {
  const by = `task:writers/${input.feature}`;
  const nodes: GraphNode[] = [...added.nodes];
  const edges: GraphEdge[] = [...added.edges];
  if (answer === undefined) return { nodes, edges };
  const feature = context.graph.node(input.feature);
  if (feature !== undefined) nodes.push({ ...feature, phase: "written" });
  for (const spec of answer.captured.specs) {
    const id = `spec:${input.part.name}:${spec.funcId}`;
    nodes.push({ id, kind: "spec", made_by: by, status: "active", func_id: spec.funcId, text: spec.text, part: input.part.name });
    for (const behaviour of answer.captures[spec.funcId] ?? []) edges.push({ id: edgeId("captures", id, behaviour), from: id, to: behaviour, kind: "captures", made_by: by, status: "active" });
  }
  for (const item of answer.droppedBehaviours) edges.push({ id: edgeId("drops", input.feature, item.behaviour), from: input.feature, to: item.behaviour, kind: "drops", why: item.why, made_by: by, status: "active" });
  for (const item of answer.fromTests) {
    const from = `spec:${input.part.name}:${item.funcId}#${item.scenarioId}`;
    edges.push({ id: edgeId("from-test", from, item.test), from, to: item.test, kind: "from-test", made_by: by, status: "active" });
  }
  return { nodes, edges };
}

/** The key a written feature is kept under in the capture's state: its part, then its name. */
export function stateKey(part: string, feature: string): string {
  return featureKey(part, feature.replace(/^feature:/, ""));
}
