import { renderTokens, renderToMarkdown } from "./markdown.ts";
import {
  ACCEPTANCE_TESTS,
  CONFORMANCE_TESTS,
  FUNCTIONAL_REQUIREMENTS,
  LIST_SECTION_HEADINGS,
  getFunctionalSpecs,
  getSectionItems,
  type CodeVariable,
  type FunctionalSpecItem,
  type MarshalledPlainSource,
  type MementoItem,
} from "./memento.ts";
import { functionalitiesOf, hasFunctionalSpecsSection, sectionOf, type Functionality, type ParsedPlainSource } from "./sections.ts";

// :Plain: defaults: textKey="markdown"; func-id: expand-source
export function processSectionCodeVariables(
  section: { code_variables?: CodeVariable[] } & Record<string, unknown>,
  codeVariables: Record<string, Record<string, string>>,
  textKey = "markdown",
): void {
  const raw = section[textKey];
  if (typeof raw !== "string") return;
  let text = raw;
  const found: CodeVariable[] = [];

  for (const [marker, vars] of Object.entries(codeVariables)) {
    if (!text.includes(marker)) continue;
    for (const [variableName, value] of Object.entries(vars)) {
      text = text.replaceAll(marker, `{{ ${variableName} }}`);
      found.push({ name: variableName, value });
    }
  }
  section[textKey] = text;
  if (found.length > 0) section.code_variables = found;
}

// :Plain: func-id: expand-source
export function processCodeVariables(marshalled: MarshalledPlainSource, codeVariables: Record<string, Record<string, string>>): void {
  for (const heading of LIST_SECTION_HEADINGS) {
    for (const item of getSectionItems(marshalled, heading) ?? []) {
      processSectionCodeVariables(item as unknown as { code_variables?: CodeVariable[] } & Record<string, unknown>, codeVariables);
    }
  }
  for (const spec of getFunctionalSpecs(marshalled)) {
    processSectionCodeVariables(spec as unknown as { code_variables?: CodeVariable[] } & Record<string, unknown>, codeVariables);
    for (const scenario of spec[CONFORMANCE_TESTS] ?? []) {
      processSectionCodeVariables(scenario as unknown as { code_variables?: CodeVariable[] } & Record<string, unknown>, codeVariables, "text");
    }
    for (const scenario of spec[ACCEPTANCE_TESTS] ?? []) {
      processSectionCodeVariables(scenario as unknown as { code_variables?: CodeVariable[] } & Record<string, unknown>, codeVariables, "text");
    }
  }
}

// :Plain: func-id: parse-module
export function marshallFunctionality(functionality: Functionality): FunctionalSpecItem {
  return {
    id: functionality.id,
    markdown: renderTokens(functionality.body).trim(),
    linked_resources: functionality.linkedResources,
    [CONFORMANCE_TESTS]: [],
    [ACCEPTANCE_TESTS]: [],
  };
}

// :Plain: func-id: parse-module
export function marshallPlainSource(input: ParsedPlainSource): MarshalledPlainSource {
  const result: MarshalledPlainSource = {};
  for (const heading of LIST_SECTION_HEADINGS) {
    const sec = sectionOf(input, heading);
    if (!sec || sec.children.length === 0) continue;
    result[heading] = sec.children.map((child) => {
      const item: MementoItem = { markdown: renderToMarkdown(child).trim() };
      if (child.linked_resources && child.linked_resources.length > 0) {
        item.linked_resources = child.linked_resources;
      }
      return item;
    });
  }
  if (hasFunctionalSpecsSection(input)) {
    const funcs = functionalitiesOf(input);
    if (funcs.length > 0) {
      result[FUNCTIONAL_REQUIREMENTS] = funcs.map(marshallFunctionality);
    }
  }
  return result;
}
