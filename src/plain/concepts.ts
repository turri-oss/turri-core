/**
 * Concept recognition, validation, and dependency ordering.
 * Implements `plain:recognise-concepts` and `plain:order-definitions`.
 */

import { simpleCycles } from "./cycles.ts";
import { PlainSyntaxError } from "./errors.ts";
import { getRawText, type AnyNode, type Section } from "./markdown.ts";
import type { MarshalledPlainSource, MementoItem } from "./memento.ts";

// plain:recognise-concepts: built-in concept definitions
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

const CONCEPT_CHAR_RE = /[A-Za-z0-9+._-]/;

// plain:recognise-concepts: find complete colon-delimited concepts with half-open offsets
/** Every concept written in a piece of text - `:User:` - with where it is, as the parser reads concepts in a memento. */
export function findConcepts(text: string): Array<{ concept: string; start: number; end: number }> {
  const results: Array<{ concept: string; start: number; end: number }> = [];
  let i = 0;
  while (i < text.length) {
    if (text[i] === ":") {
      let j = i + 1;
      while (j < text.length && CONCEPT_CHAR_RE.test(text[j]!)) {
        j++;
      }
      if (j > i + 1 && j < text.length && text[j] === ":") {
        const end = j + 1;
        results.push({ concept: text.slice(i, end), start: i, end });
        i = end;
        continue;
      }
    }
    i++;
  }
  return results;
}

// plain:recognise-concepts: identify a trailing unfinished concept
/** The concept being typed at the end of a piece of text - `:Us` - with where it starts, or undefined when there is none. */
export function conceptBeingTyped(text: string): { typed: string; start: number } | undefined {
  const complete = findConcepts(text);
  const lastEnd = complete.length > 0 ? complete[complete.length - 1]!.end : 0;
  const tail = text.slice(lastEnd);
  const match = /:([A-Za-z0-9+._-]*)$/.exec(tail);
  if (!match) return undefined;
  return {
    typed: match[0],
    start: lastEnd + match.index,
  };
}

// plain:recognise-concepts: strip leading list bullet and declared concept names from definition text
export function definitionText(text: string): string {
  const stripped = text.replace(/^\s*[-*+]\s+/, "").trim();
  return stripped.replace(/^((?::[A-Za-z0-9+._-]+:\s*,\s*)*:[A-Za-z0-9+._-]+:)/, "").trim();
}

// plain:recognise-concepts: extract [definedConcepts, referencedConcepts] from a definition
export function extractConceptsFromDefinition(text: string): [string[], string[]] {
  const body = text.replace(/^\s*[-*+]\s+/, "").trim();
  const defined: string[] = [];
  const referenced: string[] = [];

  // Leading comma-separated concepts: e.g. `:A:, :B: is ...`
  let rest = body;
  const headMatch = /^((?::[A-Za-z0-9+._-]+:\s*,\s*)*:[A-Za-z0-9+._-]+:)/.exec(body);
  if (headMatch) {
    const head = headMatch[1]!;
    for (const m of findConcepts(head)) {
      if (!defined.includes(m.concept)) defined.push(m.concept);
    }
    rest = body.slice(head.length);
  }

  for (const m of findConcepts(rest)) {
    if (!referenced.includes(m.concept)) {
      referenced.push(m.concept);
    }
  }

  return [defined, referenced];
}

// plain:recognise-concepts: extract all distinct concepts referenced in text
export function extractConceptsFromText(text: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const m of findConcepts(text)) {
    if (!seen.has(m.concept)) {
      seen.add(m.concept);
      out.push(m.concept);
    }
  }
  return out;
}

function addUnique(list: string[], set: Set<string>, items: string[]): void {
  for (const c of items) {
    if (!set.has(c)) {
      set.add(c);
      list.push(c);
    }
  }
}

// plain:recognise-concepts: collect [definedConcepts, referencedConcepts] across a marshalled plain source
export function collectConcepts(plainSource: MarshalledPlainSource): [string[], string[]] {
  const defined: string[] = [];
  const definedSet = new Set<string>();
  const referenced: string[] = [];
  const referencedSet = new Set<string>();

  const defs = plainSource["definitions"] as MementoItem[] | undefined;
  if (Array.isArray(defs)) {
    for (const item of defs) {
      const [d, r] = extractConceptsFromDefinition(item.markdown);
      addUnique(defined, definedSet, d);
      addUnique(referenced, referencedSet, r);
    }
  }

  for (const key of ["implementation reqs", "test reqs"] as const) {
    const items = plainSource[key] as MementoItem[] | undefined;
    if (Array.isArray(items)) {
      for (const item of items) addUnique(referenced, referencedSet, extractConceptsFromText(item.markdown));
    }
  }

  const funcs = plainSource["functional specs"] as Array<{ markdown: string }> | undefined;
  if (Array.isArray(funcs)) {
    for (const fn of funcs) addUnique(referenced, referencedSet, extractConceptsFromText(fn.markdown));
  }

  return [defined, referenced];
}

