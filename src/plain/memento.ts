/**
 * ModuleTree constants, context selection, hashing, and resource collection.
 * Implements `plain:select-context`, `plain:inspect-resources`, and `plain:read-sections`.
 */

import crypto from "node:crypto";
import { InvalidFridArgument, PlainSyntaxError } from "./errors.ts";
import type { LinkedResource } from "./markdown.ts";

// plain:select-context: section heading and field constants
/**
 * Port of plain_spec.py. The reference keeps its names for a functional spec's id - `frid`, `get_frids` - and so do
 * the ports here: a frid is the functional spec's func-id, the `# <func-id>` heading it is written under.
 */
export const DEFINITIONS = "definitions";
export const NON_FUNCTIONAL_REQUIREMENTS = "implementation reqs";
export const TEST_REQUIREMENTS = "test reqs";
export const FUNCTIONAL_REQUIREMENTS = "functional specs";
export const CONFORMANCE_TESTS = "conformance_tests";
export const ACCEPTANCE_TESTS = "acceptance_tests";
export const CONFORMANCE_TEST_HEADING = "conformance tests";
export const ACCEPTANCE_TEST_HEADING = "acceptance tests";
export const BASE_FUNCTIONAL_SPECS = "base functional specs";
export const TEST_PLAIN_FILES = "test plain files";

export const LIST_SECTION_HEADINGS = [DEFINITIONS, NON_FUNCTIONAL_REQUIREMENTS, TEST_REQUIREMENTS];
export const ALLOWED_SECTION_HEADINGS = [DEFINITIONS, NON_FUNCTIONAL_REQUIREMENTS, TEST_REQUIREMENTS, FUNCTIONAL_REQUIREMENTS];
export const ALLOWED_IMPORT_SECTION_HEADINGS = [DEFINITIONS, NON_FUNCTIONAL_REQUIREMENTS, TEST_REQUIREMENTS];
export const SEMANTIC_ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

// plain:read-sections: check whether a string is a valid semantic id
export function isSemanticId(text: string): boolean {
  return SEMANTIC_ID_PATTERN.test(text);
}

export interface CodeVariable {
  name: string;
  value: string;
}

export interface MementoItem {
  markdown: string;
  linked_resources?: LinkedResource[];
  code_variables?: CodeVariable[];
}

export interface ScenarioItem {
  id: string;
  text: string;
  linked_resources: LinkedResource[];
  code_variables?: CodeVariable[];
}

export interface FunctionalSpecItem {
  id: string;
  markdown: string;
  linked_resources: LinkedResource[];
  [CONFORMANCE_TESTS]: ScenarioItem[];
  [ACCEPTANCE_TESTS]: ScenarioItem[];
  code_variables?: CodeVariable[];
}

export interface InheritedFunctionalSpecItem extends FunctionalSpecItem {
  module: string;
}

export interface TestPlainFileBinding {
  module: string;
  func_id: string;
}

/** A scenario as it is regenerated with: its scenario-id and its text, code variables put in place. */
export interface ScenarioText {
  id: string;
  text: string;
}

/** The marshalled tree: heading -> list of items. Functional specs are named by their func-ids, in file order. */
export interface MarshalledPlainSource {
  [heading: string]: unknown;
}

export interface CollectedLinkedResource extends LinkedResource {
  sections: string[];
}

export interface MementoSections {
  [DEFINITIONS]: string[];
  [NON_FUNCTIONAL_REQUIREMENTS]: string[];
  [TEST_REQUIREMENTS]: string[];
  [FUNCTIONAL_REQUIREMENTS]: string[];
  [CONFORMANCE_TESTS]: ScenarioText[];
  [ACCEPTANCE_TESTS]: ScenarioText[];
}

// plain:select-context: get list section items from a ModuleTree
export function getSectionItems(tree: MarshalledPlainSource, heading: string): MementoItem[] | undefined {
  const val = tree[heading];
  return Array.isArray(val) ? (val as MementoItem[]) : undefined;
}

// plain:select-context: get local functional specs from a ModuleTree
export function getFunctionalSpecs(tree: MarshalledPlainSource): FunctionalSpecItem[] {
  const val = tree[FUNCTIONAL_REQUIREMENTS];
  return Array.isArray(val) ? (val as FunctionalSpecItem[]) : [];
}

