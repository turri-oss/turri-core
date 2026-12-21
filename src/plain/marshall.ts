import { renderTokens, renderToMarkdown } from "./markdown.ts";
import {
  type CodeVariable,
  type MarshalledPlainSource,
  ALLOWED_SPECIFICATION_HEADINGS,
  getSpecificationItems,
  type FunctionalSpecItem,
  CONFORMANCE_TESTS,
  ACCEPTANCE_TESTS,
  LIST_SECTION_HEADINGS,
  type SpecificationItem,
  FUNCTIONAL_REQUIREMENTS,
} from "./spec.ts";
import { type Functionality, type ParsedPlainSource, sectionOf, functionalitiesOf } from "./sections.ts";

/** Put `{{ name }}` placeholders back into the section text and record the code variables it uses. */
export function processSectionCodeVariables(
  section: { code_variables?: CodeVariable[] } & Record<string, unknown>,
  codeVariables: Record<string, Record<string, string>>,
  textKey = "markdown",
): void {
  if (!(textKey in section)) return;

  const codeVariablesArray: Array<{ name: string; value: string }> = [];
  for (const [key, value] of Object.entries(codeVariables)) {
    if (!String(section[textKey]).includes(key)) continue;

    const variableName = Object.keys(value)[0]!;
    section[textKey] = String(section[textKey]).split(key).join(`{{ ${variableName} }}`);
    codeVariablesArray.push({ name: variableName, value: value[variableName]! });
  }

  if (codeVariablesArray.length > 0) section.code_variables = codeVariablesArray;
}

export function processCodeVariables(marshalled: MarshalledPlainSource, codeVariables: Record<string, Record<string, string>>): void {
  for (const heading of ALLOWED_SPECIFICATION_HEADINGS) {
    for (const requirement of getSpecificationItems(marshalled, heading) ?? []) {
      processSectionCodeVariables(requirement as unknown as Record<string, unknown>, codeVariables);
    }
  }
}

export function marshallFunctionality(functionality: Functionality): FunctionalSpecItem {
  return {
    id: functionality.id,
    markdown: renderTokens(functionality.body),
    linked_resources: functionality.linkedResources,
    [CONFORMANCE_TESTS]: [],
    [ACCEPTANCE_TESTS]: [],
  };
}

export function marshallPlainSource(input: ParsedPlainSource): MarshalledPlainSource {
  const plainSource: MarshalledPlainSource = {};

  for (const heading of LIST_SECTION_HEADINGS) {
    const section = sectionOf(input, heading);
    if (!section) continue;

    const listOfRequirements: SpecificationItem[] = [];
    for (const requirement of section.children) {
      const requirementSection: SpecificationItem = {
        markdown: renderToMarkdown(requirement).trim(),
      };
      if (requirement.linked_resources) {
        requirementSection.linked_resources = requirement.linked_resources;
      }
      listOfRequirements.push(requirementSection);
    }

    plainSource[heading] = listOfRequirements;
  }

  if (FUNCTIONAL_REQUIREMENTS in input) {
    plainSource[FUNCTIONAL_REQUIREMENTS] = functionalitiesOf(input).map(marshallFunctionality);
  }

  return plainSource;
}
