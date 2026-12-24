import { readFileSync } from "node:fs";
import { DEFAULT_CONCEPT_DEFINITIONS, definitionText, extractConceptsFromDefinition } from "./concepts.ts";
import { getLoadedTemplates, resolveTemplateDirs } from "./files.ts";
import { BASE_DIRECTIVE, IMPORTS_DIRECTIVE, normalizeLineEndings, readPlainSourceMetadata, restoreStrippedLines } from "./frontmatter.ts";
import { renderPlainSource } from "./liquid.ts";
import { parseMarkdown, removeQuotes, renderToMarkdown, type AnyNode } from "./markdown.ts";
import { DEFINITIONS } from "./memento.ts";
import {
  exportedDefinitionsOf,
  getModuleNameFromFilename,
  modulePlainFile,
  parsePlainSource,
  readModulePlainSource,
  sharedPlainFileParse,
  type PlainFileParseResult,
} from "./parser.ts";
import { newPlainSource, readSections, sectionOf } from "./sections.ts";
import { loadFrontmatter } from "./test-plain-file.ts";

/** A concept a module can name, what it is, and the module that defines it - null for ***plain's own. */
export interface ModuleConcept {
  concept: string;
  /** The definition's text after its concepts: `is a person who signs up`. */
  definition: string;
  module: string | null;
}

export interface ReadModule {
  parsed?: PlainFileParseResult;
  definitions: Array<{
    node: AnyNode;
    module: string;
  }>;
}

// :Plain: func-id: inspect-concepts
export function attempt<T>(run: () => T): T | undefined {
  try {
    return run();
  } catch {
    return undefined;
  }
}

// :Plain: func-id: inspect-concepts
export function namesIn(value: unknown): string[] {
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed ? [trimmed] : [];
  }
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const item of value) {
    if (typeof item === "string" && item.trim() !== "") out.push(item.trim());
  }
  return out;
}

function readSourceText(moduleName: string, plainFile: string, templateDirs: string[]): string | undefined {
  return attempt(() => readFileSync(plainFile, "utf8")) ?? attempt(() => readModulePlainSource(moduleName, templateDirs));
}

function collectBaseExportDefinitions(baseModules: string[], templateDirs: string[], visited: Set<string>): Array<{ node: AnyNode; module: string }> {
  const out: Array<{ node: AnyNode; module: string }> = [];
  for (const base of baseModules) {
    if (visited.has(base)) continue;
    visited.add(base);
    const parsed = attempt(() => sharedPlainFileParse(base, templateDirs));
    if (!parsed) continue;
    for (const node of exportedDefinitionsOf(parsed)) {
      out.push({ node, module: parsed.importedFrom.get(node) ?? base });
    }
  }
  return out;
}

function recoverLocalSections(
  text: string,
  content: string,
  metadata: Record<string, unknown>,
  moduleName: string,
  templateDirs: string[],
): PlainFileParseResult | undefined {
  const restored = restoreStrippedLines(text, content);
  const expanded =
    attempt(() => {
      const [, loaded] = getLoadedTemplates(templateDirs, normalizeLineEndings(text), moduleName);
      return renderPlainSource(restored, loaded, {});
    }) ?? restored;
  const doc = attempt(() => parseMarkdown(expanded));
  if (!doc) return undefined;
  removeQuotes(doc);
  const plainSource = newPlainSource();
  const ok = attempt(() => {
    readSections(plainSource, doc, moduleName);
    return true;
  });
  if (!ok) return undefined;
  return {
    plainSource,
    plainSourceObj: { metadata, content },
    baseModules: namesIn(metadata[BASE_DIRECTIVE]),
    requiredConcepts: [],
    importedFrom: new Map(),
  };
}

function readModuleWithVisited(moduleName: string, plainFile: string, templateDirs: string[], visited: Set<string>): ReadModule {
  const text = readSourceText(moduleName, plainFile, templateDirs);
  if (text === undefined) return { definitions: [] };

  const full = attempt(() => parsePlainSource(text, {}, templateDirs, [], [moduleName], moduleName));
  if (full) {
    const definitions: Array<{ node: AnyNode; module: string }> = [];
    for (const node of sectionOf(full.plainSource, DEFINITIONS)?.children ?? []) {
      definitions.push({ node, module: full.importedFrom.get(node) ?? moduleName });
    }
    definitions.push(...collectBaseExportDefinitions(full.baseModules, templateDirs, new Set(visited)));
    return { parsed: full, definitions };
  }

  const metaPost = attempt(() => readPlainSourceMetadata(text, moduleName)) ?? attempt(() => loadFrontmatter(text));
  if (!metaPost) return { definitions: [] };

  const definitions: Array<{ node: AnyNode; module: string }> = [];
  for (const imp of namesIn(metaPost.metadata[IMPORTS_DIRECTIVE])) {
    if (visited.has(imp)) continue;
    visited.add(imp);
    const impFile = attempt(() => modulePlainFile(imp, templateDirs));
    if (!impFile) continue;
    const impRead = readModuleWithVisited(imp, impFile, templateDirs, visited);
    definitions.push(...impRead.definitions);
  }

  const localParsed = recoverLocalSections(text, metaPost.content, metaPost.metadata, moduleName, templateDirs);
  if (localParsed) {
    for (const node of sectionOf(localParsed.plainSource, DEFINITIONS)?.children ?? []) {
      definitions.push({ node, module: moduleName });
    }
  }

  definitions.push(...collectBaseExportDefinitions(namesIn(metaPost.metadata[BASE_DIRECTIVE]), templateDirs, new Set(visited)));
  return { parsed: localParsed, definitions };
}

// :Plain: func-id: inspect-concepts
export function readModule(moduleName: string, plainFile: string, templateDirs: string[]): ReadModule {
  return readModuleWithVisited(moduleName, plainFile, templateDirs, new Set([moduleName]));
}

// :Plain: defaults: templateDirs=resolveTemplateDirs(plainFile); func-id: inspect-concepts
/**
 * Every concept a module can name: its own definitions, those its imports bring, those its base modules export,
 * and ***plain's own - read as the parser reads them. A module that does not parse gives what can be read of it.
 */
export function conceptsOf(plainFile: string, templateDirs: string[] = resolveTemplateDirs(plainFile)): ModuleConcept[] {
  const moduleName = getModuleNameFromFilename(plainFile);
  const { definitions } = readModule(moduleName, plainFile, templateDirs);
  const results: ModuleConcept[] = [];
  const seen = new Set<string>();

  for (const { node, module } of definitions) {
    const markdown = renderToMarkdown(node).trim();
    const [concepts] = extractConceptsFromDefinition(markdown);
    const body = definitionText(markdown);
    for (const concept of concepts) {
      const key = `${concept}\0${module}`;
      if (seen.has(key)) continue;
      seen.add(key);
      results.push({ concept, definition: body, module });
    }
  }

  for (const [concept, definition] of Object.entries(DEFAULT_CONCEPT_DEFINITIONS)) {
    results.push({ concept, definition, module: null });
  }
  return results;
}