// plain:select-context: check whether any local functional spec has acceptance tests
export function hasAcceptanceTests(tree: MarshalledPlainSource): boolean {
  return getFunctionalSpecs(tree).some((fn) => Array.isArray(fn[ACCEPTANCE_TESTS]) && fn[ACCEPTANCE_TESTS].length > 0);
}

// plain:select-context: substitute exact spaced placeholders `{{ name }}` and record variables
export function getItemMarkdown(
  sectionItem: { code_variables?: CodeVariable[] },
  codeVariables: Record<string, string>,
  replaceCodeVariables: boolean,
  key = "markdown",
): string {
  let text = String((sectionItem as Record<string, unknown>)[key] ?? "");
  const vars = sectionItem.code_variables ?? [];
  for (const v of vars) {
    if (v.name in codeVariables && codeVariables[v.name] !== v.value) {
      throw new PlainSyntaxError(`Plain syntax error: Conflicting values for code variable '${v.name}': '${codeVariables[v.name]}' vs '${v.value}'.`);
    }
    codeVariables[v.name] = v.value;
    if (replaceCodeVariables) {
      text = text.split(`{{ ${v.name} }}`).join(v.value);
    }
  }
  return text;
}

// plain:select-context: get markdown strings for a list section
export function sectionMarkdown(tree: MarshalledPlainSource, heading: string): string[] {
  const items = getSectionItems(tree, heading);
  if (!items) return [];
  return items.map((item) => item.markdown);
}

// plain:select-context: get inherited functional specs with optional variable expansion
export function getInheritedFunctionalSpecs(
  tree: MarshalledPlainSource,
  replaceCodeVariables = true,
): Array<{
  module: string;
  funcId: string;
  spec: string;
  conformanceTests: ScenarioText[];
  acceptanceTests: ScenarioText[];
}> {
  const baseSpecs = tree[BASE_FUNCTIONAL_SPECS];
  if (!Array.isArray(baseSpecs)) return [];
  return (baseSpecs as InheritedFunctionalSpecItem[]).map((item) => {
    const vars: Record<string, string> = {};
    const spec = getItemMarkdown(item, vars, replaceCodeVariables);
    const conformanceTests = (item[CONFORMANCE_TESTS] ?? []).map((s) => ({
      id: s.id,
      text: getItemMarkdown(s, vars, replaceCodeVariables, "text"),
    }));
    const acceptanceTests = (item[ACCEPTANCE_TESTS] ?? []).map((s) => ({
      id: s.id,
      text: getItemMarkdown(s, vars, replaceCodeVariables, "text"),
    }));
    return {
      module: item.module,
      funcId: item.id,
      spec,
      conformanceTests,
      acceptanceTests,
    };
  });
}

// plain:inspect-resources: record a section's linked resources into the collected list
export function collectItemResources(
  sectionItem: { linked_resources?: LinkedResource[] },
  sectionHeading: string,
  linkedResourcesList: CollectedLinkedResource[],
): void {
  const resources = sectionItem.linked_resources;
  if (!Array.isArray(resources)) return;
  for (const res of resources) {
    const existingByLabel = linkedResourcesList.find((r) => r.text === res.text);
    const existingByTarget = linkedResourcesList.find((r) => r.target === res.target);
    if (existingByLabel && existingByLabel.target !== res.target) {
      throw new PlainSyntaxError(`Plain syntax error: Conflicting target for resource label '${res.text}': '${existingByLabel.target}' vs '${res.target}'.`);
    }
    if (existingByTarget && existingByTarget.text !== res.text) {
      throw new PlainSyntaxError(`Plain syntax error: Conflicting label for resource target '${res.target}': '${existingByTarget.text}' vs '${res.text}'.`);
    }
    if (existingByLabel) {
      if (existingByLabel.sections.includes(sectionHeading)) {
        throw new PlainSyntaxError(`Plain syntax error: Duplicate linked resource '${res.text}' (${res.target}) in section '${sectionHeading}'.`);
      }
      existingByLabel.sections.push(sectionHeading);
    } else {
      linkedResourcesList.push({
        text: res.text,
        target: res.target,
        sections: [sectionHeading],
      });
    }
  }
}

