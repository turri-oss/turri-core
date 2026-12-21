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

export function normalizeLineEndings(plainSourceText: string): string {
  return plainSourceText.split("\r\n").join("\n").split("\r").join("\n");
}

/**
 * Frontmatter parsing strips leading blank lines, which would shift every reported
 * line number. Put them back so syntax errors point at the real line.
 */
export function restoreStrippedLines(plainSourceText: string, content: string): string {
  const strippedSource = plainSourceText.replace(/\s+$/, "");
  if (!content || !strippedSource.endsWith(content)) return content;

  const prefix = strippedSource.slice(0, strippedSource.length - content.length);
  const strippedLineCount = (prefix.match(/\n/g) ?? []).length;
  return "\n".repeat(strippedLineCount) + content;
}

function isBlank(value: unknown): boolean {
  return value === null || value === undefined || (typeof value === "string" && value.trim() === "");
}

function isPlainMapping(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** Format an invalid YAML value for parser diagnostics, matching Python's `repr` for frontmatter primitives. */
function formatEntryForError(entry: unknown): string {
  if (typeof entry === "string") return `'${entry}'`;
  if (typeof entry === "boolean") return entry ? "True" : "False";
  if (entry === null || entry === undefined) return "None";
  if (Array.isArray(entry)) return `[${entry.map(formatEntryForError).join(", ")}]`;
  if (isPlainMapping(entry)) {
    const pairs = Object.entries(entry).map(([k, v]) => `${formatEntryForError(k)}: ${formatEntryForError(v)}`);
    return `{${pairs.join(", ")}}`;
  }
  return String(entry);
}

/** Wrap single values in lists for module and concept keys. Reject blanks and entries of the wrong type. */
function normalizeListKeys(metadata: Record<string, unknown>, subject: string): void {
  for (const directive of [IMPORTS_DIRECTIVE, BASE_DIRECTIVE, EXPORTED_CONCEPTS_DIRECTIVE, REQUIRED_CONCEPTS_DIRECTIVE]) {
    if (!(directive in metadata)) continue;
    const isModuleKey = directive === IMPORTS_DIRECTIVE || directive === BASE_DIRECTIVE;
    if (isBlank(metadata[directive])) {
      const what = isModuleKey ? "module" : "concept";
      throw new PlainSyntaxError(`Plain syntax error: ${subject} has an empty \`${directive}:\`. List at least one ${what}, or remove the key.`);
    }
    if (isPlainMapping(metadata[directive])) {
      // A mapping is only valid as an entry of the list: YAML reads an unquoted `- :A:` as one.
      const example = isModuleKey ? "[module_name]" : '[":ConceptName:"]';
      throw new PlainSyntaxError(
        `Plain syntax error: ${subject} has a mapping under \`${directive}:\`. ` + `Expected a list, e.g. \`${directive}: ${example}\`.`,
      );
    }
    if (!Array.isArray(metadata[directive])) {
      metadata[directive] = [metadata[directive]];
    }
    for (const entry of metadata[directive] as unknown[]) {
      if (isBlank(entry)) {
        throw new PlainSyntaxError(`Plain syntax error: ${subject} lists an empty entry under \`${directive}:\`. Remove it, or fill it in.`);
      }
      // YAML reads an unquoted `- :A:` as a one-key mapping; an empty mapping names no concept.
      const isValid = typeof entry === "string" || (!isModuleKey && isPlainMapping(entry) && Object.keys(entry).length > 0);
      if (!isValid) {
        const expected = isModuleKey ? "a module name" : "a concept, e.g. :ConceptName:";
        throw new PlainSyntaxError(
          `Plain syntax error: ${subject} lists an invalid entry under \`${directive}:\` (\`${formatEntryForError(entry)}\`). ` + `Expected ${expected}.`,
        );
      }
    }
  }
}

export function readPlainSourceMetadata(plainSourceText: string, moduleName?: string | null): FrontmatterPost {
  // Read as Python's text mode reads a file: a file saved on Windows (CRLF) has the same front matter.
  plainSourceText = normalizeLineEndings(plainSourceText);
  let metadata: Record<string, unknown> = {};
  let content = plainSourceText;

  // python-frontmatter's boundary: a line of three or more dashes, the block between them possibly empty.
  const match = /^-{3,}[ \t]*\n(?:([\s\S]*?)\n)?-{3,}[ \t]*(?:\n|$)/.exec(plainSourceText);
  if (match) {
    try {
      // python-frontmatter yields {} when the block does not parse to a mapping,
      // so a malformed directive block is ignored rather than fatal.
      const block = match[1] ?? "";
      const loaded = block.trim() === "" ? {} : loadYaml(block);
      metadata = loaded !== null && typeof loaded === "object" && !Array.isArray(loaded) ? (loaded as Record<string, unknown>) : {};
    } catch (error) {
      throw new PlainSyntaxError(`Plain syntax error: Invalid frontmatter: ${error instanceof Error ? error.message : String(error)}`);
    }
    content = plainSourceText.slice(match[0].length);
  }
  content = content.trim();

  const subject = moduleName ? `Module '${moduleName}'` : "Module";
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
      throw new PlainSyntaxError(`Plain syntax error: ${subject} uses \`${outdatedDirective}:\`, an outdated format. ` + `Rename it to \`${directive}:\`.`);
    }
  }
  normalizeListKeys(metadata, subject);

  for (const directive of [EXPORTED_CONCEPTS_DIRECTIVE, REQUIRED_CONCEPTS_DIRECTIVE]) {
    if (!(directive in metadata)) continue;
    const prepared: string[] = [];
    for (const item of metadata[directive] as unknown[]) {
      if (isPlainMapping(item)) {
        for (const [k, v] of Object.entries(item)) {
          prepared.push(`- ${k}: ${v}`);
        }
      } else {
        prepared.push(`- ${String(item)}`);
      }
    }
    metadata[directive] = prepared;
  }

  return { metadata, content };
}