function checkRefsInText(text: string, definedSet: Set<string>, errors: string[]): void {
  for (const c of extractConceptsFromText(text)) {
    if (!definedSet.has(c)) {
      errors.push(`Undefined concept ${c} referenced in \`${text}\``);
    }
  }
}

function validateDefDeclarations(defs: MementoItem[], definedSet: Set<string>, localDefined: Set<string>, errors: string[]): void {
  for (const item of defs) {
    const [defined] = extractConceptsFromDefinition(item.markdown);
    if (defined.length === 0) {
      errors.push(`Definition does not introduce a valid concept: \`${item.markdown}\``);
      continue;
    }
    for (const c of defined) {
      if (DEFAULT_CONCEPTS.has(c)) {
        errors.push(`Cannot redefine built-in concept ${c} in \`${item.markdown}\``);
      } else if (localDefined.has(c)) {
        errors.push(`Duplicate concept definition for ${c} in \`${item.markdown}\``);
      } else {
        localDefined.add(c);
        definedSet.add(c);
      }
    }
  }
}

function validateDefRefs(defs: MementoItem[], definedSet: Set<string>, errors: string[]): void {
  for (const item of defs) {
    const [, refs] = extractConceptsFromDefinition(item.markdown);
    for (const c of refs) {
      if (!definedSet.has(c)) errors.push(`Undefined concept ${c} referenced in \`${item.markdown}\``);
    }
  }
}

// plain:recognise-concepts: validate concept declarations and references
export function validateConcepts(marshalled: MarshalledPlainSource): string[] {
  const errors: string[] = [];
  const definedSet = new Set<string>(DEFAULT_CONCEPTS);
  const localDefined = new Set<string>();

  const defs = marshalled["definitions"] as MementoItem[] | undefined;
  if (Array.isArray(defs)) {
    validateDefDeclarations(defs, definedSet, localDefined, errors);
    validateDefRefs(defs, definedSet, errors);
  }

  for (const key of ["implementation reqs", "test reqs"] as const) {
    const items = (marshalled[key] as MementoItem[] | undefined) ?? [];
    for (const item of items) checkRefsInText(item.markdown, definedSet, errors);
  }

  const funcs = (marshalled["functional specs"] as Array<{ markdown: string }> | undefined) ?? [];
  for (const fn of funcs) checkRefsInText(fn.markdown, definedSet, errors);

  return errors;
}

// plain:recognise-concepts: find list item AST nodes in definitions that define a given concept
export function findConceptDefinitionsInPlainSource(concept: string, definitions: Section | null): AnyNode[] {
  if (!definitions) return [];
  const matches: AnyNode[] = [];
  for (const item of definitions.children) {
    const text = getRawText(item);
    const [defined] = extractConceptsFromDefinition(text);
    if (defined.includes(concept)) {
      matches.push(item);
    }
  }
  return matches;
}

// plain:order-definitions: maximum number of cycles reported in cycle errors
export const MAX_REPORTED_CYCLES = 10;

// plain:order-definitions: format a cycle error message from a dependency adjacency map
export function formatCyclesError(adjacency: Map<string, string[]>, conceptDefinitions: Map<string, MementoItem>): string {
  const defOrder = new Map<string, number>();
  let idx = 0;
  for (const name of conceptDefinitions.keys()) {
    defOrder.set(name, idx++);
  }
  const rawCycles = Array.from(simpleCycles(adjacency, MAX_REPORTED_CYCLES + 1));
  const normalized = rawCycles.map((cycle) => {
    const refDir = cycle;
    let minPos = 0;
    let minOrder = defOrder.get(refDir[0]!) ?? Infinity;
    for (let i = 1; i < refDir.length; i++) {
      const ord = defOrder.get(refDir[i]!) ?? Infinity;
      if (ord < minOrder) {
        minOrder = ord;
        minPos = i;
      }
    }
    return [...refDir.slice(minPos), ...refDir.slice(0, minPos)];
  });
  normalized.sort((a, b) => {
    const firstDiff = (defOrder.get(a[0]!) ?? Infinity) - (defOrder.get(b[0]!) ?? Infinity);
    if (firstDiff !== 0) return firstDiff;
    if (a.length !== b.length) return a.length - b.length;
    for (let i = 1; i < a.length; i++) {
      const d = (defOrder.get(a[i]!) ?? Infinity) - (defOrder.get(b[i]!) ?? Infinity);
      if (d !== 0) return d;
    }
    return 0;
  });
  const hasMore = normalized.length > MAX_REPORTED_CYCLES;
  const shown = normalized.slice(0, MAX_REPORTED_CYCLES);
  const header = hasMore
    ? `Plain syntax error: Found more than ${MAX_REPORTED_CYCLES} cycles in concept definitions. Cycles are not allowed.`
    : `Plain syntax error: Found ${shown.length} cycle(s) in concept definitions. Cycles are not allowed.`;
  const blocks = shown.map((cycle, i) => {
    const names = [...cycle, cycle[0]!];
    const seenMd = new Set<string>();
    const defs: string[] = [];
    for (const c of cycle) {
      const md = conceptDefinitions.get(c)?.markdown ?? c;
      if (!seenMd.has(md)) {
        seenMd.add(md);
        defs.push(md);
      }
    }
    return `Cycle ${i + 1}: ${names.join(" -> ")}\n${defs.join("\n")}`;
  });
  return `${header}\n\n${blocks.join("\n\n")}`;
}