function collectScenarioLinks(fn: FunctionalSpecItem, out: CollectedLinkedResource[]): void {
  for (const s of fn[CONFORMANCE_TESTS] ?? []) {
    collectItemResources(s, CONFORMANCE_TEST_HEADING, out);
  }
  for (const s of fn[ACCEPTANCE_TESTS] ?? []) {
    collectItemResources(s, ACCEPTANCE_TEST_HEADING, out);
  }
}

// plain:inspect-resources: collect linked resources from selected sections through an optional frid
export function collectLinkedResources(
  tree: MarshalledPlainSource,
  linkedResourcesList: CollectedLinkedResource[],
  sectionItems: string[] | null,
  includeTestScenarios: boolean,
  frid: string | null = null,
): boolean {
  const funcs = getFunctionalSpecs(tree);
  if (frid !== null && !funcs.some((f) => f.id === frid)) {
    throw new InvalidFridArgument(`Unknown functional spec id '${frid}'.`);
  }

  const selected = sectionItems && sectionItems.length > 0 ? new Set(sectionItems) : new Set(ALLOWED_SECTION_HEADINGS);

  for (const heading of LIST_SECTION_HEADINGS) {
    if (!selected.has(heading)) continue;
    for (const item of getSectionItems(tree, heading) ?? []) {
      collectItemResources(item, heading, linkedResourcesList);
    }
  }

  let reached = frid === null;
  if (selected.has(FUNCTIONAL_REQUIREMENTS)) {
    for (const fn of funcs) {
      collectItemResources(fn, FUNCTIONAL_REQUIREMENTS, linkedResourcesList);
      if (includeTestScenarios && (frid === null || fn.id === frid)) {
        collectScenarioLinks(fn, linkedResourcesList);
      }
      if (frid !== null && fn.id === frid) {
        reached = true;
        break;
      }
    }
  }

  linkedResourcesList.sort((a, b) => a.text.localeCompare(b.text));
  return reached;
}

// plain:select-context: yield local functional spec ids in file order
export function* getFrids(tree: MarshalledPlainSource): Generator<string> {
  for (const fn of getFunctionalSpecs(tree)) {
    yield fn.id;
  }
}

// plain:select-context: return first local functional spec id or null
export function getFirstFrid(tree: MarshalledPlainSource): string | null {
  const funcs = getFunctionalSpecs(tree);
  return funcs.length > 0 ? funcs[0]!.id : null;
}

// plain:select-context: return next local functional spec id or null at end
export function getNextFrid(tree: MarshalledPlainSource, frid: string): string | null {
  const funcs = getFunctionalSpecs(tree);
  const idx = funcs.findIndex((f) => f.id === frid);
  if (idx === -1) throw new InvalidFridArgument(`Unknown functional spec id '${frid}'.`);
  return idx + 1 < funcs.length ? funcs[idx + 1]!.id : null;
}

// plain:select-context: return previous local functional spec id or null at start
export function getPreviousFrid(tree: MarshalledPlainSource, frid: string): string | null {
  const funcs = getFunctionalSpecs(tree);
  const idx = funcs.findIndex((f) => f.id === frid);
  if (idx === -1) throw new InvalidFridArgument(`Unknown functional spec id '${frid}'.`);
  return idx > 0 ? funcs[idx - 1]!.id : null;
}

// plain:select-context: return all local functional spec ids strictly before targetFrid
export function getFridsBefore(tree: MarshalledPlainSource, targetFrid: string): string[] {
  const funcs = getFunctionalSpecs(tree);
  const idx = funcs.findIndex((f) => f.id === targetFrid);
  if (idx === -1) throw new InvalidFridArgument(`Unknown functional spec id '${targetFrid}'.`);
  return funcs.slice(0, idx).map((f) => f.id);
}

