import { createHash } from "node:crypto";
import { InvalidFridArgument } from "./errors.ts";
import type { LinkedResource } from "./markdown.ts";

// :Plain: func-id: select-context
/**
 * Port of plain_spec.py. The reference keeps its names for a functional spec's id - `frid`, `get_frids` - and so do
 * the ports here: a frid is the functional spec's func-id, the `# <func-id>` heading it is written under.
 */
export const DEFINITIONS = "definitions";
// :Plain: func-id: select-context
export const NON_FUNCTIONAL_REQUIREMENTS = "implementation reqs";
// :Plain: func-id: select-context
export const TEST_REQUIREMENTS = "test reqs";
// :Plain: func-id: select-context
export const FUNCTIONAL_REQUIREMENTS = "functional specs";
// :Plain: func-id: select-context
export const CONFORMANCE_TESTS = "conformance_tests";
// :Plain: func-id: select-context
export const ACCEPTANCE_TESTS = "acceptance_tests";
// :Plain: func-id: select-context
export const CONFORMANCE_TEST_HEADING = "conformance tests";
// :Plain: func-id: select-context
export const ACCEPTANCE_TEST_HEADING = "acceptance tests";
// :Plain: func-id: select-context
export const BASE_FUNCTIONAL_SPECS = "base functional specs";
// :Plain: func-id: select-context
export const TEST_PLAIN_FILES = "test plain files";

// :Plain: func-id: select-context
export const LIST_SECTION_HEADINGS: string[] = [DEFINITIONS, NON_FUNCTIONAL_REQUIREMENTS, TEST_REQUIREMENTS];
// :Plain: func-id: select-context
export const ALLOWED_SECTION_HEADINGS: string[] = [DEFINITIONS, NON_FUNCTIONAL_REQUIREMENTS, TEST_REQUIREMENTS, FUNCTIONAL_REQUIREMENTS];
// :Plain: func-id: select-context
export const ALLOWED_IMPORT_SECTION_HEADINGS: string[] = [DEFINITIONS, NON_FUNCTIONAL_REQUIREMENTS, TEST_REQUIREMENTS];
// :Plain: func-id: select-context
export const SEMANTIC_ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

// :Plain: func-id: read-sections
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

// :Plain: defaults: replaceCodeVariables=true; func-id: select-context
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
  const inherited = tree[BASE_FUNCTIONAL_SPECS];
  if (!Array.isArray(inherited)) return [];
  return (inherited as InheritedFunctionalSpecItem[]).map((item) => {
    const codeVariables: Record<string, string> = {};
    const spec = getItemMarkdown(item, codeVariables, replaceCodeVariables);
    const conformanceTests = (item[CONFORMANCE_TESTS] ?? []).map((scenario) => ({
      id: scenario.id,
      text: getItemMarkdown(scenario, codeVariables, replaceCodeVariables, "text"),
    }));
    const acceptanceTests = (item[ACCEPTANCE_TESTS] ?? []).map((scenario) => ({
      id: scenario.id,
      text: getItemMarkdown(scenario, codeVariables, replaceCodeVariables, "text"),
    }));
    return { module: item.module, funcId: item.id, spec, conformanceTests, acceptanceTests };
  });
}

// :Plain: func-id: select-context
export function getSectionItems(tree: MarshalledPlainSource, heading: string): MementoItem[] | undefined {
  const items = tree[heading];
  return Array.isArray(items) ? (items as MementoItem[]) : undefined;
}

// :Plain: func-id: select-context
export function getFunctionalSpecs(tree: MarshalledPlainSource): FunctionalSpecItem[] {
  const specs = tree[FUNCTIONAL_REQUIREMENTS];
  return Array.isArray(specs) ? (specs as FunctionalSpecItem[]) : [];
}

// :Plain: func-id: select-context
export function hasAcceptanceTests(tree: MarshalledPlainSource): boolean {
  return getFunctionalSpecs(tree).some((spec) => (spec[ACCEPTANCE_TESTS] ?? []).length > 0);
}

// :Plain: func-id: inspect-resources
export function collectItemResources(
  sectionItem: { linked_resources?: LinkedResource[] },
  sectionHeading: string,
  linkedResourcesList: CollectedLinkedResource[],
): void {
  for (const resource of sectionItem.linked_resources ?? []) {
    const matchingText = linkedResourcesList.filter((entry) => entry.text === resource.text);
    if (matchingText.length > 1) {
      throw new Error(`Duplicate linked resource found: ${resource.text} (${resource.target})`);
    }
    if (matchingText.length === 1) {
      const resourceMap = matchingText[0]!;
      if (resourceMap.target !== resource.target) {
        throw new Error(`The linked resource ${resource.text} is linked to multiple files: ${resourceMap.target}`);
      }
      resourceMap.sections.push(sectionHeading);
      continue;
    }
    if (linkedResourcesList.some((entry) => entry.target === resource.target)) {
      throw new Error(`The file ${resource.target} is linked to multiple linked resources with the same text: ${resource.text}`);
    }
    linkedResourcesList.push({ text: resource.text, target: resource.target, sections: [sectionHeading] });
  }
}

