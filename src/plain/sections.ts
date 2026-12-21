import { PlainSyntaxError } from "./errors.ts";
import { type AnyNode, type LinkedResource, type Section, getRawText, lineNumber } from "./markdown.ts";
import {
  FUNCTIONAL_REQUIREMENTS,
  DEFINITIONS,
  NON_FUNCTIONAL_REQUIREMENTS,
  TEST_REQUIREMENTS,
  CONFORMANCE_TEST_HEADING,
  ACCEPTANCE_TEST_HEADING,
  isSemanticId,
  ALLOWED_SPECIFICATION_HEADINGS,
} from "./spec.ts";
import { OUTDATED_FUNCTIONALITY_SYNTAX_HINT } from "./frontmatter.ts";

/** A functional spec as it is read: its func-id and the blocks of its body. */
export interface Functionality {
  id: string;
  lineNumber: number;
  /** Every block after its heading, up to the next heading or section marker, in source order. */
  body: AnyNode[];
  linkedResources: LinkedResource[];
}

/**
 * definitions / implementation reqs / test reqs always exist as keys, each a section of list items; functional specs
 * does not, and is a list of functional specs when it does.
 */
export type ParsedPlainSource = Record<string, Section | Functionality[] | null | undefined>;

/** A list section of a parsed module. */
export function sectionOf(plainSource: ParsedPlainSource, heading: string): Section | null | undefined {
  return plainSource[heading] as Section | null | undefined;
}

/** The functional specs of a parsed module, none when it has no section for them. */
export function functionalitiesOf(plainSource: ParsedPlainSource): Functionality[] {
  return (plainSource[FUNCTIONAL_REQUIREMENTS] as Functionality[] | null | undefined) ?? [];
}

export function newPlainSource(): ParsedPlainSource {
  return {
    [DEFINITIONS]: null,
    [NON_FUNCTIONAL_REQUIREMENTS]: null,
    [TEST_REQUIREMENTS]: null,
  };
}

/** Whether the module declares a ***functional specs*** section (even if it is empty). */
export function hasFunctionalSpecsSection(plainSource: ParsedPlainSource): boolean {
  return FUNCTIONAL_REQUIREMENTS in plainSource;
}

/** Number of functionalities under ***functional specs*** (0 if absent or empty). */
export function countFunctionalities(plainSource: ParsedPlainSource): number {
  return functionalitiesOf(plainSource).length;
}

export function validateFunctionalitiesHaveImplementationReqs(plainSource: ParsedPlainSource, moduleName: string, hasBase = false): void {
  const implementationReqs = sectionOf(plainSource, NON_FUNCTIONAL_REQUIREMENTS);
  const hasImplementationReqs = Boolean(implementationReqs && implementationReqs.children.length > 0);

  if (hasImplementationReqs) return;

  let message =
    `Plain syntax error: Module '${moduleName}' defines functionalities but specifies no ` +
    `${NON_FUNCTIONAL_REQUIREMENTS}. At least one implementation req is required.`;
  if (hasBase) {
    message += " Implementation reqs are not inherited from base modules — " + "add them to this module, or list a module that provides them under 'imports'.";
  }
  throw new PlainSyntaxError(message);
}

/** `Syntax error at line N in module 'm'`, without the parts that are not known. */
export function syntaxErrorAt(line: number | null | undefined, moduleName: string | null | undefined): string {
  let where = "Syntax error";
  if (line !== null && line !== undefined) where += ` at line ${line}`;
  if (moduleName) where += ` in module '${moduleName}'`;
  return where;
}

export const TEST_PLAIN_FILE_SECTION_HEADINGS = [CONFORMANCE_TEST_HEADING, ACCEPTANCE_TEST_HEADING];

/** Throw when a `***conformance tests***` or `***acceptance tests***` marker is anywhere in a spec plain file. */
export function checkNoTestSections(plainSourceFullText: string, moduleName?: string | null): void {
  plainSourceFullText.split("\n").forEach((line, index) => {
    for (const heading of TEST_PLAIN_FILE_SECTION_HEADINGS) {
      if (line.trim() === `***${heading}***`) {
        throw new PlainSyntaxError(
          `Plain syntax error: ${syntaxErrorAt(index + 1, moduleName)}: The \`${heading}\` section is not ` +
            "allowed in a spec plain file; test scenarios live in test plain files.",
        );
      }
    }
  });
}

/** The name in a `***name***` paragraph, or null when the paragraph is not a section marker. */
export function sectionMarker(token: AnyNode): string | null {
  const paragraphChildren = token.children ?? [];
  if (paragraphChildren.length !== 1 || paragraphChildren[0]!.type !== "emphasis") return null;
  const emphasisChildren = paragraphChildren[0]!.children ?? [];
  if (emphasisChildren.length !== 1 || emphasisChildren[0]!.type !== "strong") return null;
  return String((emphasisChildren[0]!.children ?? [])[0]?.value ?? "");
}

/** Whether a block is an ATX heading - `# text` - as mistletoe's `Heading`; a setext one is not. */
function isAtxHeading(token: AnyNode): boolean {
  return token.type === "heading" && token.sourceLine === undefined;
}

/**
 * Add the sections of the rendered spec plain file to `plainSource`.
 *
 * A list section holds a section whose children are its list items; `functional specs` holds a list of
 * functionalities, one per `# <func-id>` heading, each with every block up to the next heading or section marker.
 * Throw on the first structural error.
 */