// plain:select-context: build context sections and variable map for a functional spec
export function mementoForFunction(tree: MarshalledPlainSource, frid: string, replaceCodeVariables = true): [MementoSections, Record<string, string> | null] {
  const funcs = getFunctionalSpecs(tree);
  const targetIdx = funcs.findIndex((f) => f.id === frid);
  if (targetIdx === -1) {
    throw new InvalidFridArgument(`Unknown functional spec id '${frid}'.`);
  }

  const vars: Record<string, string> = {};
  const mapList = (heading: string): string[] => (getSectionItems(tree, heading) ?? []).map((item) => getItemMarkdown(item, vars, replaceCodeVariables));

  const definitions = mapList(DEFINITIONS);
  const implReqs = mapList(NON_FUNCTIONAL_REQUIREMENTS);
  const testReqs = mapList(TEST_REQUIREMENTS);

  const funcTexts: string[] = [];
  for (let i = 0; i <= targetIdx; i++) {
    funcTexts.push(getItemMarkdown(funcs[i]!, vars, replaceCodeVariables));
  }

  const target = funcs[targetIdx]!;
  const conformanceTests: ScenarioText[] = (target[CONFORMANCE_TESTS] ?? []).map((s) => ({
    id: s.id,
    text: getItemMarkdown(s, vars, replaceCodeVariables, "text"),
  }));
  const acceptanceTests: ScenarioText[] = (target[ACCEPTANCE_TESTS] ?? []).map((s) => ({
    id: s.id,
    text: getItemMarkdown(s, vars, replaceCodeVariables, "text"),
  }));

  const sections: MementoSections = {
    [DEFINITIONS]: definitions,
    [NON_FUNCTIONAL_REQUIREMENTS]: implReqs,
    [TEST_REQUIREMENTS]: testReqs,
    [FUNCTIONAL_REQUIREMENTS]: funcTexts,
    [CONFORMANCE_TESTS]: conformanceTests,
    [ACCEPTANCE_TESTS]: acceptanceTests,
  };

  return [sections, Object.keys(vars).length > 0 ? vars : null];
}

// plain:select-context: iterate contexts for all local functional specs in file order
/** Iterate every functional spec with the context that should be rendered for it. turri's, for a host. */
export function* iterateFunctionalSpecs(
  tree: MarshalledPlainSource,
  replaceCodeVariables = true,
): Generator<{
  funcId: string;
  mementoSections: MementoSections;
  codeVariables: Record<string, string> | null;
}> {
  for (const fn of getFunctionalSpecs(tree)) {
    const [mementoSections, codeVariables] = mementoForFunction(tree, fn.id, replaceCodeVariables);
    yield { funcId: fn.id, mementoSections, codeVariables };
  }
}

// plain:select-context: compute lowercase SHA-256 hex digest of UTF-8 text
export function hashText(text: string): string {
  return crypto.createHash("sha256").update(text, "utf-8").digest("hex");
}

// plain:select-context: compute lowercase SHA-256 hex digest of JSON with 4-space indentation
export function getHashValue(mementoSections: unknown): string {
  return hashText(JSON.stringify(mementoSections, null, 4));
}

// plain:select-context: return inclusive range of local functional spec ids
export function getFridsRange(tree: MarshalledPlainSource, start: string, end?: string): string[] {
  const funcs = getFunctionalSpecs(tree);
  const startIdx = funcs.findIndex((f) => f.id === start);
  if (startIdx === -1) {
    throw new InvalidFridArgument(`Unknown start functional spec id '${start}'.`);
  }
  const endIdx = end !== undefined ? funcs.findIndex((f) => f.id === end) : funcs.length - 1;
  if (endIdx === -1) {
    throw new InvalidFridArgument(`Unknown end functional spec id '${end}'.`);
  }
  if (endIdx < startIdx) {
    throw new InvalidFridArgument(`Reversed functional spec range: '${start}' is after '${end}'.`);
  }
  return funcs.slice(startIdx, endIdx + 1).map((f) => f.id);
}

// plain:select-context: check whether a functional spec item has any conformance or acceptance scenarios
export function hasScenarios(item: unknown): boolean {
  if (!item || typeof item !== "object") return false;
  const obj = item as Record<string, unknown>;
  const conf = Array.isArray(obj[CONFORMANCE_TESTS]) ? obj[CONFORMANCE_TESTS].length : 0;
  const acc = Array.isArray(obj[ACCEPTANCE_TESTS]) ? obj[ACCEPTANCE_TESTS].length : 0;
  return conf > 0 || acc > 0;
}

// plain:select-context: return local functional spec ids that have scenarios, in file order
export function testedFuncIds(tree: MarshalledPlainSource | null | undefined): string[] {
  if (!tree) return [];
  return getFunctionalSpecs(tree)
    .filter((fn) => hasScenarios(fn))
    .map((fn) => fn.id);
}
