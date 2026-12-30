// Module section parsing, heading validation and functionality structure.
import { PlainSyntaxError } from "./errors.ts";
import { OUTDATED_FUNCTIONALITY_SYNTAX_HINT } from "./frontmatter.ts";
import { getRawText, lineNumber, type AnyNode, type LinkedResource, type Section } from "./markdown.ts";
import {
  ACCEPTANCE_TEST_HEADING,
  ALLOWED_SECTION_HEADINGS,
  CONFORMANCE_TEST_HEADING,
  DEFINITIONS,
  FUNCTIONAL_REQUIREMENTS,
  NON_FUNCTIONAL_REQUIREMENTS,
  isSemanticId,
} from "./memento.ts";

export interface Functionality {
  id: string;
  lineNumber: number;
  body: AnyNode[];
  linkedResources: LinkedResource[];
}

export type ParsedPlainSource = Record<string, Section | Functionality[] | null | undefined>;

export const TEST_PLAIN_FILE_SECTION_HEADINGS: string[] = [CONFORMANCE_TEST_HEADING, ACCEPTANCE_TEST_HEADING];

export function sectionOf(plainSource: ParsedPlainSource, heading: string): Section | null | undefined {
  const value = plainSource[heading];
  if (value === null || value === undefined || Array.isArray(value)) return value === null ? null : undefined;
  return value;
}

export function functionalitiesOf(plainSource: ParsedPlainSource): Functionality[] {
  const value = plainSource[FUNCTIONAL_REQUIREMENTS];
  return Array.isArray(value) ? value : [];
}

export function newPlainSource(): ParsedPlainSource {
  return {};
}

export function hasFunctionalSpecsSection(plainSource: ParsedPlainSource): boolean {
  return Array.isArray(plainSource[FUNCTIONAL_REQUIREMENTS]);
}

export function countFunctionalities(plainSource: ParsedPlainSource): number {
  return functionalitiesOf(plainSource).length;
}

export function validateFunctionalitiesHaveImplementationReqs(plainSource: ParsedPlainSource, moduleName: string, hasBase = false): void {
  const implReqs = sectionOf(plainSource, NON_FUNCTIONAL_REQUIREMENTS);
  if (implReqs && implReqs.children.length > 0) return;
  const suffix = hasBase
    ? " Implementation reqs are not inherited from base modules — add them to this module, or list a module that provides them under 'imports'."
    : "";
  throw new PlainSyntaxError(
    `Plain syntax error: Module '${moduleName}' defines functionalities but specifies no ${NON_FUNCTIONAL_REQUIREMENTS}. At least one implementation req is required.${suffix}`,
  );
}

export function syntaxErrorAt(line: number | null | undefined, moduleName: string | null | undefined): string {
  const linePart = line ? ` at line ${line}` : "";
  const modulePart = moduleName ? ` in module '${moduleName}'` : "";
  return `Syntax error${linePart}${modulePart}`;
}

