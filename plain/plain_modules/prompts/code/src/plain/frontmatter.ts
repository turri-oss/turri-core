// Frontmatter parsing and directive normalisation for plain modules.
import { load as loadYaml } from "js-yaml";
import { PlainSyntaxError } from "./errors.ts";

export const BASE_DIRECTIVE = "base";
export const IMPORTS_DIRECTIVE = "imports";
export const REQUIRED_CONCEPTS_DIRECTIVE = "required_concepts";
export const EXPORTED_CONCEPTS_DIRECTIVE = "exported_concepts";

export const OUTDATED_DIRECTIVES: Readonly<Record<string, string>> = {
  requires: BASE_DIRECTIVE,
  import: IMPORTS_DIRECTIVE,
};

export const OUTDATED_FUNCTIONALITY_SYNTAX_HINT = "A functionality is a `# <func-id>` heading followed by its body; the previous syntax is not supported.";

export const PLAIN_SOURCE_FILE_EXTENSION = ".plain";

export interface FrontmatterPost {
  metadata: Record<string, unknown>;
  content: string;
}

const FRONTMATTER_BLOCK = /^-{3,}[ \t]*\n(?:([\s\S]*?)\n)?-{3,}[ \t]*(?:\n|$)/;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function formatEntryForError(entry: unknown): string {
  if (entry === null || entry === undefined) return "None";
  if (typeof entry === "boolean") return entry ? "True" : "False";
  if (typeof entry === "string") return `'${entry}'`;
  if (Array.isArray(entry)) return `[${entry.map(formatEntryForError).join(", ")}]`;
  if (isPlainObject(entry)) {
    const pairs = Object.entries(entry).map(([k, v]) => `${formatEntryForError(k)}: ${formatEntryForError(v)}`);
    return `{${pairs.join(", ")}}`;
  }
  return String(entry);
}

export function normalizeLineEndings(plainSourceText: string): string {
  return plainSourceText.replace(/\r\n?/g, "\n");
}

export function restoreStrippedLines(plainSourceText: string, content: string): string {
  if (!content) return content;
  const normalized = normalizeLineEndings(plainSourceText);
  const match = FRONTMATTER_BLOCK.exec(normalized);
  const bodyStart = match ? match[0].length : 0;
  let index = normalized.indexOf(content, bodyStart);
  if (index === -1) index = normalized.indexOf(content);
  if (index === -1) return content;
  const prefix = normalized.slice(0, index);
  const newlines = (prefix.match(/\n/g) ?? []).length;
  return "\n".repeat(newlines) + content;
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

interface DirectiveSpec {
  directive: string;
  what: string;
  example: string;
  expected: string;
  isConcept: boolean;
}

const DIRECTIVE_SPECS: DirectiveSpec[] = [
  { directive: IMPORTS_DIRECTIVE, what: "module", example: "[module_name]", expected: "a module name", isConcept: false },
  { directive: BASE_DIRECTIVE, what: "module", example: "[module_name]", expected: "a module name", isConcept: false },
  { directive: EXPORTED_CONCEPTS_DIRECTIVE, what: "concept", example: '[":ConceptName:"]', expected: "a concept, e.g. :ConceptName:", isConcept: true },
  { directive: REQUIRED_CONCEPTS_DIRECTIVE, what: "concept", example: '[":ConceptName:"]', expected: "a concept, e.g. :ConceptName:", isConcept: true },
];

function normalizeListEntry(entry: unknown, spec: DirectiveSpec, subject: string): string[] {
  if (entry === null || entry === undefined || (typeof entry === "string" && entry.trim() === "")) {
    throw new PlainSyntaxError(`Plain syntax error: ${subject} lists an empty entry under \`${spec.directive}:\`. Remove it, or fill it in.`);
  }
  if (typeof entry === "string") {
    return [spec.isConcept ? `- ${entry}` : entry];
  }
  if (spec.isConcept && isPlainObject(entry)) {
    const entries = Object.entries(entry);
    if (entries.length > 0) {
      return entries.map(([k, v]) => `- ${k}: ${String(v)}`);
    }
  }
  throw new PlainSyntaxError(
    `Plain syntax error: ${subject} lists an invalid entry under \`${spec.directive}:\` (\`${formatEntryForError(entry)}\`). Expected ${spec.expected}.`,
  );
}

function normalizeDirective(metadata: Record<string, unknown>, spec: DirectiveSpec, subject: string): void {
  if (!(spec.directive in metadata)) return;
  const raw = metadata[spec.directive];

  if (raw === null || raw === undefined || (typeof raw === "string" && raw.trim() === "")) {
    throw new PlainSyntaxError(`Plain syntax error: ${subject} has an empty \`${spec.directive}:\`. List at least one ${spec.what}, or remove the key.`);
  }
  if (typeof raw === "string") {
    metadata[spec.directive] = [spec.isConcept ? `- ${raw}` : raw];
    return;
  }
  if (Array.isArray(raw)) {
    const normalized: string[] = [];
    for (const entry of raw) normalized.push(...normalizeListEntry(entry, spec, subject));
    metadata[spec.directive] = normalized;
    return;
  }
  if (isPlainObject(raw)) {
    throw new PlainSyntaxError(
      `Plain syntax error: ${subject} has a mapping under \`${spec.directive}:\`. Expected a list, e.g. \`${spec.directive}: ${spec.example}\`.`,
    );
  }
  throw new PlainSyntaxError(
    `Plain syntax error: ${subject} lists an invalid entry under \`${spec.directive}:\` (\`${formatEntryForError(raw)}\`). Expected ${spec.expected}.`,
  );
}

function parseYamlFrontmatter(yamlText: string): Record<string, unknown> {
  let loaded: unknown;
  try {
    loaded = loadYaml(yamlText);
  } catch (error) {
    throw new PlainSyntaxError(`Plain syntax error: Invalid frontmatter: ${error instanceof Error ? error.message : String(error)}`);
  }
  return isPlainObject(loaded) ? { ...loaded } : {};
}

export function readPlainSourceMetadata(plainSourceText: string, moduleName?: string | null): FrontmatterPost {
  const normalized = normalizeLineEndings(plainSourceText);
  const match = FRONTMATTER_BLOCK.exec(normalized);
  const metadata = match ? parseYamlFrontmatter(match[1] ?? "") : {};
  const content = match ? normalized.slice(match[0].length).trim() : normalized.trim();
  const subject = moduleName ? `Module '${moduleName}'` : "This module";

  checkOutdatedDirectives(metadata, subject);
  for (const spec of DIRECTIVE_SPECS) {
    normalizeDirective(metadata, spec, subject);
  }
  return { metadata, content };
}
