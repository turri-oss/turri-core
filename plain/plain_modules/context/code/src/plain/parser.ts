// Plain module parser: imports, exports, base inheritance, validation and chain assembly.
import { basename, dirname, extname, isAbsolute, join, resolve, sep } from "node:path";
import {
  DEFAULT_CONCEPTS,
  extractConceptsFromDefinition,
  extractConceptsFromText,
  findConceptDefinitionsInPlainSource,
  sortDefinitions,
  validateConcepts,
  definitionText,
} from "./concepts.ts";
import {
  ImportedModuleWithFunctionalitiesError,
  MissingFunctionalitiesError,
  ModuleDoesNotExistError,
  PlainSyntaxError,
  UnsupportedBase64Content,
} from "./errors.ts";
import { addReads, findIn, findLargeBase64Blob, getLoadedTemplates, isFile, noteReads, openFrom, readsHold, type Reads } from "./files.ts";
import {
  BASE_DIRECTIVE,
  EXPORTED_CONCEPTS_DIRECTIVE,
  IMPORTS_DIRECTIVE,
  PLAIN_SOURCE_FILE_EXTENSION,
  REQUIRED_CONCEPTS_DIRECTIVE,
  OUTDATED_FUNCTIONALITY_SYNTAX_HINT,
  readPlainSourceMetadata,
  restoreStrippedLines,
  type FrontmatterPost,
} from "./frontmatter.ts";
import { checkForLinkedResources } from "./linked-resources.ts";
import { renderPlainSource } from "./liquid.ts";
import { parseMarkdown, removeQuotes, renderToMarkdown, type AnyNode, type Section } from "./markdown.ts";
import { marshallPlainSource, processCodeVariables } from "./marshall.ts";
import {
  ALLOWED_IMPORT_SECTION_HEADINGS,
  BASE_FUNCTIONAL_SPECS,
  DEFINITIONS,
  FUNCTIONAL_REQUIREMENTS,
  TEST_PLAIN_FILES,
  getFunctionalSpecs,
  getSectionItems,
  type InheritedFunctionalSpecItem,
  type MarshalledPlainSource,
  type TestPlainFileBinding,
} from "./memento.ts";
import { cachedModule, keptForParse } from "./parse-cache.ts";
import {
  checkNoTestSections,
  countFunctionalities,
  hasFunctionalSpecsSection,
  newPlainSource,
  readSections,
  sectionOf,
  validateFunctionalitiesHaveImplementationReqs,
  type ParsedPlainSource,
} from "./sections.ts";
import { isStdlibModule, readStdlibModule, stdlibModuleFile } from "./stdlib.ts";
import { bindTestPlainFiles, checkTestPlainFiles } from "./test-bindings.ts";

export interface PlainFileParseResult {
  plainSource: ParsedPlainSource;
  plainSourceObj: FrontmatterPost;
  baseModules: string[];
  requiredConcepts: string[];
  importedFrom: Map<AnyNode, string>;
}

/**
 * Parse a .plain file into the marshalled tree.
 *
 * Returns the module name, the tree, and its base modules.
 */
export interface ParseOptions {
  /**
   * Accept a module with no functional specs yet. Not regenerable one functionality at a
   * time - there is none - but a memento change can already be built from it: a module whose
   * product interview has so far given it definitions and reqs.
   */
  allowNoFunctionalities?: boolean;
  /**
   * The project's test folder: the module's chain is parsed with its test plain files, `<testDir>/<module>` for each
   * module of the chain - turri hands the reference one test folder per module - and their scenarios are bound to
   * the functional specs they name. turri's: the reference takes the test folders themselves.
   */
  testDir?: string;
  /**
   * With `testDir`: every functional spec of the chain must have a test plain file, which may hold no scenario
   * (`MissingTestPlainFileError` for the first one that has none) - as the reference asks when the project names a
   * conformance testing script. turri never asks: a functional spec with no test plain file is not tested, as one
   * whose file is empty, and no file is the way to say so.
   */
  requireTestPlainFiles?: boolean;
}

const MAX_SHARED_FILE_CACHE = 500;
const sharedFileCache = new Map<string, { reads: Reads; result?: PlainFileParseResult; error?: unknown }>();

export function getFilenameFromModuleName(moduleName: string): string {
  return `${moduleName}${PLAIN_SOURCE_FILE_EXTENSION}`;
}

