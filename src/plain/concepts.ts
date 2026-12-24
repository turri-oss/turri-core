import { simpleCycles } from "./cycles.ts";
import { PlainSyntaxError } from "./errors.ts";
import { renderToMarkdown, type AnyNode, type Section } from "./markdown.ts";
import {
  DEFINITIONS,
  FUNCTIONAL_REQUIREMENTS,
  NON_FUNCTIONAL_REQUIREMENTS,
  TEST_REQUIREMENTS,
  getFunctionalSpecs,
  getSectionItems,
  type MarshalledPlainSource,
  type MementoItem,
} from "./memento.ts";

// :Plain: func-id: recognise-concepts
export const DEFAULT_CONCEPT_DEFINITIONS: Readonly<Record<string, string>> = {
  ":ConformanceTests:": "the tests, written apart from the code, that check it conforms to the functional specs",
  ":UnitTests:": "the unit tests written with the code of each functional spec",
  ":AcceptanceTest:": "a test that checks one functional spec does what its acceptance tests say",
  ":AcceptanceTests:": "the tests that check a functional spec does what its acceptance tests say",
  ":Implementation:": "the software that implements the module's functional specs",
  ":plainDefinitions:": "the content of the module's ***definitions*** section",
  ":plainImplementationReqs:": "the content of the module's ***implementation reqs*** section",
  ":plainFunctionality:": "the content of the module's ***functional specs*** section",
  ":plainTestReqs:": "the content of the module's ***test reqs*** section",
  ":plainImplementationCode:": "the code generated from the module",
};

// :Plain: func-id: recognise-concepts
export const DEFAULT_CONCEPTS: Set<string> = new Set(Object.keys(DEFAULT_CONCEPT_DEFINITIONS));

// :Plain: func-id: order-definitions
export const MAX_REPORTED_CYCLES = 10;

const CONCEPT_CHARACTERS = "+\\-.0-9A-Z_a-z";
const DEFINITION_LIST = /^-\s(:[^:]+:)(?:,\s*:[^:]+:)*/;
const CANDIDATE_TOKENS = /:[^:]+:/g;
const LEADING_TOKEN = new RegExp(`^:[${CONCEPT_CHARACTERS}]+:$`);
const COMPLETE_TOKEN = new RegExp(`:[${CONCEPT_CHARACTERS}]+:`, "g");
const PARTIAL_TOKEN = new RegExp(`:[${CONCEPT_CHARACTERS}]*$`);

// :Plain: func-id: recognise-concepts
/** Every concept written in a piece of text - `:User:` - with where it is, as the parser reads concepts in a memento. */
export function findConcepts(text: string): Array<{ concept: string; start: number; end: number }> {
  const results: Array<{ concept: string; start: number; end: number }> = [];
  COMPLETE_TOKEN.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = COMPLETE_TOKEN.exec(text)) !== null) {
    results.push({ concept: match[0], start: match.index, end: match.index + match[0].length });
  }
  return results;
}

// :Plain: func-id: recognise-concepts
/** The concept being typed at the end of a piece of text - `:Us` - with where it starts, or undefined when there is none. */
export function conceptBeingTyped(text: string): { typed: string; start: number } | undefined {
  const complete = findConcepts(text);
  const afterLast = complete.length > 0 ? complete[complete.length - 1]!.end : 0;
  const tail = text.slice(afterLast);
  const match = PARTIAL_TOKEN.exec(tail);
  if (!match) return undefined;
  return { typed: match[0], start: afterLast + match.index };
}

// :Plain: func-id: recognise-concepts
export function definitionText(text: string): string {
  const trimmed = text.trimStart();
  const match = DEFINITION_LIST.exec(trimmed);
  if (match) return trimmed.slice(match[0].length).trim();
  return trimmed.replace(/^-\s+/, "").trim();
}

// :Plain: func-id: recognise-concepts
export function extractConceptsFromDefinition(text: string): [string[], string[]] {
  const trimmed = text.trimStart();
  const match = DEFINITION_LIST.exec(trimmed);
  if (!match) {
    return [
      [],
      [`Syntax error: Invalid definition text: ${text}. Should start with \`- :<concept>:\` (where <concept> is any string that does not contain \`:\`).`],
    ];
  }
  const concepts: string[] = [];
  const errors: string[] = [];
  CANDIDATE_TOKENS.lastIndex = 0;
  let tokenMatch: RegExpExecArray | null;
  while ((tokenMatch = CANDIDATE_TOKENS.exec(match[0])) !== null) {
    const candidate = tokenMatch[0];
    if (LEADING_TOKEN.test(candidate)) {
      concepts.push(candidate);
    } else {
      errors.push(`Syntax error: Invalid concept: ${candidate}. Should contain only letters, numbers, hyphens and dots.`);
    }
  }
  return [concepts, errors];
}

