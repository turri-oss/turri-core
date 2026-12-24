import { load as loadYaml } from "js-yaml";
import { PlainSyntaxError } from "./errors.ts";

// :Plain: func-id: read-directives
export const BASE_DIRECTIVE = "base";
// :Plain: func-id: read-directives
export const IMPORTS_DIRECTIVE = "imports";
// :Plain: func-id: read-directives
export const REQUIRED_CONCEPTS_DIRECTIVE = "required_concepts";
// :Plain: func-id: read-directives
export const EXPORTED_CONCEPTS_DIRECTIVE = "exported_concepts";
// :Plain: func-id: read-directives
export const OUTDATED_DIRECTIVES: Readonly<Record<string, string>> = {
  requires: BASE_DIRECTIVE,
  import: IMPORTS_DIRECTIVE,
};
// :Plain: func-id: read-directives
export const OUTDATED_FUNCTIONALITY_SYNTAX_HINT = "A functionality is a `# <func-id>` heading followed by its body; the previous syntax is not supported.";
// :Plain: func-id: read-directives
export const PLAIN_SOURCE_FILE_EXTENSION = ".plain";

export interface FrontmatterPost {
  metadata: Record<string, unknown>;
  content: string;
}

const FRONTMATTER_BLOCK = /^-{3,}[ \t]*\n(?:([\s\S]*?)\n)?-{3,}[ \t]*(?:\n|$)/;
const MODULE_DIRECTIVES = [IMPORTS_DIRECTIVE, BASE_DIRECTIVE] as const;
const CONCEPT_DIRECTIVES = [EXPORTED_CONCEPTS_DIRECTIVE, REQUIRED_CONCEPTS_DIRECTIVE] as const;

// :Plain: func-id: read-directives
export function normalizeLineEndings(plainSourceText: string): string {
  return plainSourceText.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
}

// :Plain: func-id: read-directives
export function restoreStrippedLines(plainSourceText: string, content: string): string {
  const normalized = normalizeLineEndings(plainSourceText);
  const match = FRONTMATTER_BLOCK.exec(normalized);
  const afterFrontmatter = match ? normalized.slice(match[0].length) : normalized;
  const leadingSpaces = afterFrontmatter.length - afterFrontmatter.trimStart().length;
  const strippedPrefix = normalized.slice(0, (match ? match[0].length : 0) + leadingSpaces);
  const lineBreaks = (strippedPrefix.match(/\n/g) ?? []).length;
  return "\n".repeat(lineBreaks) + content;
}

function formatEntryForError(entry: unknown): string {
  if (entry === null || entry === undefined) return "None";
  if (entry === true) return "True";
  if (entry === false) return "False";
  if (typeof entry === "string") return `'${entry}'`;
  if (Array.isArray(entry)) return `[${entry.map(formatEntryForError).join(", ")}]`;
  if (typeof entry === "object") {
    const pairs = Object.entries(entry as Record<string, unknown>).map(([k, v]) => `${formatEntryForError(k)}: ${formatEntryForError(v)}`);
    return `{${pairs.join(", ")}}`;
  }
  return String(entry);
}

function checkOutdatedDirectives(metadata: Record<string, unknown>, subject: string): void {
  for (const [outdatedDirective, directive] of Object.entries(OUTDATED_DIRECTIVES)) {
    if (outdatedDirective in metadata && directive in metadata) {
      throw new PlainSyntaxError(
        `Plain syntax error: ${subject} declares both \`${outdatedDirective}:\` and \`${directive}:\`. ` +
          `Merge the entries into \`${directive}:\` and remove the outdated \`${outdatedDirective}:\` key.`,
      );
    }
  }
  for (const [outdatedDirective, directive] of Object.entries(OUTDATED_DIRECTIVES)) {
    if (outdatedDirective in metadata) {
      throw new PlainSyntaxError(`Plain syntax error: ${subject} uses \`${outdatedDirective}:\`, an outdated format. Rename it to \`${directive}:\`.`);
    }
  }
}

