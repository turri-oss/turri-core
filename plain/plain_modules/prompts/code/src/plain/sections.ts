import { PlainSyntaxError } from "./errors.ts";
import { OUTDATED_FUNCTIONALITY_SYNTAX_HINT } from "./frontmatter.ts";
import { getRawText, lineNumber, type AnyNode, type LinkedResource, type Section } from "./markdown.ts";
import {
  ALLOWED_SECTION_HEADINGS,
  CONFORMANCE_TEST_HEADING,
  ACCEPTANCE_TEST_HEADING,
  DEFINITIONS,
  FUNCTIONAL_REQUIREMENTS,
  NON_FUNCTIONAL_REQUIREMENTS,
  TEST_REQUIREMENTS,
  isSemanticId,
} from "./memento.ts";

export interface Functionality {
  id: string;
  lineNumber: number;
  body: AnyNode[];
  linkedResources: LinkedResource[];
}

export type ParsedPlainSource = Record<string, Section | Functionality[] | null | undefined>;

// :Plain: func-id: read-sections
export const TEST_PLAIN_FILE_SECTION_HEADINGS: string[] = [CONFORMANCE_TEST_HEADING, ACCEPTANCE_TEST_HEADING];

// :Plain: func-id: read-sections
export function sectionOf(plainSource: ParsedPlainSource, heading: string): Section | null | undefined {
  const value = plainSource[heading];
  if (value === null || value === undefined || Array.isArray(value)) return value === null ? null : undefined;
  return value;
}

// :Plain: func-id: read-sections
export function functionalitiesOf(plainSource: ParsedPlainSource): Functionality[] {
  const value = plainSource[FUNCTIONAL_REQUIREMENTS];
  return Array.isArray(value) ? value : [];
}

// :Plain: func-id: read-sections
export function newPlainSource(): ParsedPlainSource {
  return {
    [DEFINITIONS]: null,
    [NON_FUNCTIONAL_REQUIREMENTS]: null,
    [TEST_REQUIREMENTS]: null,
    [FUNCTIONAL_REQUIREMENTS]: null,
  };
}

// :Plain: func-id: read-sections
export function hasFunctionalSpecsSection(plainSource: ParsedPlainSource): boolean {
  return Array.isArray(plainSource[FUNCTIONAL_REQUIREMENTS]);
}

// :Plain: func-id: read-sections
export function countFunctionalities(plainSource: ParsedPlainSource): number {
  return functionalitiesOf(plainSource).length;
}

// :Plain: defaults: hasBase=false; func-id: read-sections
export function validateFunctionalitiesHaveImplementationReqs(plainSource: ParsedPlainSource, moduleName: string, hasBase = false): void {
  if (countFunctionalities(plainSource) === 0) return;
  const reqs = sectionOf(plainSource, NON_FUNCTIONAL_REQUIREMENTS);
  if (reqs && reqs.children.length > 0) return;
  const baseHint = hasBase
    ? " Implementation reqs are not inherited from base modules — add them to this module, or list a module that provides them under 'imports'."
    : "";
  throw new PlainSyntaxError(
    `Plain syntax error: Module '${moduleName}' defines functionalities but specifies no ${NON_FUNCTIONAL_REQUIREMENTS}. At least one implementation req is required.${baseHint}`,
  );
}

// :Plain: func-id: read-sections
export function syntaxErrorAt(line: number | null | undefined, moduleName: string | null | undefined): string {
  let msg = "Syntax error";
  if (line !== null && line !== undefined && line > 0) msg += ` at line ${line}`;
  if (moduleName) msg += ` in module '${moduleName}'`;
  return msg;
}

// :Plain: func-id: read-sections
export function checkNoTestSections(plainSourceFullText: string, moduleName?: string | null): void {
  const lines = plainSourceFullText.split("\n");
  for (let index = 0; index < lines.length; index++) {
    const trimmed = lines[index]!.trim().toLowerCase();
    for (const heading of TEST_PLAIN_FILE_SECTION_HEADINGS) {
      if (trimmed === `***${heading}***`) {
        throw new PlainSyntaxError(
          `Plain syntax error: ${syntaxErrorAt(index + 1, moduleName)}: The \`${heading}\` section is not allowed in a module file; test scenarios live in test plain files.`,
        );
      }
    }
  }
}

// :Plain: func-id: read-sections
export function sectionMarker(token: AnyNode): string | null {
  if (token.type !== "paragraph" || token.children?.length !== 1) return null;
  const child = token.children[0]!;
  const nested =
    (child.type === "emphasis" && child.children?.length === 1 && child.children[0]!.type === "strong") ||
    (child.type === "strong" && child.children?.length === 1 && child.children[0]!.type === "emphasis");
  if (!nested) return null;
  return getRawText(child.children![0]!).trim();
}

interface SectionReaderState {
  plainSource: ParsedPlainSource;
  moduleName: string | null | undefined;
  currentSection: string | null;
  currentFunctionality: Functionality | null;
  functionalityLines: Map<string, number>;
  seenSections: Set<string>;
}

