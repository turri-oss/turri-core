/**
 * Section parsing and validation for `.plain` module documents.
 * Implements `plain:read-sections`.
 */

import { MissingFunctionalitiesError, PlainSyntaxError } from "./errors.ts";
import { OUTDATED_FUNCTIONALITY_SYNTAX_HINT } from "./frontmatter.ts";
import { getRawText, lineNumber, renderToMarkdown, type AnyNode, type LinkedResource, type Section } from "./markdown.ts";

export interface Functionality {
  id: string;
  lineNumber: number;
  body: AnyNode[];
  linkedResources: LinkedResource[];
}

export type ParsedPlainSource = Record<string, Section | Functionality[] | null | undefined>;

const DEFINITIONS = "definitions";
const IMPLEMENTATION_REQS = "implementation reqs";
const TEST_REQS = "test reqs";
const FUNCTIONAL_SPECS = "functional specs";

// plain:read-sections: test section headings disallowed in module files
export const TEST_PLAIN_FILE_SECTION_HEADINGS = ["conformance tests", "acceptance tests"];

const RECOGNISED_SECTIONS = new Set([DEFINITIONS, IMPLEMENTATION_REQS, TEST_REQS, FUNCTIONAL_SPECS]);
const FUNC_ID_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

// plain:read-sections: get a list section by heading name
export function sectionOf(plainSource: ParsedPlainSource, heading: string): Section | null | undefined {
  const val = plainSource[heading];
  if (val === null || val === undefined || Array.isArray(val)) return val as null | undefined;
  return val;
}

// plain:read-sections: get the functional specs array from a parsed plain source
export function functionalitiesOf(plainSource: ParsedPlainSource): Functionality[] {
  const val = plainSource[FUNCTIONAL_SPECS];
  return Array.isArray(val) ? val : [];
}

// plain:read-sections: create an empty ParsedPlainSource
export function newPlainSource(): ParsedPlainSource {
  return {
    [FUNCTIONAL_SPECS]: [],
  };
}

// plain:read-sections: check whether the parsed plain source has a functional specs section
export function hasFunctionalSpecsSection(plainSource: ParsedPlainSource): boolean {
  return FUNCTIONAL_SPECS in plainSource && Array.isArray(plainSource[FUNCTIONAL_SPECS]) && plainSource[FUNCTIONAL_SPECS].length > 0;
}

// plain:read-sections: count functional specs
export function countFunctionalities(plainSource: ParsedPlainSource): number {
  return functionalitiesOf(plainSource).length;
}

// plain:read-sections: format a syntax error location prefix
export function syntaxErrorAt(line: number | null | undefined, moduleName: string | null | undefined): string {
  const hasLine = line !== null && line !== undefined && line > 0;
  if (hasLine && moduleName) return `Syntax error at line ${line} in module '${moduleName}': `;
  if (hasLine) return `Syntax error at line ${line}: `;
  if (moduleName) return `Syntax error in module '${moduleName}': `;
  return "";
}

// plain:read-sections: validate that modules with functionalities have implementation reqs
export function validateFunctionalitiesHaveImplementationReqs(plainSource: ParsedPlainSource, moduleName: string, _hasBase = false): void {
  const funcs = functionalitiesOf(plainSource);
  if (funcs.length === 0) return;
  const impl = sectionOf(plainSource, IMPLEMENTATION_REQS);
  if (!impl || impl.children.length === 0) {
    throw new PlainSyntaxError(
      `Plain syntax error: Module '${moduleName}' has functional specs but no '${IMPLEMENTATION_REQS}'. At least one implementation req is required.`,
    );
  }
}

// plain:read-sections: reject test section markers in module files
export function checkNoTestSections(plainSourceFullText: string, moduleName?: string | null): void {
  const lines = plainSourceFullText.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i]!.trim().toLowerCase();
    for (const heading of TEST_PLAIN_FILE_SECTION_HEADINGS) {
      if (trimmed === `***${heading}***` || trimmed === `___${heading}___`) {
        throw new PlainSyntaxError(`Plain syntax error: ${syntaxErrorAt(i + 1, moduleName)}test section '***${heading}***' is not allowed in a module file.`);
      }
    }
  }
}

// plain:read-sections: extract section name from a `***section***` marker paragraph
export function sectionMarker(token: AnyNode): string | null {
  if (token.type !== "paragraph") return null;
  const children = token.children ?? [];
  if (children.length !== 1) return null;
  const em = children[0]!;
  if (em.type !== "emphasis") return null;
  const emChildren = em.children ?? [];
  if (emChildren.length !== 1) return null;
  const strong = emChildren[0]!;
  if (strong.type !== "strong") return null;
  const text = getRawText(strong).trim().toLowerCase();
  return text || null;
}