// :Plain: func-id: recognise-concepts
export function extractConceptsFromText(text: string): string[] {
  return findConcepts(text).map((entry) => entry.concept);
}

// :Plain: func-id: recognise-concepts
export function collectConcepts(plainSource: MarshalledPlainSource): [string[], string[]] {
  const defined: string[] = [];
  const errors: string[] = [];
  for (const item of getSectionItems(plainSource, DEFINITIONS) ?? []) {
    const [concepts, itemErrors] = extractConceptsFromDefinition(item.markdown);
    defined.push(...concepts);
    errors.push(...itemErrors);
  }
  return [defined, errors];
}

function checkUndefinedInSection(items: Array<{ markdown: string }>, sectionName: string, allowed: Set<string>, errors: string[]): void {
  for (const item of items) {
    for (const used of extractConceptsFromText(item.markdown)) {
      if (!allowed.has(used)) {
        errors.push(`Syntax error: Concept ${used} is not defined in the definitions. ${sectionName}: ${item.markdown}`);
      }
    }
  }
}

// :Plain: func-id: recognise-concepts
export function validateConcepts(marshalled: MarshalledPlainSource): string[] {
  const [definedConcepts, errors] = collectConcepts(marshalled);
  const seen = new Set<string>();
  const misused = new Set<string>();
  for (const concept of definedConcepts) {
    if (seen.has(concept) || DEFAULT_CONCEPTS.has(concept)) misused.add(concept);
    seen.add(concept);
  }
  if (misused.size > 0) {
    errors.push(`Syntax error: Concepts were defined multiple times: ${[...misused].join(", ")} .`);
  }

  const allowed = new Set<string>([...definedConcepts, ...DEFAULT_CONCEPTS]);
  checkUndefinedInSection(getSectionItems(marshalled, NON_FUNCTIONAL_REQUIREMENTS) ?? [], NON_FUNCTIONAL_REQUIREMENTS, allowed, errors);
  checkUndefinedInSection(getSectionItems(marshalled, TEST_REQUIREMENTS) ?? [], TEST_REQUIREMENTS, allowed, errors);
  checkUndefinedInSection(getFunctionalSpecs(marshalled), FUNCTIONAL_REQUIREMENTS, allowed, errors);
  checkUndefinedInSection(getSectionItems(marshalled, DEFINITIONS) ?? [], DEFINITIONS, allowed, errors);
  return errors;
}

// :Plain: func-id: recognise-concepts
export function findConceptDefinitionsInPlainSource(concept: string, definitions: Section | null): AnyNode[] {
  if (!definitions) return [];
  const matched: AnyNode[] = [];
  for (const child of definitions.children) {
    const [defined] = extractConceptsFromDefinition(renderToMarkdown(child).trim());
    if (defined.includes(concept)) matched.push(child);
  }
  return matched;
}

