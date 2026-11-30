import { Type } from "typebox";
import { renderPrompt } from "../../prompts.ts";
import { records, strings, text } from "../agents.ts";
import { graphTool, submitTool } from "./agent.ts";
import { evidenceOf, type CardIndex } from "./cards.ts";
import { codebaseBlock, stepAgent, taskText, type FlowContext } from "./context.ts";
import { quoteProblem } from "./evidence-check.ts";
import { edgeId, type Evidence, type Fragment, type GraphEdge, type GraphNode } from "./graph.ts";
import { chunkText, type Chunk } from "./sort.ts";

/**
 * Step 8 of the graph capture (docs/capture.md, "8. Tests and docs"): an agent per chunk of tests or docs, each linking
 * what it reads into the graph - a `tests` edge from each test to the behaviours it exercises, a `documents` edge from
 * each statement of the docs to the behaviours it describes - found through the cards, never by pairing file names.
 */

export interface TestFact {
  name: string;
  evidence: Evidence;
  throughPublic: boolean;
  behaviours: string[];
  interface: string[];
}

export interface DocFact {
  text: string;
  evidence: Evidence;
  behaviours: string[];
}

export interface EvidenceAnswer {
  tests: TestFact[];
  docs: DocFact[];
}

const EvidenceSchema = Type.Object({ path: Type.String(), line: Type.Number(), quote: Type.String({ description: "The line, quoted exactly - part of it is enough." }) });

export const EVIDENCE_TOOL = {
  name: "submit_capture_evidence",
  label: "Submit the tests and docs",
  description: "Hand over what your chunk's tests check and its docs say, each linked to the behaviours of the cards it exercises or describes. Call it once.",
  parameters: Type.Object({
    tests: Type.Array(
      Type.Object({
        name: Type.String({ description: "The test, as its file names it: its function or its description." }),
        evidence: EvidenceSchema,
        through_public: Type.Boolean({ description: "Whether it runs the software through its interface - a command run, a request sent - rather than calling its code." }),
        behaviours: Type.Array(Type.String(), { description: "The behaviours it exercises, by node id (bhv:...): it fails if one stops happening." }),
        interface: Type.Array(Type.String(), { description: "The commands, options, routes or variables it uses, exactly." }),
      }),
    ),
    docs: Type.Array(
      Type.Object({
        text: Type.String({ description: "One statement of what the software does, as the doc says it." }),
        evidence: EvidenceSchema,
        behaviours: Type.Array(Type.String(), { description: "The behaviours it describes, by node id." }),
      }),
    ),
  }),
  convert: (params: Record<string, unknown>): EvidenceAnswer => ({
    tests: records(params.tests).map((item) => ({ name: text(item.name), evidence: evidenceOf(item.evidence), throughPublic: item.through_public === true, behaviours: strings(item.behaviours), interface: strings(item.interface) })),
    docs: records(params.docs).map((item) => ({ text: text(item.text), evidence: evidenceOf(item.evidence), behaviours: strings(item.behaviours) })),
  }),
};

export function evidenceProblems(root: string, behaviours: Set<string>, answer: EvidenceAnswer): string[] {
  const problems: string[] = [];
  for (const test of answer.tests) {
    const wrong = quoteProblem(root, test.evidence);
    if (wrong !== undefined) problems.push(`Test ${test.name}: ${wrong}.`);
    for (const id of test.behaviours) if (!behaviours.has(id)) problems.push(`Test ${test.name}: ${id} is no behaviour of the cards - find it with find_cards.`);
  }
  for (const doc of answer.docs) {
    const wrong = quoteProblem(root, doc.evidence);
    if (wrong !== undefined) problems.push(`Doc "${doc.text.slice(0, 50)}": ${wrong}.`);
    for (const id of doc.behaviours) if (!behaviours.has(id)) problems.push(`Doc "${doc.text.slice(0, 50)}": ${id} is no behaviour of the cards.`);
  }
  return problems;
}

/** An evidence chunk's agent: its tests or docs linked to the behaviours of the published cards. */
export async function evidenceOfChunk(context: FlowContext, chunk: Chunk, index: CardIndex, behaviours: Set<string>): Promise<EvidenceAnswer> {
  const label = `${chunk.type === "doc" ? "docs" : "tests"} ${chunk.id.replace(/^chunk:(test|doc):/, "")}`;
  const cards = [...index.cards.values()].map((card) => index.read(card.chunk)).join("\n\n");
  const task = taskText("facts", renderPrompt("capture/graph/evidence"), [
    codebaseBlock(context.root),
    `<your chunk ${chunk.id}>\n${chunkText(context.root, chunk)}\n</your chunk ${chunk.id}>`,
    // A few cards are shown whole; past that, the agent searches them.
    ...(cards.length < 40_000 ? [`<the cards>\n${cards}\n</the cards>`] : []),
  ]);
  const made = await context.store.run({ step: "tests", task: label, inputs: { task }, model: context.tiers["capture-analysis"] }, async (meter) => {
    const submit = submitTool(EVIDENCE_TOOL);
    const find = graphTool({ name: "find_cards", label: "Find cards", description: "Search the cards - symbols, states, concepts, summaries - for the behaviours a test or doc is about. Returns candidates with node ids; read one whole with read_card.", parameters: Type.Object({ query: Type.String() }), run: (params) => index.find(text(params.query)) });
    const read = graphTool({ name: "read_card", label: "Read a card", description: "Read one card whole: its behaviours with their node ids.", parameters: Type.Object({ id: Type.String() }), run: (params) => index.read(text(params.id)) });
    const { answer } = await stepAgent(context, { label, tier: "capture-analysis", effort: "medium", task, reads: true, rules: false, tools: [find, read, submit.tool], gate: "tests" }, meter, (session) =>
      session.untilHolds("", submit, (given) => evidenceProblems(context.root, behaviours, given)),
    );
    const value = answer ?? { tests: [], docs: [] };
    return { value, fragment: evidenceFragment(value, `task:tests/${label}`), ok: answer !== undefined };
  });
  context.graph.apply(made.fragment);
  return made.value;
}

export function evidenceFragment(answer: EvidenceAnswer, made_by: string): Fragment {
  const nodes: GraphNode[] = [];
  const edges: GraphEdge[] = [];
  for (const test of answer.tests) {
    const id = `test:${test.evidence.path}:${test.evidence.line}`;
    nodes.push({ id, kind: "test", made_by, status: "active", name: test.name, file: test.evidence.path, line: test.evidence.line, through_public: test.throughPublic, passing: "unknown", aliases: test.interface });
    for (const behaviour of test.behaviours) edges.push({ id: edgeId("tests", id, behaviour), from: id, to: behaviour, kind: "tests", made_by, status: "active", evidence: [test.evidence] });
  }
  for (const doc of answer.docs) {
    const id = `doc:${doc.evidence.path}:${doc.evidence.line}`;
    nodes.push({ id, kind: "doc", made_by, status: "active", text: doc.text, file: doc.evidence.path, line: doc.evidence.line });
    for (const behaviour of doc.behaviours) edges.push({ id: edgeId("documents", id, behaviour), from: id, to: behaviour, kind: "documents", made_by, status: "active", evidence: [doc.evidence] });
  }
  return { nodes, edges };
}
