// Memento tree constants, types, context selection, resource inventory and digests.
import { createHash } from "node:crypto";
import { InvalidFridArgument } from "./errors.ts";
import type { LinkedResource } from "./markdown.ts";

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

export const LIST_SECTION_HEADINGS: string[] = [DEFINITIONS, NON_FUNCTIONAL_REQUIREMENTS, TEST_REQUIREMENTS];
export const ALLOWED_SECTION_HEADINGS: string[] = [DEFINITIONS, NON_FUNCTIONAL_REQUIREMENTS, TEST_REQUIREMENTS, FUNCTIONAL_REQUIREMENTS];
export const ALLOWED_IMPORT_SECTION_HEADINGS: string[] = [DEFINITIONS, NON_FUNCTIONAL_REQUIREMENTS, TEST_REQUIREMENTS];

export const SEMANTIC_ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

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

function assertTreeObject(tree: unknown): asserts tree is MarshalledPlainSource {
  if (typeof tree !== "object" || tree === null || Array.isArray(tree)) {
    throw new Error("plain_source_tree must be a dictionary.");
  }
}

export function getSectionItems(tree: MarshalledPlainSource, heading: string): MementoItem[] | undefined {
  const value = tree[heading];
  return Array.isArray(value) ? (value as MementoItem[]) : undefined;
}

export function getFunctionalSpecs(tree: MarshalledPlainSource): FunctionalSpecItem[] {
  const value = tree[FUNCTIONAL_REQUIREMENTS];
  return Array.isArray(value) ? (value as FunctionalSpecItem[]) : [];
}

export function hasAcceptanceTests(tree: MarshalledPlainSource): boolean {
  return getFunctionalSpecs(tree).some((spec) => Array.isArray(spec[ACCEPTANCE_TESTS]) && spec[ACCEPTANCE_TESTS].length > 0);
}