function compareCycles(a: string[], b: string[], order: Map<string, number>): number {
  const firstDiff = (order.get(a[0]!) ?? 0) - (order.get(b[0]!) ?? 0);
  if (firstDiff !== 0) return firstDiff;
  if (a.length !== b.length) return a.length - b.length;
  for (let i = 0; i < a.length; i++) {
    const diff = (order.get(a[i]!) ?? 0) - (order.get(b[i]!) ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

function formatSingleCycle(cycle: string[], index: number, conceptDefinitions: Map<string, MementoItem>): string {
  const header = `Cycle ${index + 1}: ${[...cycle, cycle[0]!].join(" -> ")}`;
  const seenItems = new Set<MementoItem>();
  const lines = [header];
  for (const concept of cycle) {
    const item = conceptDefinitions.get(concept);
    if (item && !seenItems.has(item)) {
      seenItems.add(item);
      lines.push(item.markdown);
    }
  }
  return lines.join("\n");
}

// :Plain: func-id: order-definitions
export function formatCyclesError(adjacency: Map<string, string[]>, conceptDefinitions: Map<string, MementoItem>): string {
  const order = new Map<string, number>();
  let idx = 0;
  for (const concept of conceptDefinitions.keys()) order.set(concept, idx++);
  for (const concept of adjacency.keys()) {
    if (!order.has(concept)) order.set(concept, idx++);
  }

  const orderedGraph = new Map<string, string[]>();
  for (const concept of order.keys()) {
    if (adjacency.has(concept)) orderedGraph.set(concept, adjacency.get(concept)!);
  }

  const cycles: string[][] = [];
  for (const cycle of simpleCycles(orderedGraph, 200)) {
    cycles.push(cycle);
  }
  cycles.sort((a, b) => compareCycles(a, b, order));

  const truncated = cycles.length > MAX_REPORTED_CYCLES;
  const shown = cycles.slice(0, MAX_REPORTED_CYCLES);
  const intro = truncated
    ? `Plain syntax error: Found more than ${MAX_REPORTED_CYCLES} cycles in concept definitions. Cycles are not allowed.\nShowing the first ${MAX_REPORTED_CYCLES}.`
    : `Plain syntax error: Found ${cycles.length} cycle(s) in concept definitions. Cycles are not allowed.`;

  const body = shown.map((cycle, index) => formatSingleCycle(cycle, index, conceptDefinitions)).join("\n\n");
  return body ? `${intro}\n\n${body}` : intro;
}

function buildDefinitionGraphs(definitions: MementoItem[]): {
  conceptDefinitions: Map<string, MementoItem>;
  itemConcepts: Map<MementoItem, string[]>;
  depGraph: Map<string, string[]>;
  refGraph: Map<string, string[]>;
  inDegree: Map<string, number>;
} {
  const conceptDefinitions = new Map<string, MementoItem>();
  const itemConcepts = new Map<MementoItem, string[]>();
  const depGraph = new Map<string, string[]>();
  const refGraph = new Map<string, string[]>();
  const inDegree = new Map<string, number>();

  for (const def of definitions) {
    const [introduced] = extractConceptsFromDefinition(def.markdown);
    itemConcepts.set(def, introduced);
    for (const concept of introduced) {
      if (!conceptDefinitions.has(concept)) {
        conceptDefinitions.set(concept, def);
        depGraph.set(concept, []);
        refGraph.set(concept, []);
        inDegree.set(concept, 0);
      }
    }
  }

  for (const def of definitions) {
    const introduced = itemConcepts.get(def) ?? [];
    const coDefined = new Set(introduced);
    const body = definitionText(def.markdown);
    const deps = [...new Set(extractConceptsFromText(body))].filter((dep) => conceptDefinitions.has(dep) && !DEFAULT_CONCEPTS.has(dep) && !coDefined.has(dep));
    for (const concept of introduced) {
      for (const dep of deps) {
        depGraph.get(dep)!.push(concept);
        refGraph.get(concept)!.push(dep);
        inDegree.set(concept, (inDegree.get(concept) ?? 0) + 1);
      }
    }
  }

  return { conceptDefinitions, itemConcepts, depGraph, refGraph, inDegree };
}

// :Plain: func-id: order-definitions
export function sortDefinitions(definitions: MementoItem[]): void {
  const { conceptDefinitions, itemConcepts, depGraph, refGraph, inDegree } = buildDefinitionGraphs(definitions);
  const queue: string[] = [];
  for (const [concept, degree] of inDegree) {
    if (degree === 0) queue.push(concept);
  }

  const ranks = new Map<string, number>();
  let nextRank = 0;
  let head = 0;
  while (head < queue.length) {
    const current = queue[head++]!;
    ranks.set(current, nextRank++);
    for (const dependant of depGraph.get(current) ?? []) {
      const updated = (inDegree.get(dependant) ?? 0) - 1;
      inDegree.set(dependant, updated);
      if (updated === 0) queue.push(dependant);
    }
  }

  if (ranks.size < conceptDefinitions.size) {
    throw new PlainSyntaxError(formatCyclesError(refGraph, conceptDefinitions));
  }

  const rankOf = (item: MementoItem): number => {
    const concepts = itemConcepts.get(item) ?? [];
    return concepts.length > 0 ? (ranks.get(concepts[concepts.length - 1]!) ?? 0) : 0;
  };
  definitions.sort((a, b) => rankOf(a) - rankOf(b));
}