function isPlainMapping(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizeDirectiveItem(entry: unknown, directive: string, subject: string, isConcept: boolean): string[] {
  const expected = isConcept ? "a concept, e.g. :ConceptName:" : "a module name";
  if (entry === null || entry === undefined || (typeof entry === "string" && entry.trim() === "")) {
    throw new PlainSyntaxError(`Plain syntax error: ${subject} lists an empty entry under \`${directive}:\`. Remove it, or fill it in.`);
  }
  if (typeof entry === "string") {
    const value = entry.trim();
    return [isConcept ? `- ${value}` : value];
  }
  if (isConcept && isPlainMapping(entry)) {
    const pairs = Object.entries(entry);
    if (pairs.length > 0) {
      return pairs.map(([k, v]) => `- ${k}: ${v}`);
    }
  }
  throw new PlainSyntaxError(
    `Plain syntax error: ${subject} lists an invalid entry under \`${directive}:\` (\`${formatEntryForError(entry)}\`). Expected ${expected}.`,
  );
}

function normalizeDirective(metadata: Record<string, unknown>, directive: string, subject: string, isConcept: boolean): void {
  if (!(directive in metadata)) return;
  const raw = metadata[directive];
  const what = isConcept ? "concept" : "module";
  const example = isConcept ? '[":ConceptName:"]' : "[module_name]";
  const expected = isConcept ? "a concept, e.g. :ConceptName:" : "a module name";

  if (raw === null || raw === undefined || (typeof raw === "string" && raw.trim() === "")) {
    throw new PlainSyntaxError(`Plain syntax error: ${subject} has an empty \`${directive}:\`. List at least one ${what}, or remove the key.`);
  }
  if (typeof raw === "string") {
    const value = raw.trim();
    metadata[directive] = [isConcept ? `- ${value}` : value];
    return;
  }
  if (Array.isArray(raw)) {
    const result: string[] = [];
    for (const entry of raw) {
      result.push(...normalizeDirectiveItem(entry, directive, subject, isConcept));
    }
    metadata[directive] = result;
    return;
  }
  if (isPlainMapping(raw)) {
    throw new PlainSyntaxError(`Plain syntax error: ${subject} has a mapping under \`${directive}:\`. Expected a list, e.g. \`${directive}: ${example}\`.`);
  }
  throw new PlainSyntaxError(
    `Plain syntax error: ${subject} lists an invalid entry under \`${directive}:\` (\`${formatEntryForError(raw)}\`). Expected ${expected}.`,
  );
}

function extractRawFrontmatter(normalized: string): FrontmatterPost {
  const match = FRONTMATTER_BLOCK.exec(normalized);
  if (!match) return { metadata: {}, content: normalized.trim() };
  const yamlText = match[1] ?? "";
  const content = normalized.slice(match[0].length).trim();
  if (yamlText.trim() === "") return { metadata: {}, content };
  let parsed: unknown;
  try {
    parsed = loadYaml(yamlText);
  } catch (error) {
    throw new PlainSyntaxError(`Plain syntax error: Invalid frontmatter: ${error instanceof Error ? error.message : String(error)}`);
  }
  const metadata = isPlainMapping(parsed) ? { ...parsed } : {};
  return { metadata, content };
}

// :Plain: func-id: read-directives
export function readPlainSourceMetadata(plainSourceText: string, moduleName?: string | null): FrontmatterPost {
  const normalized = normalizeLineEndings(plainSourceText);
  const post = extractRawFrontmatter(normalized);
  const subject = moduleName ? `Module '${moduleName}'` : "Plain file";

  checkOutdatedDirectives(post.metadata, subject);
  for (const directive of MODULE_DIRECTIVES) normalizeDirective(post.metadata, directive, subject, false);
  for (const directive of CONCEPT_DIRECTIVES) normalizeDirective(post.metadata, directive, subject, true);
  return post;
}
