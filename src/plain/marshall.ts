// Marshalling parsed plain sources and restoring code variable placeholders.
import { renderToMarkdown, renderTokens, type AnyNode } from "./markdown.ts";
import {
  ACCEPTANCE_TESTS,
  CONFORMANCE_TESTS,
  FUNCTIONAL_REQUIREMENTS,
  getFunctionalSpecs,
  getSectionItems,
  type CodeVariable,
  type FunctionalSpecItem,
  type MarshalledPlainSource,
  type MementoItem,
} from "./memento.ts";
import { functionalitiesOf, sectionOf, type Functionality, type ParsedPlainSource } from "./sections.ts";

export function processSectionCodeVariables(
  section: { code_variables?: CodeVariable[] } & Record<string, unknown>,
  codeVariables: Record<string, Record<string, string>>,
  textKey = "markdown",
): void {
  const raw = section[textKey];
  if (typeof raw !== "string") return;

  let text = raw;
  const found: CodeVariable[] = [];

  for (const [marker, mapping] of Object.entries(codeVariables)) {
    if (!text.includes(marker)) continue;
    for (const [variableName, value] of Object.entries(mapping)) {
      text = text.replaceAll(marker, `{{ ${variableName} }}`);
      found.push({ name: variableName, value });
    }
  }

  section[textKey] = text;
  if (found.length > 0) {
    section.code_variables = found;
  }
}

export function processCodeVariables(marshalled: MarshalledPlainSource, codeVariables: Record<string, Record<string, string>>): void {
  if (Object.keys(codeVariables).length === 0) return;

  for (const heading of Object.keys(marshalled)) {
    if (heading === FUNCTIONAL_REQUIREMENTS) {
      for (const spec of getFunctionalSpecs(marshalled)) {
        processSectionCodeVariables(spec as unknown as { code_variables?: CodeVariable[] } & Record<string, unknown>, codeVariables, "markdown");
      }
    } else {
      const items = getSectionItems(marshalled, heading);
      if (items) {
        for (const item of items) {
          processSectionCodeVariables(item as unknown as { code_variables?: CodeVariable[] } & Record<string, unknown>, codeVariables, "markdown");
        }
      }
    }
  }
}

export function marshallFunctionality(functionality: Functionality): FunctionalSpecItem {
  return {
    id: functionality.id,
    markdown: renderTokens(functionality.body).trim(),
    linked_resources: functionality.linkedResources.map((r) => ({ text: r.text, target: r.target })),
    [CONFORMANCE_TESTS]: [],
    [ACCEPTANCE_TESTS]: [],
  };
}

function marshallListItem(node: AnyNode): MementoItem {
  const item: MementoItem = {
    markdown: renderToMarkdown(node).trim(),
  };
  if (node.linked_resources && node.linked_resources.length > 0) {
    item.linked_resources = node.linked_resources.map((r) => ({ text: r.text, target: r.target }));
  }
  return item;
}

export function marshallPlainSource(input: ParsedPlainSource): MarshalledPlainSource {
  const result: MarshalledPlainSource = {};

  for (const heading of Object.keys(input)) {
    if (heading === FUNCTIONAL_REQUIREMENTS) {
      const funcs = functionalitiesOf(input);
      result[FUNCTIONAL_REQUIREMENTS] = funcs.map(marshallFunctionality);
    } else {
      const section = sectionOf(input, heading);
      if (section) {
        result[heading] = section.children.map(marshallListItem);
      }
    }
  }

  return result;
}