export function readSections(plainSource: ParsedPlainSource, document: AnyNode, moduleName?: string | null): void {
  let currentSpecificationHeading: string | null = null;
  let currentFunctionality: Functionality | null = null;
  const processedSpecificationHeadings = new Set<string>();
  // Func-id to the line of its heading.
  const functionalityLines = new Map<string, number>();

  const closeFunctionality = () => {
    if (currentFunctionality !== null && currentFunctionality.body.length === 0) {
      throw new PlainSyntaxError(
        `Plain syntax error: ${syntaxErrorAt(currentFunctionality.lineNumber, moduleName)}: ` + `Functionality \`${currentFunctionality.id}\` has no body.`,
      );
    }
  };

  for (const token of document.children ?? []) {
    const tokenText = getRawText(token).trim();
    const where = syntaxErrorAt(lineNumber(token), moduleName);
    const inFunctionalSpecs = currentSpecificationHeading === FUNCTIONAL_REQUIREMENTS;
    if (isAtxHeading(token)) {
      if (!inFunctionalSpecs) {
        throw new PlainSyntaxError(
          `Plain syntax error: ${where}: A \`# <func-id>\` heading is allowed only in the ` + `${FUNCTIONAL_REQUIREMENTS} section (\`${tokenText}\`).`,
        );
      }
      if (token.depth !== 1) {
        throw new PlainSyntaxError(
          `Plain syntax error: ${where}: Invalid heading level ${token.depth as number} (\`${tokenText}\`). ` + "A functionality heading is `# <func-id>`.",
        );
      }
      if (!isSemanticId(tokenText)) {
        throw new PlainSyntaxError(
          `Plain syntax error: ${where}: Invalid func-id (\`${tokenText}\`). A func-id is lowercase letters ` + "and digits, with single hyphens between them.",
        );
      }
      if (functionalityLines.has(tokenText)) {
        throw new PlainSyntaxError(
          `Plain syntax error: ${where}: Duplicate func-id \`${tokenText}\`; it is first used at line ` + `${functionalityLines.get(tokenText)}.`,
        );
      }
      closeFunctionality();
      functionalityLines.set(tokenText, lineNumber(token));
      currentFunctionality = { id: tokenText, lineNumber: lineNumber(token), body: [], linkedResources: [] };
      functionalitiesOf(plainSource).push(currentFunctionality);
    } else if (token.type === "paragraph") {
      const specificationHeading = sectionMarker(token);
      if (specificationHeading === null) {
        if (!inFunctionalSpecs) {
          throw new PlainSyntaxError(`Plain syntax error: ${where}: Invalid specification (\`${tokenText}\`)`);
        }
        if (currentFunctionality === null) {
          throw new PlainSyntaxError(
            `Plain syntax error: ${where}: Content before the first \`# <func-id>\` heading in the ` +
              `${FUNCTIONAL_REQUIREMENTS} section (\`${tokenText}\`). ${OUTDATED_FUNCTIONALITY_SYNTAX_HINT}`,
          );
        }
        currentFunctionality.body.push(token);
        continue;
      }

      if (!ALLOWED_SPECIFICATION_HEADINGS.includes(specificationHeading)) {
        throw new PlainSyntaxError(
          `Plain syntax error: ${where}: Invalid specification heading (\`${specificationHeading}\`). ` +
            `Allowed headings: ${ALLOWED_SPECIFICATION_HEADINGS.join(", ")}`,
        );
      }

      if (processedSpecificationHeadings.has(specificationHeading)) {
        throw new PlainSyntaxError(`Plain syntax error: ${where}: Duplicate specification heading (\`${specificationHeading}\`)`);
      }

      if (specificationHeading === DEFINITIONS && currentSpecificationHeading !== null) {
        throw new PlainSyntaxError(
          `Plain syntax error: ${where}: Definitions specification must be the first specification in ` + `the section (\`${tokenText}\`)`,
        );
      }

      closeFunctionality();
      currentFunctionality = null;
      currentSpecificationHeading = specificationHeading;
      if (specificationHeading === FUNCTIONAL_REQUIREMENTS) {
        plainSource[specificationHeading] = [];
      } else if (plainSource[specificationHeading] == null) {
        plainSource[specificationHeading] = { children: [] };
      }

      processedSpecificationHeadings.add(specificationHeading);
    } else if (token.type === "list" && !inFunctionalSpecs) {
      if (currentSpecificationHeading === null) {
        throw new PlainSyntaxError(`Plain syntax error: ${where}: Missing specification heading (\`${tokenText}\`)`);
      }
      sectionOf(plainSource, currentSpecificationHeading)!.children.push(...(token.children ?? []));
    } else if (inFunctionalSpecs) {
      // The body of a functionality is free text: a list at any indentation, a code block, or any other block.
      if (currentFunctionality === null) {
        throw new PlainSyntaxError(
          `Plain syntax error: ${where}: Content before the first \`# <func-id>\` heading in the ` +
            `${FUNCTIONAL_REQUIREMENTS} section (\`${tokenText}\`). ${OUTDATED_FUNCTIONALITY_SYNTAX_HINT}`,
        );
      }
      currentFunctionality.body.push(token);
    } else {
      throw new PlainSyntaxError(`Plain syntax error: ${where}: Invalid source structure (\`${tokenText}\`)`);
    }
  }

  closeFunctionality();
}