export function getModuleNameFromFilename(filename: string): string {
  const base = isAbsolute(filename) ? basename(filename) : filename.replace(/^\.\//, "").split(sep).join("/");
  return base.endsWith(PLAIN_SOURCE_FILE_EXTENSION) ? base.slice(0, -PLAIN_SOURCE_FILE_EXTENSION.length) : base;
}

export function modulePlainFile(moduleName: string, templateDirs: string[]): string | null {
  if (isStdlibModule(moduleName)) return stdlibModuleFile(moduleName);
  return findIn(templateDirs, getFilenameFromModuleName(moduleName));
}

function checkNoBase64(text: string, moduleName: string): void {
  const blob = findLargeBase64Blob(text);
  if (blob) {
    throw new UnsupportedBase64Content(
      `Module '${moduleName}' contains a base64-encoded blob (${blob.length} characters) inlined in the memento. ` +
        "This is not supported. Remove the base64 data from the .plain file or if necessary, include the binary file path in the memento.",
    );
  }
}

export function readModulePlainSource(moduleName: string, templateDirs: string[]): string {
  if (isStdlibModule(moduleName)) {
    const content = readStdlibModule(moduleName, templateDirs);
    checkNoBase64(content, moduleName);
    return content;
  }
  const content = openFrom(templateDirs, getFilenameFromModuleName(moduleName));
  if (content === null) {
    throw new ModuleDoesNotExistError(`Module does not exist (${moduleName}).`);
  }
  checkNoBase64(content, moduleName);
  return content;
}

function collectDeclaredConcepts(definitions: Section | null | undefined): Set<string> {
  const defined = new Set<string>();
  if (!definitions) return defined;
  for (const child of definitions.children) {
    const [declared] = extractConceptsFromDefinition(renderToMarkdown(child));
    for (const concept of declared) defined.add(concept);
  }
  return defined;
}

function validateDeclaredExports(rawExports: string[], localAndImported: Set<string>, tracedModule: string | undefined): void {
  if (rawExports.length === 0) return;
  const subject = tracedModule ? `Module '${tracedModule}'` : "This module";

  for (const entry of rawExports) {
    const [declared, errors] = extractConceptsFromDefinition(entry);
    if (errors.length > 0 || declared.length !== 1) {
      const display = entry.startsWith("- ") ? entry.slice(2) : entry;
      throw new PlainSyntaxError(`Plain syntax error: ${subject} exports an invalid concept (\`${display}\`). Expected a concept token, e.g. :ConceptName:.`);
    }
    const exportedConcept = declared[0]!;
    if (DEFAULT_CONCEPTS.has(exportedConcept)) {
      throw new PlainSyntaxError(
        `Plain syntax error: ${subject} cannot export default concept ${exportedConcept}. Only user-defined concepts can be exported.`,
      );
    }
    if (!localAndImported.has(exportedConcept)) {
      throw new PlainSyntaxError(
        `Plain syntax error: ${subject} exports undefined concept ${exportedConcept}. ` +
          "An exported concept must be defined in this module's definitions or in an imported module; a concept inherited from a base module cannot be re-exported.",
      );
    }
  }
}

function extractRequiredConceptNames(rawRequired: string[]): string[] {
  const names: string[] = [];
  for (const entry of rawRequired) {
    const [declared] = extractConceptsFromDefinition(entry);
    if (declared.length > 0) {
      names.push(...declared);
    } else {
      names.push(entry.startsWith("- ") ? entry.slice(2).trim() : entry.trim());
    }
  }
  return names;
}

function copyImportSections(imp: string, impResult: PlainFileParseResult, sections: Map<string, AnyNode[]>, importedFrom: Map<AnyNode, string>): void {
  for (const heading of Object.keys(impResult.plainSource)) {
    if (!ALLOWED_IMPORT_SECTION_HEADINGS.includes(heading)) {
      throw new PlainSyntaxError(
        `Plain syntax error: Invalid section heading (\`${heading}\`). Allowed headings: ${ALLOWED_IMPORT_SECTION_HEADINGS.join(", ")}`,
      );
    }
    const impSection = sectionOf(impResult.plainSource, heading);
    if (!impSection) continue;
    const bucket = sections.get(heading) ?? [];
    sections.set(heading, bucket);
    for (const child of impSection.children) {
      bucket.push(child);
      importedFrom.set(child, impResult.importedFrom.get(child) ?? imp);
    }
  }
}

function mergeImportedSections(
  imports: string[],
  codeVariables: Record<string, Record<string, string>>,
  templateDirs: string[],
  importedModules: string[],
  modulesTrace: string[],
): { sections: Map<string, AnyNode[]>; importedFrom: Map<AnyNode, string>; inheritedRequired: string[] } {
  const sections = new Map<string, AnyNode[]>();
  const importedFrom = new Map<AnyNode, string>();
  const inheritedRequired: string[] = [];

  for (const imp of imports) {
    if (modulesTrace.includes(imp)) {
      throw new PlainSyntaxError(`Plain syntax error: Circular import detected: ${imp}.`);
    }
    if (importedModules.includes(imp)) continue;
    importedModules.push(imp);

    const impResult = parsePlainFile(imp, codeVariables, templateDirs, importedModules, [...modulesTrace, imp]);
    if (hasFunctionalSpecsSection(impResult.plainSource)) {
      throw new ImportedModuleWithFunctionalitiesError(
        `Module '${imp}' is imported but contains functional specs. ` +
          "Imported modules may only provide definitions, implementation reqs, and test reqs — " +
          "use 'base' instead of 'imports' if this module's functionalities should be built on.",
      );
    }

    copyImportSections(imp, impResult, sections, importedFrom);

    inheritedRequired.push(...impResult.requiredConcepts);
  }

  return { sections, importedFrom, inheritedRequired };
}

function prependImportedSections(plainSource: ParsedPlainSource, importedSections: Map<string, AnyNode[]>): void {
  for (const [heading, nodes] of importedSections) {
    const existing = sectionOf(plainSource, heading);
    if (existing) {
      existing.children = [...nodes, ...existing.children];
    } else {
      plainSource[heading] = { children: [...nodes] };
    }
  }
}

function computeRemainingRequired(ownRequiredRaw: string[], inheritedRequired: string[], definedConcepts: Set<string>, isImported: boolean): string[] {
  if (isImported && ownRequiredRaw.length === 0) return [];
  const ownNames = extractRequiredConceptNames(ownRequiredRaw);
  const combined = [...ownNames, ...inheritedRequired];
  const remaining: string[] = [];
  for (const concept of combined) {
    if (!definedConcepts.has(concept) && !remaining.includes(concept)) {
      remaining.push(concept);
    }
  }
  return remaining;
}

export function parsePlainSource(
  plainSourceText: string,
  codeVariables: Record<string, Record<string, string>>,
  templateDirs: string[],
  importedModules: string[],
  modulesTrace: string[],
  moduleName?: string,
): PlainFileParseResult {
  const tracedModule = moduleName ?? modulesTrace[modulesTrace.length - 1];
  const plainSourceObj = readPlainSourceMetadata(plainSourceText, tracedModule);
  const [, loadedTemplates] = getLoadedTemplates(templateDirs, plainSourceText, tracedModule);
  const lineRestored = restoreStrippedLines(plainSourceText, plainSourceObj.content);
  const renderedText = renderPlainSource(lineRestored, loadedTemplates, codeVariables);

  checkNoTestSections(renderedText, tracedModule);
  const document = parseMarkdown(renderedText);
  removeQuotes(document);

  const plainSource = newPlainSource();
  readSections(plainSource, document, tracedModule);
  checkForLinkedResources(plainSource, templateDirs);

  const imports = (plainSourceObj.metadata[IMPORTS_DIRECTIVE] as string[] | undefined) ?? [];
  const {
    sections: importedSections,
    importedFrom,
    inheritedRequired,
  } = mergeImportedSections(imports, codeVariables, templateDirs, importedModules, modulesTrace);
  prependImportedSections(plainSource, importedSections);

  const definedConcepts = collectDeclaredConcepts(sectionOf(plainSource, DEFINITIONS));
  const rawExports = (plainSourceObj.metadata[EXPORTED_CONCEPTS_DIRECTIVE] as string[] | undefined) ?? [];
  validateDeclaredExports(rawExports, definedConcepts, tracedModule);

  const rawRequired = (plainSourceObj.metadata[REQUIRED_CONCEPTS_DIRECTIVE] as string[] | undefined) ?? [];
  const requiredConcepts = computeRemainingRequired(rawRequired, inheritedRequired, definedConcepts, modulesTrace.length > 1);
  const baseModules = (plainSourceObj.metadata[BASE_DIRECTIVE] as string[] | undefined) ?? [];

  return { plainSource, plainSourceObj, baseModules, requiredConcepts, importedFrom };
}

export function parsePlainFile(
  moduleName: string,
  codeVariables: Record<string, Record<string, string>>,
  templateDirs: string[],
  importedModules: string[],
  modulesTrace: string[],
): PlainFileParseResult {
  const text = readModulePlainSource(moduleName, templateDirs);
  return parsePlainSource(text, codeVariables, templateDirs, importedModules, modulesTrace, moduleName);
}

export function sharedPlainFileParse(moduleName: string, templateDirs: string[]): PlainFileParseResult {
  const key = `${process.cwd()}\0${templateDirs.join("\0")}\0${moduleName}`;
  return keptForParse(`sharedPlainFile\0${key}`, () => {
    const cached = sharedFileCache.get(key);
    if (cached && readsHold(cached.reads)) {
      addReads(undefined, cached.reads);
      if (cached.error !== undefined) throw cached.error;
      return structuredClone(cached.result!);
    }

    let caught: unknown;
    const { value, reads } = noteReads(() => {
      try {
        return parsePlainFile(moduleName, {}, templateDirs, [], [moduleName]);
      } catch (err) {
        caught = err;
        return undefined;
      }
    });

    if (sharedFileCache.size >= MAX_SHARED_FILE_CACHE) {
      const oldest = sharedFileCache.keys().next().value;
      if (oldest !== undefined) sharedFileCache.delete(oldest);
    }

    if (caught !== undefined) {
      sharedFileCache.set(key, { reads, error: caught });
      throw caught;
    }

    sharedFileCache.set(key, { reads, result: structuredClone(value!) });
    return structuredClone(value!);
  });
}

function enqueueConceptNodes(concept: string, definitions: Section, seenNodes: Set<AnyNode>, collected: AnyNode[], queue: AnyNode[]): void {
  for (const node of findConceptDefinitionsInPlainSource(concept, definitions)) {
    if (seenNodes.has(node)) continue;
    seenNodes.add(node);
    collected.push(node);
    queue.push(node);
  }
}

export function exportedDefinitionsOf(result: PlainFileParseResult): AnyNode[] {
  const rawExports = (result.plainSourceObj.metadata[EXPORTED_CONCEPTS_DIRECTIVE] as string[] | undefined) ?? [];
  const definitions = sectionOf(result.plainSource, DEFINITIONS) ?? null;
  if (rawExports.length === 0 || !definitions) return [];

  const collected: AnyNode[] = [];
  const seenNodes = new Set<AnyNode>();
  const queue: AnyNode[] = [];

  for (const entry of rawExports) {
    const [declared] = extractConceptsFromDefinition(entry);
    for (const concept of declared) enqueueConceptNodes(concept, definitions, seenNodes, collected, queue);
  }

  while (queue.length > 0) {
    const current = queue.shift()!;
    for (const ref of extractConceptsFromText(definitionText(renderToMarkdown(current)))) {
      if (!DEFAULT_CONCEPTS.has(ref)) enqueueConceptNodes(ref, definitions, seenNodes, collected, queue);
    }
  }

  return collected;
}

function collectAncestors(baseModules: string[], templateDirs: string[], visited: Set<string>): void {
  for (const base of baseModules) {
    if (visited.has(base)) continue;
    visited.add(base);
    const parsed = sharedPlainFileParse(base, templateDirs);
    collectAncestors(parsed.baseModules, templateDirs, visited);
  }
}

export function processBaseModules(
  baseModules: string[],
  templateDirs: string[],
  processedBaseModules: string[],
  modulesTrace: string[],
  exports: Map<string, AnyNode[]> = new Map(),
): AnyNode[] {
  for (const base of baseModules) {
    if (modulesTrace.includes(base)) {
      throw new PlainSyntaxError(`Plain syntax error: Circular base module detected: ${base}.`);
    }

    const baseResult = sharedPlainFileParse(base, templateDirs);
    processBaseModules(baseResult.baseModules, templateDirs, processedBaseModules, [...modulesTrace, base], exports);

    if (!processedBaseModules.includes(base)) {
      if (processedBaseModules.length > 0) {
        const lastProcessed = processedBaseModules[processedBaseModules.length - 1]!;
        const ancestors = new Set<string>();
        collectAncestors(baseResult.baseModules, templateDirs, ancestors);
        if (!ancestors.has(lastProcessed)) {
          throw new PlainSyntaxError(`Plain syntax error: There must be a fixed order how base modules are dependent (${base}).`);
        }
      }
      processedBaseModules.push(base);
    }

    if (!exports.has(base)) {
      exports.set(base, exportedDefinitionsOf(baseResult));
    }
  }

  const directExports: AnyNode[] = [];
  for (const base of baseModules) {
    directExports.push(...(exports.get(base) ?? []));
  }
  return directExports;
}

export function processExportedDefinitions(plainSource: ParsedPlainSource, exportedDefinitions: AnyNode[]): void {
  if (exportedDefinitions.length === 0) return;
  let defs = sectionOf(plainSource, DEFINITIONS);
  if (!defs) {
    defs = { children: [] };
    plainSource[DEFINITIONS] = defs;
  }

  const existingMarkdown = new Set(defs.children.map((node) => renderToMarkdown(node).trim()));
  for (const def of exportedDefinitions) {
    const md = renderToMarkdown(def).trim();
    if (!existingMarkdown.has(md)) {
      existingMarkdown.add(md);
      defs.children.push(def);
    }
  }
}

function resolveEntryFile(plainSourceFileName: string, templateDirs: string[]): { entryPath: string | null; text: string } {
  const moduleName = getModuleNameFromFilename(plainSourceFileName);
  if (isStdlibModule(moduleName)) {
    return { entryPath: stdlibModuleFile(moduleName), text: readModulePlainSource(moduleName, templateDirs) };
  }

  if (isAbsolute(plainSourceFileName)) {
    const abs = resolve(plainSourceFileName);
    const text = openFrom([], abs);
    if (text === null) throw new ModuleDoesNotExistError(`Module does not exist (${moduleName}).`);
    checkNoBase64(text, moduleName);
    return { entryPath: abs, text };
  }

  const found = findIn(templateDirs, plainSourceFileName);
  if (found) {
    const text = openFrom([], found);
    if (text !== null) {
      checkNoBase64(text, moduleName);
      return { entryPath: found, text };
    }
  }

  const localAbs = resolve(plainSourceFileName);
  if (isFile(localAbs)) {
    const text = openFrom([], localAbs);
    if (text !== null) {
      checkNoBase64(text, moduleName);
      return { entryPath: localAbs, text };
    }
  }

  throw new ModuleDoesNotExistError(`Module does not exist (${moduleName}).`);
}

function parseSingleModuleTree(
  plainSourceFileName: string,
  templateDirs: string[],
  allowNoFunctionalities: boolean,
): {
  moduleName: string;
  entryPath: string | null;
  marshalled: MarshalledPlainSource;
  baseModules: string[];
  processedBases: string[];
} {
  if (!plainSourceFileName.endsWith(PLAIN_SOURCE_FILE_EXTENSION)) {
    const suffix = extname(plainSourceFileName);
    throw new PlainSyntaxError(`Plain syntax error: Invalid plain file extension: ${suffix}. Expected: ${PLAIN_SOURCE_FILE_EXTENSION}.`);
  }

  const moduleName = getModuleNameFromFilename(plainSourceFileName);
  const { entryPath, text } = resolveEntryFile(plainSourceFileName, templateDirs);
  const codeVariables: Record<string, Record<string, string>> = {};
  const result = parsePlainSource(text, codeVariables, templateDirs, [], [moduleName], moduleName);

  if (result.requiredConcepts.length > 0) {
    throw new PlainSyntaxError(`Plain syntax error: Not all required concepts were defined. Missing required concepts: ${result.requiredConcepts.join(", ")}.`);
  }

  const processedBases: string[] = [];
  const exported = processBaseModules(result.baseModules, templateDirs, processedBases, []);
  processExportedDefinitions(result.plainSource, exported);

  if (!allowNoFunctionalities) {
    if (!hasFunctionalSpecsSection(result.plainSource)) {
      throw new MissingFunctionalitiesError(
        `Module '${moduleName}' does not have any functionality specified. At least one functionality is required for regeneration.`,
      );
    }
    if (countFunctionalities(result.plainSource) === 0) {
      throw new PlainSyntaxError(
        `Plain syntax error: Module '${moduleName}' has a '${FUNCTIONAL_REQUIREMENTS}' section without a \`# <func-id>\` heading. ${OUTDATED_FUNCTIONALITY_SYNTAX_HINT}`,
      );
    }
  }

  validateFunctionalitiesHaveImplementationReqs(result.plainSource, moduleName, result.baseModules.length > 0);

  const marshalled = marshallPlainSource(result.plainSource);
  processCodeVariables(marshalled, codeVariables);

  const validationErrors = validateConcepts(marshalled);
  if (validationErrors.length > 0) {
    throw new PlainSyntaxError(`Plain syntax error: Found ${validationErrors.length} errors in the plain file:\n${validationErrors.join("\n")}`);
  }

  const defs = getSectionItems(marshalled, DEFINITIONS);
  if (defs) sortDefinitions(defs);

  return { moduleName, entryPath, marshalled, baseModules: result.baseModules, processedBases };
}

function attachInheritedSpecs(entryTree: MarshalledPlainSource, ancestorChain: Array<[string, MarshalledPlainSource]>): void {
  const inherited: InheritedFunctionalSpecItem[] = [];
  const seen = new Set<string>();

  for (const [ancestorName, ancestorTree] of ancestorChain) {
    for (const spec of getFunctionalSpecs(ancestorTree)) {
      const key = `${ancestorName}\0${spec.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      inherited.push({
        ...structuredClone(spec),
        module: ancestorName,
      });
    }
  }

  if (inherited.length > 0) {
    entryTree[BASE_FUNCTIONAL_SPECS] = inherited;
  }
}

function parseChainTrees(
  plainSourceFileName: string,
  templateDirs: string[],
  allowNoFunctionalities: boolean,
): {
  chain: Array<[string, MarshalledPlainSource]>;
  entryPath: string | null;
  baseModules: string[];
} {
  const entry = parseSingleModuleTree(plainSourceFileName, templateDirs, allowNoFunctionalities);
  const ancestors: Array<[string, MarshalledPlainSource]> = [];

  for (const baseName of entry.processedBases) {
    const baseParsed = parseSingleModuleTree(getFilenameFromModuleName(baseName), templateDirs, true);
    ancestors.push([baseName, baseParsed.marshalled]);
  }

  attachInheritedSpecs(entry.marshalled, ancestors);
  return {
    chain: [...ancestors, [entry.moduleName, entry.marshalled]],
    entryPath: entry.entryPath,
    baseModules: entry.baseModules,
  };
}

export function plainFileParser(plainSourceFileName: string, templateDirs: string[], options: ParseOptions = {}): [string, MarshalledPlainSource, string[]] {
  const tests = options.testDir ? `${resolve(options.testDir)}${options.requireTestPlainFiles === true ? "!" : ""}` : "";
  const key = `${options.allowNoFunctionalities ? "any" : "regenerable"}\0${process.cwd()}\0${templateDirs.join("\0")}\0${plainSourceFileName}\0${tests}`;

  return cachedModule(key, templateDirs, options.testDir, () => {
    const { chain, entryPath, baseModules } = parseChainTrees(plainSourceFileName, templateDirs, options.allowNoFunctionalities === true);
    const [entryName, entryTree] = chain[chain.length - 1]!;

    if (options.testDir !== undefined) {
      const absTestDir = resolve(options.testDir);
      const entryDir = entryPath ? dirname(entryPath) : process.cwd();
      const testDirs = chain.map(([name]) => join(absTestDir, name));
      const bound = bindTestPlainFiles(chain, testDirs, templateDirs, entryDir);
      if (options.requireTestPlainFiles) {
        checkTestPlainFiles(chain, bound);
      }
      attachInheritedSpecs(entryTree, chain.slice(0, -1));
      const bindings: Record<string, TestPlainFileBinding> = {};
      for (const item of bound) {
        bindings[item.name] = { module: item.parsed.module, func_id: item.parsed.funcId };
      }
      entryTree[TEST_PLAIN_FILES] = bindings;
    }

    return [entryName, entryTree, baseModules];
  });
}

export function parseModuleChain(plainSourceFileName: string, templateDirs: string[], options: ParseOptions = {}): Array<[string, MarshalledPlainSource]> {
  const { chain, entryPath } = parseChainTrees(plainSourceFileName, templateDirs, options.allowNoFunctionalities === true);
  if (options.testDir !== undefined) {
    const absTestDir = resolve(options.testDir);
    const entryDir = entryPath ? dirname(entryPath) : process.cwd();
    const testDirs = chain.map(([name]) => join(absTestDir, name));
    const bound = bindTestPlainFiles(chain, testDirs, templateDirs, entryDir);
    if (options.requireTestPlainFiles) {
      checkTestPlainFiles(chain, bound);
    }
    const [, entryTree] = chain[chain.length - 1]!;
    attachInheritedSpecs(entryTree, chain.slice(0, -1));
    const bindings: Record<string, TestPlainFileBinding> = {};
    for (const item of bound) {
      bindings[item.name] = { module: item.parsed.module, func_id: item.parsed.funcId };
    }
    entryTree[TEST_PLAIN_FILES] = bindings;
  }
  return chain;
}