export function getItemMarkdown(
  sectionItem: { code_variables?: CodeVariable[] },
  codeVariables: Record<string, string>,
  replaceCodeVariables: boolean,
  key = "markdown",
): string {
  const record = sectionItem as Record<string, unknown>;
  let text = typeof record[key] === "string" ? record[key] : "";
  const vars = sectionItem.code_variables;
  if (!vars) return text;

  for (const codeVariable of vars) {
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
  const raw = tree[BASE_FUNCTIONAL_SPECS];
  if (!Array.isArray(raw)) return [];
  const inherited = raw as InheritedFunctionalSpecItem[];

  return inherited.map((item) => {
    const codeVariables: Record<string, string> = {};
    const spec = getItemMarkdown(item, codeVariables, replaceCodeVariables, "markdown");
    const conformanceTests = (item[CONFORMANCE_TESTS] ?? []).map((s) => ({
      id: s.id,
      text: getItemMarkdown(s, codeVariables, replaceCodeVariables, "text"),
    }));
    const acceptanceTests = (item[ACCEPTANCE_TESTS] ?? []).map((s) => ({
      id: s.id,
      text: getItemMarkdown(s, codeVariables, replaceCodeVariables, "text"),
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

export function collectItemResources(
  sectionItem: { linked_resources?: LinkedResource[] },
  sectionHeading: string,
  linkedResourcesList: CollectedLinkedResource[],
): void {
  const resources = sectionItem.linked_resources;
  if (!resources) return;

  for (const resource of resources) {
    const sameText = linkedResourcesList.filter((r) => r.text === resource.text);
    const sameTargetAndText = linkedResourcesList.filter((r) => r.target === resource.target && r.text === resource.text);

    if (sameTargetAndText.length > 1) {
      throw new Error(`The file ${resource.target} is linked to multiple linked resources with the same text: ${resource.text}`);
    }
    if (sameText.length > 1) {
      throw new Error(`Duplicate linked resource found: ${resource.text} (${resource.target})`);
    }
    if (sameText.length === 1) {
      const resourceMap = sameText[0]!;
      if (resourceMap.target !== resource.target) {
        throw new Error(`The linked resource ${resource.text} is linked to multiple files: ${resourceMap.target}`);
      }
      if (!resourceMap.sections.includes(sectionHeading)) {
        resourceMap.sections.push(sectionHeading);
      }
      continue;
    }

    linkedResourcesList.push({
      text: resource.text,
      target: resource.target,
      sections: [sectionHeading],
    });
  }
}

function collectFunctionalSpecResources(
  specs: FunctionalSpecItem[],
  linkedResourcesList: CollectedLinkedResource[],
  includeTestScenarios: boolean,
  frid: string | null,
): boolean {
  let reached = false;
  for (const spec of specs) {
    collectItemResources(spec, FUNCTIONAL_REQUIREMENTS, linkedResourcesList);
    if (includeTestScenarios && (frid === null || spec.id === frid)) {
      for (const s of spec[CONFORMANCE_TESTS] ?? []) collectItemResources(s, CONFORMANCE_TESTS, linkedResourcesList);
      for (const s of spec[ACCEPTANCE_TESTS] ?? []) collectItemResources(s, ACCEPTANCE_TESTS, linkedResourcesList);
    }
    if (frid !== null && spec.id === frid) {
      reached = true;
      break;
    }
  }
  return reached;
}

export function collectLinkedResources(
  tree: MarshalledPlainSource,
  linkedResourcesList: CollectedLinkedResource[],
  sectionItems: string[] | null,
  includeTestScenarios: boolean,
  frid: string | null = null,
): boolean {
  assertTreeObject(tree);
  const specs = getFunctionalSpecs(tree);
  if (frid !== null && !specs.some((spec) => spec.id === frid)) {
    throw new InvalidFridArgument(`Functionality ${frid} does not exist.`);
  }

  const selected = !sectionItems || sectionItems.length === 0 ? ALLOWED_SECTION_HEADINGS : sectionItems;
  let reached = false;

  for (const heading of selected) {
    if (heading === FUNCTIONAL_REQUIREMENTS) {
      reached = collectFunctionalSpecResources(specs, linkedResourcesList, includeTestScenarios, frid) || reached;
    } else {
      for (const item of getSectionItems(tree, heading) ?? []) {
        collectItemResources(item, heading, linkedResourcesList);
      }
    }
  }

  linkedResourcesList.sort((a, b) => (a.text < b.text ? -1 : a.text > b.text ? 1 : 0));
  return reached;
}

export function* getFrids(tree: MarshalledPlainSource): Generator<string> {
  for (const spec of getFunctionalSpecs(tree)) {
    yield spec.id;
  }
}

export function getFirstFrid(tree: MarshalledPlainSource): string | null {
  const specs = getFunctionalSpecs(tree);
  return specs.length > 0 ? specs[0]!.id : null;
}

export function getNextFrid(tree: MarshalledPlainSource, frid: string): string | null {
  const frids = [...getFrids(tree)];
  const index = frids.indexOf(frid);
  if (index === -1) throw new InvalidFridArgument(`frid ${frid} does not exist.`);
  return index + 1 < frids.length ? frids[index + 1]! : null;
}

export function getPreviousFrid(tree: MarshalledPlainSource, frid: string): string | null {
  const frids = [...getFrids(tree)];
  const index = frids.indexOf(frid);
  if (index === -1) throw new InvalidFridArgument(`frid ${frid} does not exist.`);
  return index > 0 ? frids[index - 1]! : null;
}

export function getFridsBefore(tree: MarshalledPlainSource, targetFrid: string): string[] {
  const frids = [...getFrids(tree)];
  const index = frids.indexOf(targetFrid);
  if (index === -1) throw new InvalidFridArgument(`frid ${targetFrid} does not exist.`);
  return frids.slice(0, index);
}

export function sectionMarkdown(tree: MarshalledPlainSource, heading: string): string[] {
  const items = getSectionItems(tree, heading);
  return items ? items.map((item) => item.markdown) : [];
}

export function mementoForFunction(tree: MarshalledPlainSource, frid: string, replaceCodeVariables = true): [MementoSections, Record<string, string> | null] {
  assertTreeObject(tree);
  const specs = getFunctionalSpecs(tree);
  const targetIndex = specs.findIndex((spec) => spec.id === frid);
  if (targetIndex === -1) {
    throw new InvalidFridArgument(`Functionality ${frid} does not exist.`);
  }

  const codeVariables: Record<string, string> = {};
  const mapSection = (heading: string): string[] =>
    (getSectionItems(tree, heading) ?? []).map((item) => getItemMarkdown(item, codeVariables, replaceCodeVariables));

  const targetSpec = specs[targetIndex]!;
  const sections: MementoSections = {
    [DEFINITIONS]: mapSection(DEFINITIONS),
    [NON_FUNCTIONAL_REQUIREMENTS]: mapSection(NON_FUNCTIONAL_REQUIREMENTS),
    [TEST_REQUIREMENTS]: mapSection(TEST_REQUIREMENTS),
    [FUNCTIONAL_REQUIREMENTS]: specs.slice(0, targetIndex + 1).map((spec) => getItemMarkdown(spec, codeVariables, replaceCodeVariables)),
    [CONFORMANCE_TESTS]: (targetSpec[CONFORMANCE_TESTS] ?? []).map((s) => ({
      id: s.id,
      text: getItemMarkdown(s, codeVariables, replaceCodeVariables, "text"),
    })),
    [ACCEPTANCE_TESTS]: (targetSpec[ACCEPTANCE_TESTS] ?? []).map((s) => ({
      id: s.id,
      text: getItemMarkdown(s, codeVariables, replaceCodeVariables, "text"),
    })),
  };

  return [sections, Object.keys(codeVariables).length > 0 ? codeVariables : null];
}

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

export function hashText(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

export function getHashValue(mementoSections: unknown): string {
  return hashText(JSON.stringify(mementoSections, null, 4));
}

export function getFridsRange(tree: MarshalledPlainSource, start: string, end?: string): string[] {
  const frids = [...getFrids(tree)];
  const valid = `[${frids.map((frid) => `'${frid}'`).join(", ")}]`;
  const startIdx = frids.indexOf(start);
  if (startIdx === -1) {
    throw new InvalidFridArgument(`Invalid start functionality ID: ${start}. Valid IDs are: ${valid}.`);
  }
  if (end === undefined) return frids.slice(startIdx);
  const endIdx = frids.indexOf(end);
  if (endIdx === -1) {
    throw new InvalidFridArgument(`Invalid end functionality ID: ${end}. Valid IDs are: ${valid}.`);
  }
  if (startIdx > endIdx) {
    throw new InvalidFridArgument(`Start functionality ID: ${start} must be before end functionality ID: ${end}.`);
  }
  return frids.slice(startIdx, endIdx + 1);
}

export function hasScenarios(item: unknown): boolean {
  if (typeof item !== "object" || item === null) return false;
  const record = item as Record<string, unknown>;
  const conf = record[CONFORMANCE_TESTS];
  const acc = record[ACCEPTANCE_TESTS];
  return (Array.isArray(conf) && conf.length > 0) || (Array.isArray(acc) && acc.length > 0);
}

export function testedFuncIds(tree: MarshalledPlainSource | null | undefined): string[] {
  if (!tree) return [];
  return getFunctionalSpecs(tree)
    .filter(hasScenarios)
    .map((spec) => spec.id);
}