function collectFunctionalResources(
  tree: MarshalledPlainSource,
  linkedResourcesList: CollectedLinkedResource[],
  includeTestScenarios: boolean,
  frid: string | null,
): boolean {
  for (const spec of getFunctionalSpecs(tree)) {
    collectItemResources(spec, FUNCTIONAL_REQUIREMENTS, linkedResourcesList);
    if (includeTestScenarios && (frid === null || spec.id === frid)) {
      for (const scenario of spec[CONFORMANCE_TESTS] ?? []) collectItemResources(scenario, CONFORMANCE_TESTS, linkedResourcesList);
      for (const scenario of spec[ACCEPTANCE_TESTS] ?? []) collectItemResources(scenario, ACCEPTANCE_TESTS, linkedResourcesList);
    }
    if (frid !== null && spec.id === frid) return true;
  }
  return false;
}

// :Plain: defaults: frid=null; func-id: inspect-resources
export function collectLinkedResources(
  tree: MarshalledPlainSource,
  linkedResourcesList: CollectedLinkedResource[],
  sectionItems: string[] | null,
  includeTestScenarios: boolean,
  frid: string | null = null,
): boolean {
  if (typeof tree !== "object" || tree === null || Array.isArray(tree)) {
    throw new Error("plain_source_tree must be a dictionary.");
  }
  if (frid !== null && !getFunctionalSpecs(tree).some((spec) => spec.id === frid)) {
    throw new InvalidFridArgument(`frid ${frid} does not exist.`);
  }
  const headings = sectionItems && sectionItems.length > 0 ? sectionItems : ALLOWED_SECTION_HEADINGS;
  let reached = false;
  for (const heading of headings) {
    if (heading === FUNCTIONAL_REQUIREMENTS) {
      reached = collectFunctionalResources(tree, linkedResourcesList, includeTestScenarios, frid) || reached;
    } else {
      for (const item of getSectionItems(tree, heading) ?? []) {
        collectItemResources(item, heading, linkedResourcesList);
      }
    }
  }
  linkedResourcesList.sort((a, b) => (a.text < b.text ? -1 : a.text > b.text ? 1 : 0));
  return reached;
}

// :Plain: func-id: select-context
export function* getFrids(tree: MarshalledPlainSource): Generator<string> {
  for (const spec of getFunctionalSpecs(tree)) yield spec.id;
}

// :Plain: func-id: select-context
export function getFirstFrid(tree: MarshalledPlainSource): string | null {
  const specs = getFunctionalSpecs(tree);
  return specs.length > 0 ? specs[0]!.id : null;
}

// :Plain: func-id: select-context
export function getNextFrid(tree: MarshalledPlainSource, frid: string): string | null {
  const frids = [...getFrids(tree)];
  const idx = frids.indexOf(frid);
  if (idx === -1) throw new InvalidFridArgument(`frid ${frid} does not exist.`);
  return idx + 1 < frids.length ? frids[idx + 1]! : null;
}

// :Plain: func-id: select-context
export function getPreviousFrid(tree: MarshalledPlainSource, frid: string): string | null {
  const frids = [...getFrids(tree)];
  const idx = frids.indexOf(frid);
  if (idx === -1) throw new InvalidFridArgument(`frid ${frid} does not exist.`);
  return idx > 0 ? frids[idx - 1]! : null;
}

// :Plain: func-id: select-context
export function getFridsBefore(tree: MarshalledPlainSource, targetFrid: string): string[] {
  const frids = [...getFrids(tree)];
  const idx = frids.indexOf(targetFrid);
  if (idx === -1) throw new InvalidFridArgument(`frid ${targetFrid} does not exist.`);
  return frids.slice(0, idx);
}

// :Plain: defaults: key="markdown"; func-id: select-context
export function getItemMarkdown(
  sectionItem: { code_variables?: CodeVariable[] },
  codeVariables: Record<string, string>,
  replaceCodeVariables: boolean,
  key = "markdown",
): string {
  let text = String((sectionItem as Record<string, unknown>)[key] ?? "");
  for (const codeVariable of sectionItem.code_variables ?? []) {
    if (codeVariable.name in codeVariables && codeVariables[codeVariable.name] !== codeVariable.value) {
      throw new Error(`Code variable ${codeVariable.name} has multiple values: ${codeVariables[codeVariable.name]} and ${codeVariable.value}`);
    }
    codeVariables[codeVariable.name] = codeVariable.value;
    if (replaceCodeVariables) {
      text = text.replaceAll(`{{ ${codeVariable.name} }}`, codeVariable.value);
    }
  }
  return text;
}

