// Concept recognition, validation, cycle reporting and dependency ordering.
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

export const DEFAULT_CONCEPTS: Set<string> = new Set(Object.keys(DEFAULT_CONCEPT_DEFINITIONS));

const CONCEPT_CHARACTERS = "+\\-.0-9A-Z_a-z";
const COMPLETE_CONCEPT = new RegExp(`:[${CONCEPT_CHARACTERS}]+:`, "g");
const PARTIAL_CONCEPT = new RegExp(`:[${CONCEPT_CHARACTERS}]*$`);
const VALID_LEADING_CONCEPT = new RegExp(`^:[${CONCEPT_CHARACTERS}]+:$`);
const DEFINITION_PREFIX = /^\s*-\s+(:[^:]+:(?:,\s*:[^:]+:)*)/;
const CANDIDATE_TOKENS = /:[^:]+:/g;

export const MAX_REPORTED_CYCLES = 10;

/** Every concept written in a piece of text - `:User:` - with where it is, as the parser reads concepts in a memento. */
export function findConcepts(text: string): Array<{ concept: string; start: number; end: number }> {
  const results: Array<{ concept: string; start: number; end: number }> = [];
  COMPLETE_CONCEPT.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = COMPLETE_CONCEPT.exec(text)) !== null) {
    results.push({
      concept: match[0],
      start: match.index,
      end: match.index + match[0].length,
    });
  }
  return results;
}

/** The concept being typed at the end of a piece of text - `:Us` - with where it starts, or undefined when there is none. */
export function conceptBeingTyped(text: string): { typed: string; start: number } | undefined {
  const complete = findConcepts(text);
  const afterComplete = complete.length > 0 ? complete[complete.length - 1]!.end : 0;
  const tail = text.slice(afterComplete);
  const match = PARTIAL_CONCEPT.exec(tail);
  if (!match) return undefined;
  return {
    typed: match[0],
    start: afterComplete + match.index,
  };
}

export function definitionText(text: string): string {
  const match = DEFINITION_PREFIX.exec(text);
  if (!match) return text.trim();
  return text.slice(match[0].length).trim();
}

export function extractConceptsFromDefinition(text: string): [string[], string[]] {
  const match = DEFINITION_PREFIX.exec(text);
  if (!match) {
    return [
      [],
      [`Syntax error: Invalid definition text: ${text}. Should start with \`- :<concept>:\` (where <concept> is any string that does not contain \`:\`).`],
    ];
  }

  const declared: string[] = [];
  const errors: string[] = [];
  const candidates = match[1]!.match(CANDIDATE_TOKENS) ?? [];
  for (const candidate of candidates) {
    if (VALID_LEADING_CONCEPT.test(candidate)) {
      declared.push(candidate);
    } else {
      errors.push(`Syntax error: Invalid concept: ${candidate}. Should contain only letters, numbers, hyphens and dots.`);
    }
  }
  return [declared, errors];
}

export function extractConceptsFromText(text: string): string[] {
  return findConcepts(text).map((entry) => entry.concept);
}

export function collectConcepts(plainSource: MarshalledPlainSource): [string[], string[]] {
  const definitions = getSectionItems(plainSource, DEFINITIONS) ?? [];
  const concepts: string[] = [];
  const errors: string[] = [];
  for (const item of definitions) {
    const [declared, itemErrors] = extractConceptsFromDefinition(item.markdown);
    concepts.push(...declared);
    errors.push(...itemErrors);
  }
  return [concepts, errors];
}

function checkUndefinedInItems(
  items: Array<{ markdown: string }>,
  sectionName: string,
  validConcepts: Set<string>,
  errors: string[],
  extractFrom: (markdown: string) => string,
): void {
  for (const item of items) {
    for (const used of extractConceptsFromText(extractFrom(item.markdown))) {
      if (!validConcepts.has(used)) {
        errors.push(`Syntax error: Concept ${used} is not defined in the definitions. ${sectionName}: ${item.markdown}`);
      }
    }
  }
}

export function validateConcepts(marshalled: MarshalledPlainSource): string[] {
  const [definedList, errors] = collectConcepts(marshalled);

  const seen = new Set<string>(DEFAULT_CONCEPTS);
  const misused = new Set<string>();
  for (const concept of definedList) {
    if (seen.has(concept)) {
      misused.add(concept);
    } else {
      seen.add(concept);
    }
  }
  if (misused.size > 0) {
    errors.push(`Syntax error: Concepts were defined multiple times: ${[...misused].join(", ")} .`);
  }

  const validConcepts = new Set<string>([...DEFAULT_CONCEPTS, ...definedList]);
  const identity = (md: string): string => md;

  checkUndefinedInItems(getSectionItems(marshalled, NON_FUNCTIONAL_REQUIREMENTS) ?? [], NON_FUNCTIONAL_REQUIREMENTS, validConcepts, errors, identity);
  checkUndefinedInItems(getSectionItems(marshalled, TEST_REQUIREMENTS) ?? [], TEST_REQUIREMENTS, validConcepts, errors, identity);
  checkUndefinedInItems(getFunctionalSpecs(marshalled), FUNCTIONAL_REQUIREMENTS, validConcepts, errors, identity);
  checkUndefinedInItems(getSectionItems(marshalled, DEFINITIONS) ?? [], DEFINITIONS, validConcepts, errors, definitionText);

  return errors;
}

export function findConceptDefinitionsInPlainSource(concept: string, definitions: Section | null): AnyNode[] {
  if (!definitions) return [];
  return definitions.children.filter((node) => {
    const [declared] = extractConceptsFromDefinition(renderToMarkdown(node));
    return declared.includes(concept);
  });
}