function tokenContentWithoutMarker(token: AnyNode): string {
  if (token.type === "list" && token.children?.length) {
    return (token.children[0]!.children ?? [])
      .map((c) => renderToMarkdown(c))
      .join("\n")
      .trim();
  }
  return renderToMarkdown(token);
}

// plain:read-sections: parse document blocks into sections and functional specs
export function readSections(plainSource: ParsedPlainSource, document: AnyNode, moduleName?: string | null): void {
  const children = document.children ?? [];
  let currentSection: string | null = null;
  const seenSections = new Set<string>();
  const funcs: Functionality[] = [];
  const seenIds = new Map<string, number>();
  let currentFunc: Functionality | null = null;

  const flushFunc = (): void => {
    if (currentFunc) {
      if (currentFunc.body.length === 0) {
        throw new PlainSyntaxError(
          `Plain syntax error: ${syntaxErrorAt(currentFunc.lineNumber, moduleName)}functional spec '# ${currentFunc.id}' has an empty body.`,
        );
      }
      funcs.push(currentFunc);
      currentFunc = null;
    }
  };

  for (const token of children) {
    if (token.type === "blockquote") {
      continue;
    }

    const marker = sectionMarker(token);
    if (marker !== null) {
      flushFunc();
      if (!RECOGNISED_SECTIONS.has(marker)) {
        const rawMarker = getRawText(token.children![0]!.children![0]!).trim();
        throw new PlainSyntaxError(
          `Plain syntax error: ${syntaxErrorAt(lineNumber(token), moduleName)}Invalid section heading (\`${rawMarker}\`). Allowed headings: ${DEFINITIONS}, ${IMPLEMENTATION_REQS}, ${TEST_REQS}, ${FUNCTIONAL_SPECS}`,
        );
      }
      if (seenSections.has(marker)) {
        throw new PlainSyntaxError(`Plain syntax error: ${syntaxErrorAt(lineNumber(token), moduleName)}duplicate section '***${marker}***'.`);
      }
      if (marker === DEFINITIONS && seenSections.size > 0) {
        throw new PlainSyntaxError(
          `Plain syntax error: ${syntaxErrorAt(lineNumber(token), moduleName)}'***${DEFINITIONS}***' must be the first section if present.`,
        );
      }
      seenSections.add(marker);
      currentSection = marker;
      if (marker !== FUNCTIONAL_SPECS && !(marker in plainSource)) {
        plainSource[marker] = { children: [] };
      }
      continue;
    }

    if (currentSection === null) {
      const tokenText = renderToMarkdown(token);
      throw new PlainSyntaxError(
        `Plain syntax error: ${syntaxErrorAt(lineNumber(token), moduleName)}unexpected content before any section (\`${tokenText}\`).`,
      );
    }

    if (currentSection === FUNCTIONAL_SPECS) {
      if (token.type === "heading" && token.depth === 1) {
        flushFunc();
        const id = getRawText(token).trim();
        if (!FUNC_ID_RE.test(id)) {
          throw new PlainSyntaxError(
            `Plain syntax error: ${syntaxErrorAt(lineNumber(token), moduleName)}Invalid func-id (\`${id}\`). A func-id is lowercase letters and digits, with single hyphens between them.`,
          );
        }
        const firstLine = seenIds.get(id);
        if (firstLine !== undefined) {
          throw new PlainSyntaxError(
            `Plain syntax error: ${syntaxErrorAt(lineNumber(token), moduleName)}duplicate functional spec id '${id}' (first defined at line ${firstLine}).`,
          );
        }
        seenIds.set(id, lineNumber(token));
        currentFunc = { id, lineNumber: lineNumber(token), body: [], linkedResources: [] };
      } else {
        if (!currentFunc) {
          const tokenText = tokenContentWithoutMarker(token);
          throw new PlainSyntaxError(
            `Plain syntax error: ${syntaxErrorAt(lineNumber(token), moduleName)}Content before the first \`# <func-id>\` heading in the ${FUNCTIONAL_SPECS} section (\`${tokenText}\`). ${OUTDATED_FUNCTIONALITY_SYNTAX_HINT}`,
          );
        }
        currentFunc.body.push(token);
      }
    } else {
      if (token.type !== "list") {
        const tokenText = renderToMarkdown(token);
        throw new PlainSyntaxError(
          `Plain syntax error: ${syntaxErrorAt(lineNumber(token), moduleName)}only list items are allowed under '***${currentSection}***' (\`${tokenText}\`).`,
        );
      }
      const sec = plainSource[currentSection] as Section;
      for (const item of token.children ?? []) {
        sec.children.push(item);
      }
    }
  }

  flushFunc();

  if (seenSections.has(FUNCTIONAL_SPECS) && funcs.length === 0) {
    throw new MissingFunctionalitiesError(`Module '${moduleName ?? "unknown"}' has a '${FUNCTIONAL_SPECS}' section with no functional specs.`);
  }

  plainSource[FUNCTIONAL_SPECS] = funcs;
}