export function checkNoTestSections(plainSourceFullText: string, moduleName?: string | null): void {
  const lines = plainSourceFullText.split("\n");
  for (let index = 0; index < lines.length; index += 1) {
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

export function sectionMarker(token: AnyNode): string | null {
  if (token.type !== "paragraph") return null;
  const children = token.children ?? [];
  if (children.length !== 1) return null;
  const emphasis = children[0]!;
  if (emphasis.type !== "emphasis") return null;
  const emChildren = emphasis.children ?? [];
  if (emChildren.length !== 1) return null;
  const strong = emChildren[0]!;
  if (strong.type !== "strong") return null;
  return getRawText(strong);
}

interface SectionReaderState {
  plainSource: ParsedPlainSource;
  moduleName: string | null | undefined;
  currentSection: string | null;
  currentFunctionality: Functionality | null;
  seenSections: Set<string>;
  functionalityLines: Map<string, number>;
}

function closeFunctionality(state: SectionReaderState): void {
  const current = state.currentFunctionality;
  if (!current) return;
  if (current.body.length === 0) {
    throw new PlainSyntaxError(`Plain syntax error: ${syntaxErrorAt(current.lineNumber, state.moduleName)}: Functionality \`${current.id}\` has no body.`);
  }
  (state.plainSource[FUNCTIONAL_REQUIREMENTS] as Functionality[]).push(current);
  state.currentFunctionality = null;
}

function handleSectionMarker(state: SectionReaderState, token: AnyNode, marker: string): void {
  closeFunctionality(state);
  const where = syntaxErrorAt(lineNumber(token), state.moduleName);
  const sectionHeading = marker.toLowerCase();

  if (!ALLOWED_SECTION_HEADINGS.includes(sectionHeading)) {
    throw new PlainSyntaxError(
      `Plain syntax error: ${where}: Invalid section heading (\`${marker}\`). Allowed headings: ${ALLOWED_SECTION_HEADINGS.join(", ")}`,
    );
  }
  if (state.seenSections.has(sectionHeading)) {
    throw new PlainSyntaxError(`Plain syntax error: ${where}: Duplicate section heading (\`${sectionHeading}\`)`);
  }
  if (sectionHeading === DEFINITIONS && state.seenSections.size > 0) {
    throw new PlainSyntaxError(`Plain syntax error: ${where}: Definitions must be the first section (\`${getRawText(token)}\`)`);
  }

  state.seenSections.add(sectionHeading);
  state.currentSection = sectionHeading;
  state.plainSource[sectionHeading] = sectionHeading === FUNCTIONAL_REQUIREMENTS ? [] : { children: [] };
}

function handleHeadingToken(state: SectionReaderState, token: AnyNode): void {
  const where = syntaxErrorAt(lineNumber(token), state.moduleName);
  const tokenText = getRawText(token).trim();

  if (state.currentSection !== FUNCTIONAL_REQUIREMENTS) {
    throw new PlainSyntaxError(
      `Plain syntax error: ${where}: A \`# <func-id>\` heading is allowed only in the ${FUNCTIONAL_REQUIREMENTS} section (\`${tokenText}\`).`,
    );
  }
  if (token.depth !== 1) {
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

  closeFunctionality(state);
  const line = lineNumber(token);
  state.functionalityLines.set(tokenText, line);
  state.currentFunctionality = { id: tokenText, lineNumber: line, body: [], linkedResources: [] };
}

function handleBodyToken(state: SectionReaderState, token: AnyNode): void {
  const where = syntaxErrorAt(lineNumber(token), state.moduleName);
  const tokenText = getRawText(token).trim();

  if (state.currentSection === null) {
    throw new PlainSyntaxError(`Plain syntax error: ${where}: Missing section heading (\`${tokenText}\`)`);
  }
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
    const section = state.plainSource[state.currentSection] as Section;
    section.children.push(...(token.children ?? []));
    return;
  }
  if (token.type === "paragraph") {
    throw new PlainSyntaxError(`Plain syntax error: ${where}: Invalid section (\`${tokenText}\`)`);
  }
  throw new PlainSyntaxError(`Plain syntax error: ${where}: Invalid source structure (\`${tokenText}\`)`);
}

export function readSections(plainSource: ParsedPlainSource, document: AnyNode, moduleName?: string | null): void {
  const state: SectionReaderState = {
    plainSource,
    moduleName,
    currentSection: null,
    currentFunctionality: null,
    seenSections: new Set(),
    functionalityLines: new Map(),
  };

  for (const token of document.children ?? []) {
    const marker = sectionMarker(token);
    if (marker !== null) {
      handleSectionMarker(state, token, marker);
    } else if (token.type === "heading") {
      handleHeadingToken(state, token);
    } else {
      handleBodyToken(state, token);
    }
  }

  closeFunctionality(state);
}