function compareCycles(a: string[], b: string[], posOf: Map<string, number>): number {
  const firstDiff = (posOf.get(a[0]!) ?? 0) - (posOf.get(b[0]!) ?? 0);
  if (firstDiff !== 0) return firstDiff;
  if (a.length !== b.length) return a.length - b.length;
  for (let i = 0; i < a.length; i += 1) {
    const diff = (posOf.get(a[i]!) ?? 0) - (posOf.get(b[i]!) ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

export function formatCyclesError(adjacency: Map<string, string[]>, conceptDefinitions: Map<string, MementoItem>): string {
  const posOf = new Map<string, number>();
  let idx = 0;
  for (const key of adjacency.keys()) {
    posOf.set(key, idx);
    idx += 1;
  }

  const collected: string[][] = [];
  for (const cycle of simpleCycles(adjacency, MAX_REPORTED_CYCLES + 1)) {
    collected.push(cycle);
  }

  const hasMore = collected.length > MAX_REPORTED_CYCLES;
  const shown = collected.slice(0, MAX_REPORTED_CYCLES).sort((a, b) => compareCycles(a, b, posOf));

  const header = hasMore
    ? `Plain syntax error: Found more than ${MAX_REPORTED_CYCLES} cycles in concept definitions. Cycles are not allowed.\nShowing the first ${MAX_REPORTED_CYCLES}.`
    : `Plain syntax error: Found ${shown.length} cycle(s) in concept definitions. Cycles are not allowed.`;

  const blocks = shown.map((cycle, index) => {
    const chain = [...cycle, cycle[0]!].join(" -> ");
    const seenDefs = new Set<MementoItem>();
    const defLines: string[] = [];
    for (const concept of cycle) {
      const def = conceptDefinitions.get(concept);
      if (def && !seenDefs.has(def)) {
        seenDefs.add(def);
        defLines.push(def.markdown);
      }
    }
    return `Cycle ${index + 1}: ${chain}\n${defLines.join("\n")}`;
  });

  return [header, ...blocks].join("\n\n");
}

function buildDefinitionGraphs(definitions: MementoItem[]): {
  definedOrder: string[];
  conceptDefinitions: Map<string, MementoItem>;
  declaredByDef: Map<MementoItem, string[]>;
  topoGraph: Map<string, string[]>;
  refGraph: Map<string, string[]>;
  inDegree: Map<string, number>;
} {
  const definedOrder: string[] = [];
  const conceptDefinitions = new Map<string, MementoItem>();
  const declaredByDef = new Map<MementoItem, string[]>();
  const topoGraph = new Map<string, string[]>();
  const refGraph = new Map<string, string[]>();
  const inDegree = new Map<string, number>();

  const register = (concept: string, def: MementoItem): void => {
    if (!conceptDefinitions.has(concept)) {
      definedOrder.push(concept);
      topoGraph.set(concept, []);
      refGraph.set(concept, []);
      inDegree.set(concept, 0);
    }
    conceptDefinitions.set(concept, def);
  };

  for (const def of definitions) {
    const [declared] = extractConceptsFromDefinition(def.markdown);
    declaredByDef.set(def, declared);
    for (const concept of declared) register(concept, def);
  }

  const addEdge = (concept: string, dep: string): void => {
    const topoEdges = topoGraph.get(dep)!;
    if (!topoEdges.includes(concept)) {
      topoEdges.push(concept);
      inDegree.set(concept, (inDegree.get(concept) ?? 0) + 1);
    }
    const refEdges = refGraph.get(concept)!;
    if (!refEdges.includes(dep)) refEdges.push(dep);
  };

  for (const def of definitions) {
    const declared = declaredByDef.get(def) ?? [];
    const declaredSet = new Set(declared);
    const deps = new Set(
      extractConceptsFromText(definitionText(def.markdown)).filter((ref) => !DEFAULT_CONCEPTS.has(ref) && !declaredSet.has(ref) && conceptDefinitions.has(ref)),
    );
    for (const concept of declared) {
      for (const dep of deps) addEdge(concept, dep);
    }
  }

  return { definedOrder, conceptDefinitions, declaredByDef, topoGraph, refGraph, inDegree };
}

export function sortDefinitions(definitions: MementoItem[]): void {
  const { definedOrder, conceptDefinitions, declaredByDef, topoGraph, refGraph, inDegree } = buildDefinitionGraphs(definitions);

  const queue: string[] = [];
  for (const concept of definedOrder) {
    if ((inDegree.get(concept) ?? 0) === 0) queue.push(concept);
  }

  const rank = new Map<string, number>();
  let order = 0;
  while (queue.length > 0) {
    const current = queue.shift()!;
    rank.set(current, order);
    order += 1;
    for (const next of topoGraph.get(current) ?? []) {
      const nextDegree = (inDegree.get(next) ?? 0) - 1;
      inDegree.set(next, nextDegree);
      if (nextDegree === 0) queue.push(next);
    }
  }

  if (order < definedOrder.length) {
    throw new PlainSyntaxError(formatCyclesError(refGraph, conceptDefinitions));
  }

  const rankOf = (def: MementoItem): number => {
    const declared = declaredByDef.get(def) ?? [];
    if (declared.length === 0) return 0;
    return rank.get(declared[declared.length - 1]!) ?? 0;
  };

  definitions.sort((a, b) => rankOf(a) - rankOf(b));
}