function finishFunctionality(state: SectionReaderState): void {
  const current = state.currentFunctionality;
  if (current && current.body.length === 0) {
    throw new PlainSyntaxError(`Plain syntax error: ${syntaxErrorAt(current.lineNumber, state.moduleName)}: Functionality \`${current.id}\` has no body.`);
  }
  state.currentFunctionality = null;
}

function handleSectionMarker(state: SectionReaderState, marker: string, token: AnyNode, where: string): void {
  finishFunctionality(state);
  const normalized = marker.toLowerCase();
  if (!ALLOWED_SECTION_HEADINGS.includes(normalized)) {
    throw new PlainSyntaxError(
      `Plain syntax error: ${where}: Invalid section heading (\`${marker}\`). Allowed headings: ${ALLOWED_SECTION_HEADINGS.join(", ")}`,
    );
  }
  if (state.seenSections.has(normalized)) {
    throw new PlainSyntaxError(`Plain syntax error: ${where}: Duplicate section heading (\`${marker}\`)`);
  }
  if (normalized === DEFINITIONS && state.seenSections.size > 0) {
    throw new PlainSyntaxError(`Plain syntax error: ${where}: Definitions must be the first section (\`${getRawText(token).trim()}\`)`);
  }
  state.seenSections.add(normalized);
  state.currentSection = normalized;
  if (normalized === FUNCTIONAL_REQUIREMENTS) {
    state.plainSource[FUNCTIONAL_REQUIREMENTS] = state.plainSource[FUNCTIONAL_REQUIREMENTS] ?? [];
  } else {
    state.plainSource[normalized] = { children: [] };
  }
}

function handleHeading(state: SectionReaderState, token: AnyNode, line: number, where: string): void {
  const tokenText = getRawText(token).trim();
  if (state.currentSection !== FUNCTIONAL_REQUIREMENTS) {
    throw new PlainSyntaxError(
      `Plain syntax error: ${where}: A \`# <func-id>\` heading is allowed only in the ${FUNCTIONAL_REQUIREMENTS} section (\`${tokenText}\`).`,
    );
  }
  if ((token.depth as number) !== 1) {
    throw new PlainSyntaxError(
      `Plain syntax error: ${where}: Invalid heading level ${token.depth as number} (\`${tokenText}\`). A functionality heading is \`# <func-id>\`.`,
    );
  }
  if (!isSemanticId(tokenText)) {
    throw new PlainSyntaxError(
      `Plain syntax error: ${where}: Invalid func-id (\`${tokenText}\`). A func-id is lowercase letters and digits, with single hyphens between them.`,
    );
  }
  if (state.functionalityLines.has(tokenText)) {
    throw new PlainSyntaxError(
      `Plain syntax error: ${where}: Duplicate func-id \`${tokenText}\`; it is first used at line ${state.functionalityLines.get(tokenText)}.`,
    );
  }
  finishFunctionality(state);
  state.functionalityLines.set(tokenText, line);
  const func: Functionality = { id: tokenText, lineNumber: line, body: [], linkedResources: [] };
  state.currentFunctionality = func;
  (state.plainSource[FUNCTIONAL_REQUIREMENTS] as Functionality[]).push(func);
}

function handleSectionBody(state: SectionReaderState, token: AnyNode, where: string): void {
  const tokenText = getRawText(token).trim();
  if (state.currentSection === FUNCTIONAL_REQUIREMENTS) {
    if (!state.currentFunctionality) {
      throw new PlainSyntaxError(
        `Plain syntax error: ${where}: Content before the first \`# <func-id>\` heading in the ${FUNCTIONAL_REQUIREMENTS} section (\`${tokenText}\`). ${OUTDATED_FUNCTIONALITY_SYNTAX_HINT}`,
      );
    }
    state.currentFunctionality.body.push(token);
    return;
  }
  if (token.type === "list") {
    const section = state.plainSource[state.currentSection!] as Section;
    section.children.push(...(token.children ?? []));
    return;
  }
  if (token.type === "paragraph") {
    throw new PlainSyntaxError(`Plain syntax error: ${where}: Invalid section (\`${tokenText}\`)`);
  }
  throw new PlainSyntaxError(`Plain syntax error: ${where}: Invalid source structure (\`${tokenText}\`)`);
}

// :Plain: func-id: read-sections
export function readSections(plainSource: ParsedPlainSource, document: AnyNode, moduleName?: string | null): void {
  const state: SectionReaderState = {
    plainSource,
    moduleName,
    currentSection: null,
    currentFunctionality: null,
    functionalityLines: new Map(),
    seenSections: new Set(),
  };

  for (const token of document.children ?? []) {
    const line = lineNumber(token);
    const where = syntaxErrorAt(line, moduleName);
    const marker = sectionMarker(token);
    if (marker !== null) {
      handleSectionMarker(state, marker, token, where);
    } else if (state.currentSection === null) {
      throw new PlainSyntaxError(`Plain syntax error: ${where}: Missing section heading (\`${getRawText(token).trim()}\`)`);
    } else if (token.type === "heading") {
      handleHeading(state, token, line, where);
    } else {
      handleSectionBody(state, token, where);
    }
  }
  finishFunctionality(state);
}
