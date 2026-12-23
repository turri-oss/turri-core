/**
 * YAML frontmatter parsing and directive normalisation for `.plain` files.
 * Implements `plain:read-directives`.
 */

import { load as yamlLoad } from "js-yaml";
import { PlainSyntaxError } from "./errors.ts";

// plain:read-directives: frontmatter directive names and constants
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

// plain:read-directives: normalise CRLF and CR line endings to LF
export function normalizeLineEndings(plainSourceText: string): string {
  return plainSourceText.replace(/\r\n|\r/g, "\n");
}

function splitFrontmatter(text: string): { yamlText: string | null; body: string } {
  const match = /^---[ \t]*\n([\s\S]*?)^---[ \t]*(?:\n|$)/m.exec(text);
  if (!match || match.index !== 0) {
    return { yamlText: null, body: text };
  }
  const yamlText = match[1] ?? "";
  const body = text.slice(match[0].length);
  return { yamlText, body };
}

function parseFrontmatterYaml(yamlText: string | null): Record<string, unknown> {
  if (yamlText === null) {
    return {};
  }
  let loaded: unknown;
  try {
    loaded = yamlLoad(yamlText);
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    throw new PlainSyntaxError(`Plain syntax error: Invalid frontmatter: ${msg}`);
  }
  if (loaded === null || loaded === undefined || typeof loaded !== "object" || Array.isArray(loaded)) {
    return {};
  }
  return { ...(loaded as Record<string, unknown>) };
}

// plain:read-directives: restore as many leading newlines as the stripped prefix contained
export function restoreStrippedLines(plainSourceText: string, content: string): string {
  const normalized = normalizeLineEndings(plainSourceText);
  const { body } = splitFrontmatter(normalized);
  const strippedPrefix = normalized.slice(0, normalized.length - body.length);
  let newlineCount = 0;
  for (let i = 0; i < strippedPrefix.length; i++) {
    if (strippedPrefix[i] === "\n") {
      newlineCount++;
    }
  }
  return "\n".repeat(newlineCount) + content;
}

function formatEntryForError(entry: unknown): string {
  if (entry === null || entry === undefined) return "None";
  if (entry === true) return "True";
  if (entry === false) return "False";
  if (typeof entry === "string") return JSON.stringify(entry);
  return String(entry);
}

function subjectFor(moduleName?: string | null): string {
  return moduleName ? `Module '${moduleName}'` : "The frontmatter";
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
      throw new PlainSyntaxError(`Plain syntax error: ${subject} uses outdated \`${outdatedDirective}:\`. ` + `Rename it to \`${directive}:\`.`);
    }
  }
}

function normalizeModuleEntry(entry: unknown, directive: string, subject: string): string {
  if (typeof entry !== "string") {
    throw new PlainSyntaxError(
      `Plain syntax error: ${subject} lists an invalid entry under \`${directive}:\` (\`${formatEntryForError(entry)}\`). Expected a string.`,
    );
  }
  const trimmed = entry.trim();
  if (!trimmed) {
    throw new PlainSyntaxError(`Plain syntax error: ${subject} lists an empty entry under \`${directive}:\`. Remove it, or fill it in.`);
  }
  return trimmed;
}

function normalizeModuleListDirective(metadata: Record<string, unknown>, directive: string, subject: string): void {
  if (!(directive in metadata)) return;
  const raw = metadata[directive];
  const what = directive === BASE_DIRECTIVE ? "base module" : "imported module";
  const example = directive === BASE_DIRECTIVE ? "common" : "[common]";

  if (raw === null || raw === undefined) {
    throw new PlainSyntaxError(`Plain syntax error: ${subject} has an empty \`${directive}:\`. List at least one ${what}, or remove the key.`);
  }
  if (typeof raw === "string") {
    metadata[directive] = [normalizeModuleEntry(raw, directive, subject)];
    return;
  }
  if (Array.isArray(raw)) {
    metadata[directive] = raw.map((entry) => normalizeModuleEntry(entry, directive, subject));
    return;
  }
  if (typeof raw === "object") {
    throw new PlainSyntaxError(`Plain syntax error: ${subject} has a mapping under \`${directive}:\`. Expected a list, e.g. \`${directive}: ${example}\`.`);
  }
  throw new PlainSyntaxError(
    `Plain syntax error: ${subject} lists an invalid entry under \`${directive}:\` (\`${formatEntryForError(raw)}\`). Expected a string or list.`,
  );
}