// plain:order-definitions: topologically sort definitions so dependencies precede dependants
function kahnRank(conceptToItem: Map<string, MementoItem>, inDegree: Map<string, number>, dependents: Map<string, Set<string>>): Map<string, number> {
  const queue: string[] = [];
  for (const c of conceptToItem.keys()) {
    if ((inDegree.get(c) ?? 0) === 0) queue.push(c);
  }
  const rank = new Map<string, number>();
  let nextRank = 1;
  while (queue.length > 0) {
    const c = queue.shift()!;
    rank.set(c, nextRank++);
    for (const dep of dependents.get(c) ?? []) {
      const deg = (inDegree.get(dep) ?? 0) - 1;
      inDegree.set(dep, deg);
      if (deg === 0) queue.push(dep);
    }
  }
  return rank;
}

function buildDependencyGraph(
  definitions: MementoItem[],
  conceptToItem: Map<string, MementoItem>,
  itemDefined: Map<MementoItem, string[]>,
  itemRefs: Map<MementoItem, string[]>,
): { adjacency: Map<string, string[]>; inDegree: Map<string, number>; dependents: Map<string, Set<string>> } {
  const adjacency = new Map<string, string[]>();
  const inDegree = new Map<string, number>();
  const dependents = new Map<string, Set<string>>();
  for (const c of conceptToItem.keys()) {
    adjacency.set(c, []);
    inDegree.set(c, 0);
    dependents.set(c, new Set());
  }
  for (const item of definitions) {
    const defined = itemDefined.get(item)!;
    const definedSet = new Set(defined);
    const distinctRefs = Array.from(new Set(itemRefs.get(item))).filter((r) => !DEFAULT_CONCEPTS.has(r) && !definedSet.has(r) && conceptToItem.has(r));
    for (const c of defined) {
      for (const r of distinctRefs) {
        adjacency.get(c)!.push(r);
        if (!dependents.get(r)!.has(c)) {
          dependents.get(r)!.add(c);
          inDegree.set(c, (inDegree.get(c) ?? 0) + 1);
        }
      }
    }
  }
  return { adjacency, inDegree, dependents };
}

export function sortDefinitions(definitions: MementoItem[]): void {
  if (definitions.length <= 1) return;

  const conceptToItem = new Map<string, MementoItem>();
  const itemDefined = new Map<MementoItem, string[]>();
  const itemRefs = new Map<MementoItem, string[]>();

  for (const item of definitions) {
    const [defined, refs] = extractConceptsFromDefinition(item.markdown);
    itemDefined.set(item, defined);
    itemRefs.set(item, refs);
    for (const c of defined) {
      if (!conceptToItem.has(c)) conceptToItem.set(c, item);
    }
  }

  const { adjacency, inDegree, dependents } = buildDependencyGraph(definitions, conceptToItem, itemDefined, itemRefs);
  const rank = kahnRank(conceptToItem, inDegree, dependents);
  if (rank.size < conceptToItem.size) {
    throw new PlainSyntaxError(formatCyclesError(adjacency, conceptToItem));
  }

  const originalIndex = new Map<MementoItem, number>();
  definitions.forEach((item, idx) => originalIndex.set(item, idx));

  definitions.sort((a, b) => {
    const aDefs = itemDefined.get(a)!;
    const bDefs = itemDefined.get(b)!;
    const aRank = aDefs.length > 0 ? (rank.get(aDefs[aDefs.length - 1]!) ?? 0) : 0;
    const bRank = bDefs.length > 0 ? (rank.get(bDefs[bDefs.length - 1]!) ?? 0) : 0;
    return aRank !== bRank ? aRank - bRank : originalIndex.get(a)! - originalIndex.get(b)!;
  });
}
