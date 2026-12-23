/**
 * Marshalling parsed plain sources into ModuleTree items and attaching code variables.
 * Implements `plain:expand-source` and `plain:parse-module`.
 */

import { renderTokens, renderToMarkdown } from "./markdown.ts";
import {
  ACCEPTANCE_TESTS,
  CONFORMANCE_TESTS,
  DEFINITIONS,
  FUNCTIONAL_REQUIREMENTS,
  LIST_SECTION_HEADINGS,
  type CodeVariable,
  type FunctionalSpecItem,
  type MarshalledPlainSource,
  type MementoItem,
} from "./memento.ts";
import { sectionOf, functionalitiesOf, type Functionality, type ParsedPlainSource } from "./sections.ts";

// plain:expand-source: attach matching code variables from codeVariables['__all__'] to a section item
export function processSectionCodeVariables(
  section: { code_variables?: CodeVariable[] } & Record<string, unknown>,
  codeVariables: Record<string, Record<string, string>>,
  textKey = "markdown",
): void {
  const allVars = codeVariables["__all__"];
  if (!allVars) return;
  const text = String(section[textKey] ?? "");
  const found: CodeVariable[] = [];
  for (const [name, value] of Object.entries(allVars)) {
    if (text.includes(`{{ ${name} }}`)) {
      found.push({ name, value });
    }
  }
  if (found.length > 0) {
    section.code_variables = found;
  }
}

// plain:expand-source: attach code variables across all sections of a marshalled plain source
export function processCodeVariables(marshalled: MarshalledPlainSource, codeVariables: Record<string, Record<string, string>>): void {
  for (const heading of LIST_SECTION_HEADINGS) {
    const items = marshalled[heading] as Array<MementoItem & Record<string, unknown>> | undefined;
    if (Array.isArray(items)) {
      for (const item of items) {
        processSectionCodeVariables(item, codeVariables, "markdown");
      }
    }
  }
  const funcs = marshalled[FUNCTIONAL_REQUIREMENTS] as Array<FunctionalSpecItem & Record<string, unknown>> | undefined;
  if (Array.isArray(funcs)) {
    for (const fn of funcs) {
      processSectionCodeVariables(fn, codeVariables, "markdown");
    }
  }
}

// plain:parse-module: marshall a Functionality into a FunctionalSpecItem
export function marshallFunctionality(functionality: Functionality): FunctionalSpecItem {
  return {
    id: functionality.id,
    markdown: renderTokens(functionality.body).trim(),
    linked_resources: [...functionality.linkedResources],
    [CONFORMANCE_TESTS]: [],
    [ACCEPTANCE_TESTS]: [],
  };
}

// plain:parse-module: marshall a ParsedPlainSource into a MarshalledPlainSource
export function marshallPlainSource(input: ParsedPlainSource): MarshalledPlainSource {
  const out: MarshalledPlainSource = {};
  for (const heading of [DEFINITIONS, ...LIST_SECTION_HEADINGS.slice(1)]) {
    const sec = sectionOf(input, heading);
    if (sec && sec.children.length > 0) {
      out[heading] = sec.children.map((item) => {
        const entry: MementoItem = {
          markdown: renderToMarkdown(item).trim(),
        };
        if (item.linked_resources && item.linked_resources.length > 0) {
          entry.linked_resources = [...item.linked_resources];
        }
        return entry;
      });
    }
  }
  const funcs = functionalitiesOf(input);
  if (funcs.length > 0) {
    out[FUNCTIONAL_REQUIREMENTS] = funcs.map(marshallFunctionality);
  }
  return out;
}
