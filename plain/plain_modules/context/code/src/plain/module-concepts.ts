// Tolerant module and concept inspection with recovery on broken inputs.
import { readFileSync } from "node:fs";
import { DEFAULT_CONCEPT_DEFINITIONS, definitionText, extractConceptsFromDefinition } from "./concepts.ts";
import { getLoadedTemplates, resolveTemplateDirs } from "./files.ts";
import { BASE_DIRECTIVE, IMPORTS_DIRECTIVE, readPlainSourceMetadata, restoreStrippedLines } from "./frontmatter.ts";
import { renderPlainSource } from "./liquid.ts";
import { parseMarkdown, removeQuotes, renderToMarkdown, type AnyNode } from "./markdown.ts";
import { DEFINITIONS } from "./memento.ts";
import {
  exportedDefinitionsOf,
  getModuleNameFromFilename,
  modulePlainFile,
  parsePlainSource,
  sharedPlainFileParse,
  type PlainFileParseResult,
} from "./parser.ts";
import { newPlainSource, readSections, sectionOf } from "./sections.ts";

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

export function attempt<T>(run: () => T): T | undefined {
  try {
    return run();
  } catch {
    return undefined;
  }
}

export function namesIn(value: unknown): string[] {
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed ? [trimmed] : [];
  }
  if (Array.isArray(value)) {
    const names: string[] = [];
    for (const item of value) {
      if (typeof item === "string" && item.trim() !== "") {
        names.push(item.trim());
      }
    }
    return names;
  }
  return [];
}

function collectBaseExports(bases: string[], templateDirs: string[], definitions: Array<{ node: AnyNode; module: string }>, visitedBases: Set<string>): void {
  for (const base of bases) {
    if (visitedBases.has(base)) continue;
    visitedBases.add(base);
    const baseParsed = attempt(() => sharedPlainFileParse(base, templateDirs));
    if (baseParsed) {
      for (const node of exportedDefinitionsOf(baseParsed)) {
        definitions.push({ node, module: baseParsed.importedFrom.get(node) ?? base });
      }
      continue;
    }
    const baseFile = modulePlainFile(base, templateDirs);
    if (!baseFile) continue;
    const recovered = recoverModule(base, baseFile, templateDirs, new Set(), visitedBases);
    if (recovered.parsed) {
      for (const node of exportedDefinitionsOf(recovered.parsed)) {
        definitions.push({ node, module: recovered.parsed.importedFrom.get(node) ?? base });
      }
    }
  }
}

function collectRecoveredImports(
  imports: string[],
  templateDirs: string[],
  definitions: Array<{ node: AnyNode; module: string }>,
  visitedImports: Set<string>,
): void {
  for (const imp of imports) {
    if (visitedImports.has(imp)) continue;
    visitedImports.add(imp);
    const impParsed = attempt(() => sharedPlainFileParse(imp, templateDirs));
    if (impParsed) {
      for (const node of sectionOf(impParsed.plainSource, DEFINITIONS)?.children ?? []) {
        definitions.push({ node, module: impParsed.importedFrom.get(node) ?? imp });
      }
      continue;
    }
    const impFile = modulePlainFile(imp, templateDirs);
    if (!impFile) continue;
    const recovered = recoverModule(imp, impFile, templateDirs, visitedImports, new Set());
    definitions.push(...recovered.definitions);
  }
}

function parseLocalWithoutLinks(text: string, moduleName: string, templateDirs: string[]): PlainFileParseResult | undefined {
  const plainSourceObj = attempt(() => readPlainSourceMetadata(text, moduleName));
  if (!plainSourceObj) return undefined;

  const lineRestored = restoreStrippedLines(text, plainSourceObj.content);
  const expanded =
    attempt(() => {
      const [, loadedTemplates] = getLoadedTemplates(templateDirs, text, moduleName);
      return renderPlainSource(lineRestored, loadedTemplates, {});
    }) ?? lineRestored;

  const doc = parseMarkdown(expanded);
  removeQuotes(doc);
  const plainSource = newPlainSource();
  const ok = attempt(() => {
    readSections(plainSource, doc, moduleName);
    return true;
  });
  if (!ok) return undefined;

  return {
    plainSource,
    plainSourceObj,
    baseModules: namesIn(plainSourceObj.metadata[BASE_DIRECTIVE]),
    requiredConcepts: [],
    importedFrom: new Map(),
  };
}

function recoverModule(moduleName: string, plainFile: string, templateDirs: string[], visitedImports: Set<string>, visitedBases: Set<string>): ReadModule {
  const text = attempt(() => readFileSync(plainFile, "utf8"));
  if (text === undefined) return { definitions: [] };

  const fullParsed = attempt(() => parsePlainSource(text, {}, templateDirs, [], [moduleName], moduleName));
  if (fullParsed) {
    const definitions: Array<{ node: AnyNode; module: string }> = [];
    for (const node of sectionOf(fullParsed.plainSource, DEFINITIONS)?.children ?? []) {
      definitions.push({ node, module: fullParsed.importedFrom.get(node) ?? moduleName });
    }
    collectBaseExports(fullParsed.baseModules, templateDirs, definitions, visitedBases);
    return { parsed: fullParsed, definitions };
  }

  const meta = attempt(() => readPlainSourceMetadata(text, moduleName));
  const imports = meta ? namesIn(meta.metadata[IMPORTS_DIRECTIVE]) : [];
  const bases = meta ? namesIn(meta.metadata[BASE_DIRECTIVE]) : [];
  const definitions: Array<{ node: AnyNode; module: string }> = [];

  collectRecoveredImports(imports, templateDirs, definitions, visitedImports);

  const localParsed = parseLocalWithoutLinks(text, moduleName, templateDirs);
  if (localParsed) {
    for (const node of sectionOf(localParsed.plainSource, DEFINITIONS)?.children ?? []) {
      definitions.push({ node, module: moduleName });
    }
  }

  collectBaseExports(bases, templateDirs, definitions, visitedBases);
  return localParsed ? { parsed: localParsed, definitions } : { definitions };
}

export function readModule(moduleName: string, plainFile: string, templateDirs: string[]): ReadModule {
  return recoverModule(moduleName, plainFile, templateDirs, new Set([moduleName]), new Set([moduleName]));
}

/**
 * Every concept a module can name: its own definitions, those its imports bring, those its base modules export,
 * and ***plain's own - read as the parser reads them. A module that does not parse gives what can be read of it.
 */
export function conceptsOf(plainFile: string, templateDirs: string[] = resolveTemplateDirs(plainFile)): ModuleConcept[] {
  const moduleName = getModuleNameFromFilename(plainFile);
  const { definitions } = readModule(moduleName, plainFile, templateDirs);

  const result: ModuleConcept[] = [];
  const seen = new Set<string>();

  for (const { node, module } of definitions) {
    const md = renderToMarkdown(node);
    const [declared] = extractConceptsFromDefinition(md);
    const body = definitionText(md);
    for (const concept of declared) {
      const key = `${concept}\0${module}`;
      if (seen.has(key)) continue;
      seen.add(key);
      result.push({ concept, definition: body, module });
    }
  }

  for (const [concept, definition] of Object.entries(DEFAULT_CONCEPT_DEFINITIONS)) {
    result.push({ concept, definition, module: null });
  }

  return result;
}
