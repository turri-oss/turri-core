/**
 * Inspecting visible concepts and their origins for a `.plain` module.
 * Implements `plain:inspect-concepts`.
 */

import fs from "node:fs";
import { DEFAULT_CONCEPT_DEFINITIONS, definitionText, extractConceptsFromDefinition } from "./concepts.ts";
import { resolveTemplateDirs } from "./files.ts";
import {
  BASE_DIRECTIVE,
  EXPORTED_CONCEPTS_DIRECTIVE,
  IMPORTS_DIRECTIVE,
  REQUIRED_CONCEPTS_DIRECTIVE,
  readPlainSourceMetadata,
  restoreStrippedLines,
} from "./frontmatter.ts";
import { getRawText, parseMarkdown, removeQuotes, renderToMarkdown, type AnyNode } from "./markdown.ts";
import { DEFINITIONS } from "./memento.ts";
import { exportedDefinitionsOf, getModuleNameFromFilename, parsePlainFile, sharedPlainFileParse, type PlainFileParseResult } from "./parser.ts";
import { readSections, sectionOf, newPlainSource } from "./sections.ts";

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

// plain:inspect-concepts: run a function and return undefined on error
export function attempt<T>(run: () => T): T | undefined {
  try {
    return run();
  } catch {
    return undefined;
  }
}

// plain:inspect-concepts: extract string names from an array or single string
export function namesIn(value: unknown): string[] {
  if (typeof value === "string") return value.trim() ? [value.trim()] : [];
  if (Array.isArray(value)) {
    return value.filter((v): v is string => typeof v === "string" && v.trim().length > 0).map((v) => v.trim());
  }
  return [];
}

function collectBaseDefs(baseNames: string[], templateDirs: string[], out: Array<{ node: AnyNode; module: string }>): void {
  for (const base of baseNames) {
    const baseParsed = attempt(() => sharedPlainFileParse(base, templateDirs));
    if (!baseParsed) continue;
    const exportedNames = new Set<string>();
    const exportedDirectives = baseParsed.plainSourceObj.metadata[EXPORTED_CONCEPTS_DIRECTIVE] as string[] | undefined;
    for (const d of exportedDirectives ?? []) {
      const [defs] = extractConceptsFromDefinition(d);
      for (const c of defs) exportedNames.add(c);
    }
    const explicit: Array<{ node: AnyNode; module: string }> = [];
    const deps: Array<{ node: AnyNode; module: string }> = [];
    for (const node of exportedDefinitionsOf(baseParsed)) {
      const origin = baseParsed.importedFrom.get(node) ?? base;
      const [defined] = extractConceptsFromDefinition(getRawText(node).trim());
      if (defined.some((c) => exportedNames.has(c))) {
        explicit.push({ node, module: origin });
      } else {
        deps.push({ node, module: origin });
      }
    }
    out.push(...explicit, ...deps);
  }
}

function readFallbackModule(moduleName: string, plainFile: string, templateDirs: string[]): ReadModule {
  const definitions: Array<{ node: AnyNode; module: string }> = [];
  const rawText = attempt(() => fs.readFileSync(plainFile, "utf-8"));
  const meta = rawText ? attempt(() => readPlainSourceMetadata(rawText, moduleName)) : undefined;
  if (!meta || !rawText) return { definitions };

  for (const imp of namesIn(meta.metadata[IMPORTS_DIRECTIVE])) {
    const impParsed = attempt(() => sharedPlainFileParse(imp, templateDirs));
    const impDefs = impParsed ? sectionOf(impParsed.plainSource, DEFINITIONS) : undefined;
    for (const node of impDefs?.children ?? []) {
      definitions.push({ node, module: impParsed!.importedFrom.get(node) ?? imp });
    }
  }
  let parsed: PlainFileParseResult | undefined;
  const doc = attempt(() => parseMarkdown(restoreStrippedLines(rawText, meta.content)));
  if (doc) {
    removeQuotes(doc);
    const localSource = newPlainSource();
    const sectionsOk = attempt(() => {
      readSections(localSource, doc, moduleName);
      return true;
    });
    if (sectionsOk) {
      parsed = {
        plainSource: localSource,
        plainSourceObj: meta,
        baseModules: namesIn(meta.metadata[BASE_DIRECTIVE]),
        requiredConcepts: namesIn(meta.metadata[REQUIRED_CONCEPTS_DIRECTIVE]),
        importedFrom: new Map(),
      };
    }
    for (const node of sectionOf(localSource, DEFINITIONS)?.children ?? []) {
      definitions.push({ node, module: moduleName });
    }
  }
  collectBaseDefs(namesIn(meta.metadata[BASE_DIRECTIVE]), templateDirs, definitions);
  return parsed ? { parsed, definitions } : { definitions };
}

// plain:inspect-concepts: read a module's definitions, falling back to local text if full parse fails
export function readModule(moduleName: string, plainFile: string, templateDirs: string[]): ReadModule {
  const parsed = attempt(() => parsePlainFile(moduleName, {}, templateDirs, [], []));
  if (parsed) {
    const baseDefs: Array<{ node: AnyNode; module: string }> = [];
    collectBaseDefs(parsed.baseModules, templateDirs, baseDefs);
    const baseTexts = new Set(baseDefs.map((d) => renderToMarkdown(d.node).trim()));
    const defs = sectionOf(parsed.plainSource, DEFINITIONS);
    const definitions = (defs?.children ?? [])
      .filter((node) => !baseTexts.has(renderToMarkdown(node).trim()))
      .map((node) => ({
        node,
        module: parsed.importedFrom.get(node) ?? moduleName,
      }));
    definitions.push(...baseDefs);
    return { parsed, definitions };
  }
  return readFallbackModule(moduleName, plainFile, templateDirs);
}

// plain:inspect-concepts: list visible concepts with definition text and origin, then built-ins
/**
 * Every concept a module can name: its own definitions, those its imports bring, those its base modules export,
 * and ***plain's own - read as the parser reads them. A module that does not parse gives what can be read of it.
 */
export function conceptsOf(plainFile: string, templateDirs: string[] = resolveTemplateDirs(plainFile)): ModuleConcept[] {
  const moduleName = getModuleNameFromFilename(plainFile);
  const { definitions } = readModule(moduleName, plainFile, templateDirs);

  const seen = new Set<string>();
  const result: ModuleConcept[] = [];

  for (const { node, module: mod } of definitions) {
    const raw = renderToMarkdown(node).trim();
    const defText = definitionText(raw);
    const [names] = extractConceptsFromDefinition(raw);
    for (const concept of names) {
      const key = `${concept}\0${mod}`;
      if (!seen.has(key)) {
        seen.add(key);
        result.push({ concept, definition: defText, module: mod });
      }
    }
  }

  for (const [concept, defText] of Object.entries(DEFAULT_CONCEPT_DEFINITIONS)) {
    result.push({ concept, definition: defText, module: null });
  }

  return result;
}