// :Plain: func-id: select-context
export function sectionMarkdown(tree: MarshalledPlainSource, heading: string): string[] {
  return (getSectionItems(tree, heading) ?? []).map((item) => item.markdown);
}

// :Plain: defaults: replaceCodeVariables=true; func-id: select-context
export function mementoForFunction(tree: MarshalledPlainSource, frid: string, replaceCodeVariables = true): [MementoSections, Record<string, string> | null] {
  const specs = getFunctionalSpecs(tree);
  const targetIdx = specs.findIndex((spec) => spec.id === frid);
  if (targetIdx === -1) throw new InvalidFridArgument(`Functionality ${frid} does not exist.`);

  const codeVariables: Record<string, string> = {};
  const mapList = (heading: string) => (getSectionItems(tree, heading) ?? []).map((item) => getItemMarkdown(item, codeVariables, replaceCodeVariables));
  const target = specs[targetIdx]!;

  const sections: MementoSections = {
    [DEFINITIONS]: mapList(DEFINITIONS),
    [NON_FUNCTIONAL_REQUIREMENTS]: mapList(NON_FUNCTIONAL_REQUIREMENTS),
    [TEST_REQUIREMENTS]: mapList(TEST_REQUIREMENTS),
    [FUNCTIONAL_REQUIREMENTS]: specs.slice(0, targetIdx + 1).map((spec) => getItemMarkdown(spec, codeVariables, replaceCodeVariables)),
    [CONFORMANCE_TESTS]: (target[CONFORMANCE_TESTS] ?? []).map((s) => ({
      id: s.id,
      text: getItemMarkdown(s, codeVariables, replaceCodeVariables, "text"),
    })),
    [ACCEPTANCE_TESTS]: (target[ACCEPTANCE_TESTS] ?? []).map((s) => ({
      id: s.id,
      text: getItemMarkdown(s, codeVariables, replaceCodeVariables, "text"),
    })),
  };

  return [sections, Object.keys(codeVariables).length > 0 ? codeVariables : null];
}

// :Plain: defaults: replaceCodeVariables=true; func-id: select-context
/** Iterate every functional spec with the context that should be rendered for it. turri's, for a host. */
export function* iterateFunctionalSpecs(
  tree: MarshalledPlainSource,
  replaceCodeVariables = true,
): Generator<{
  funcId: string;
  mementoSections: MementoSections;
  codeVariables: Record<string, string> | null;
}> {
  for (const funcId of getFrids(tree)) {
    const [mementoSections, codeVariables] = mementoForFunction(tree, funcId, replaceCodeVariables);
    yield { funcId, mementoSections, codeVariables };
  }
}

// :Plain: func-id: select-context
export function hashText(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

// :Plain: func-id: select-context
export function getHashValue(mementoSections: unknown): string {
  return hashText(JSON.stringify(mementoSections, null, 4));
}

// :Plain: func-id: select-context
export function getFridsRange(tree: MarshalledPlainSource, start: string, end?: string): string[] {
  const frids = [...getFrids(tree)];
  const valid = `[${frids.map((frid) => `'${frid}'`).join(", ")}]`;
  const startIdx = frids.indexOf(start);
  if (startIdx === -1) throw new InvalidFridArgument(`Invalid start functionality ID: ${start}. Valid IDs are: ${valid}.`);
  if (end === undefined) return frids.slice(startIdx);
  const endIdx = frids.indexOf(end);
  if (endIdx === -1) throw new InvalidFridArgument(`Invalid end functionality ID: ${end}. Valid IDs are: ${valid}.`);
  if (startIdx > endIdx) throw new InvalidFridArgument(`Start functionality ID: ${start} must be before end functionality ID: ${end}.`);
  return frids.slice(startIdx, endIdx + 1);
}

// :Plain: func-id: select-context
export function hasScenarios(item: unknown): boolean {
  if (typeof item !== "object" || item === null) return false;
  const record = item as Record<string, unknown>;
  const conf = record[CONFORMANCE_TESTS];
  const acc = record[ACCEPTANCE_TESTS];
  return (Array.isArray(conf) && conf.length > 0) || (Array.isArray(acc) && acc.length > 0);
}

// :Plain: func-id: select-context
export function testedFuncIds(tree: MarshalledPlainSource | null | undefined): string[] {
  if (!tree) return [];
  return getFunctionalSpecs(tree)
    .filter((spec) => hasScenarios(spec))
    .map((spec) => spec.id);
}