function normalizeConceptEntry(entry: unknown, directive: string, subject: string): string {
  if (typeof entry === "string") {
    const trimmed = entry.trim();
    if (!trimmed) {
      throw new PlainSyntaxError(`Plain syntax error: ${subject} lists an empty entry under \`${directive}:\`. Remove it, or fill it in.`);
    }
    return `- ${trimmed}`;
  }
  if (entry !== null && typeof entry === "object" && !Array.isArray(entry)) {
    const keys = Object.keys(entry);
    if (keys.length === 0) {
      throw new PlainSyntaxError(`Plain syntax error: ${subject} lists an empty entry under \`${directive}:\`. Remove it, or fill it in.`);
    }
    const lines: string[] = [];
    for (const [k, v] of Object.entries(entry as Record<string, unknown>)) {
      const valStr = v === null ? "null" : String(v);
      lines.push(`- ${k}: ${valStr}`);
    }
    return lines.join("\n");
  }
  throw new PlainSyntaxError(
    `Plain syntax error: ${subject} lists an invalid entry under \`${directive}:\` (\`${formatEntryForError(entry)}\`). Expected a string or mapping.`,
  );
}

function normalizeConceptListDirective(metadata: Record<string, unknown>, directive: string, subject: string): void {
  if (!(directive in metadata)) return;
  const raw = metadata[directive];
  const what = "concept";
  const example = "[concept]";

  if (raw === null || raw === undefined) {
    throw new PlainSyntaxError(`Plain syntax error: ${subject} has an empty \`${directive}:\`. List at least one ${what}, or remove the key.`);
  }
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) {
      throw new PlainSyntaxError(`Plain syntax error: ${subject} lists an empty entry under \`${directive}:\`. Remove it, or fill it in.`);
    }
    metadata[directive] = [`- ${trimmed}`];
    return;
  }
  if (Array.isArray(raw)) {
    const result: string[] = [];
    for (const entry of raw) {
      result.push(normalizeConceptEntry(entry, directive, subject));
    }
    metadata[directive] = result;
    return;
  }
  if (typeof raw === "object") {
    throw new PlainSyntaxError(
      `Plain syntax error: ${subject} has a mapping under \`${directive}:\`. ` + `Expected a list, e.g. \`${directive}: ${example}\`.`,
    );
  }
  throw new PlainSyntaxError(
    `Plain syntax error: ${subject} lists an invalid entry under \`${directive}:\` (\`${formatEntryForError(raw)}\`). Expected a string or list.`,
  );
}

// plain:read-directives: parse frontmatter metadata and return trimmed body
export function readPlainSourceMetadata(plainSourceText: string, moduleName?: string | null): FrontmatterPost {
  const normalized = normalizeLineEndings(plainSourceText);
  const { yamlText, body } = splitFrontmatter(normalized);
  const metadata = parseFrontmatterYaml(yamlText);
  const subject = subjectFor(moduleName);

  checkOutdatedDirectives(metadata, subject);
  normalizeModuleListDirective(metadata, IMPORTS_DIRECTIVE, subject);
  normalizeModuleListDirective(metadata, BASE_DIRECTIVE, subject);
  normalizeConceptListDirective(metadata, EXPORTED_CONCEPTS_DIRECTIVE, subject);
  normalizeConceptListDirective(metadata, REQUIRED_CONCEPTS_DIRECTIVE, subject);

  return { metadata, content: body.trim() };
}
