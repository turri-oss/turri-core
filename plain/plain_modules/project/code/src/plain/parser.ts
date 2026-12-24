import { basename, dirname, extname, isAbsolute, join, resolve } from "node:path";
import {
  DEFAULT_CONCEPTS,
  extractConceptsFromDefinition,
  extractConceptsFromText,
  findConceptDefinitionsInPlainSource,
  sortDefinitions,
  validateConcepts,
} from "./concepts.ts";
import {
  ImportedModuleWithFunctionalitiesError,
  MissingFunctionalitiesError,
  ModuleDoesNotExistError,
  PlainSyntaxError,
  UnsupportedBase64Content,
} from "./errors.ts";
import { addReads, findIn, findLargeBase64Blob, getLoadedTemplates, noteReads, openFrom, readsHold, type Reads } from "./files.ts";
import {
  BASE_DIRECTIVE,
  EXPORTED_CONCEPTS_DIRECTIVE,
  IMPORTS_DIRECTIVE,
  OUTDATED_FUNCTIONALITY_SYNTAX_HINT,
  PLAIN_SOURCE_FILE_EXTENSION,
  REQUIRED_CONCEPTS_DIRECTIVE,
  normalizeLineEndings,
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
  getFunctionalSpecs,
  getSectionItems,
  type InheritedFunctionalSpecItem,
  type MarshalledPlainSource,
} from "./memento.ts";
import { cachedModule, keptForParse, withParseCache, type ParsedModule } from "./parse-cache.ts";
import {
  checkNoTestSections,
  countFunctionalities,
  functionalitiesOf,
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

interface CachedFileParse {
  reads: Reads;
  result?: PlainFileParseResult;
  error?: unknown;
}

const MAX_FILE_PARSE_CACHE = 500;
const fileParseCache = new Map<string, CachedFileParse>();

// :Plain: func-id: parse-module
export function getFilenameFromModuleName(moduleName: string): string {
  return moduleName.endsWith(PLAIN_SOURCE_FILE_EXTENSION) ? moduleName : `${moduleName}${PLAIN_SOURCE_FILE_EXTENSION}`;
}

// :Plain: func-id: parse-module
export function getModuleNameFromFilename(filename: string): string {
  const normalized = filename.replace(/\\/g, "/");
  const name = isAbsolute(filename) ? basename(normalized) : normalized;
  return name.endsWith(PLAIN_SOURCE_FILE_EXTENSION) ? name.slice(0, -PLAIN_SOURCE_FILE_EXTENSION.length) : name;
}

// :Plain: func-id: find-files
export function modulePlainFile(moduleName: string, templateDirs: string[]): string | null {
  if (isStdlibModule(moduleName)) return stdlibModuleFile(moduleName);
  return findIn(templateDirs, getFilenameFromModuleName(moduleName));
}

// :Plain: func-id: find-files
export function readModulePlainSource(moduleName: string, templateDirs: string[]): string {
  if (isStdlibModule(moduleName)) return readStdlibModule(moduleName, templateDirs);
  const content = openFrom(templateDirs, getFilenameFromModuleName(moduleName));
  if (content === null) throw new ModuleDoesNotExistError(`Module does not exist (${moduleName}).`);
  const blob = findLargeBase64Blob(content);
  if (blob) {
    throw new UnsupportedBase64Content(
      `Module '${moduleName}' contains a base64-encoded blob (${blob.length} characters) inlined in the memento. ` +
        "This is not supported. Remove the base64 data from the .plain file or if necessary, include the binary file path in the memento.",
    );
  }
  return content;
}

function mergeImportedSections(
  target: ParsedPlainSource,
  source: ParsedPlainSource,
  sourceName: string,
  sourceImportedFrom: Map<AnyNode, string>,
  importedFrom: Map<AnyNode, string>,
): void {
  for (const heading of ALLOWED_IMPORT_SECTION_HEADINGS) {
    const sec = sectionOf(source, heading);
    if (!sec || sec.children.length === 0) continue;
    if (!target[heading]) target[heading] = { children: [] };
    const dest = target[heading] as Section;
    for (const child of sec.children) {
      dest.children.push(child);
      importedFrom.set(child, sourceImportedFrom.get(child) ?? sourceName);
    }
  }
}

function mergeLocalSections(target: ParsedPlainSource, localSource: ParsedPlainSource): void {
  for (const heading of ALLOWED_IMPORT_SECTION_HEADINGS) {
    const sec = sectionOf(localSource, heading);
    if (!sec || sec.children.length === 0) continue;
    if (!target[heading]) target[heading] = { children: [] };
    (target[heading] as Section).children.push(...sec.children);
  }
  if (hasFunctionalSpecsSection(localSource)) {
    target[FUNCTIONAL_REQUIREMENTS] = functionalitiesOf(localSource);
  }
}

function collectDefinedConceptNames(definitions: Section | null | undefined): string[] {
  if (!definitions) return [];
  const names: string[] = [];
  for (const child of definitions.children) {
    const [defined] = extractConceptsFromDefinition(renderToMarkdown(child).trim());
    names.push(...defined);
  }
  return names;
}

function satisfyRequiredConcepts(required: string[], defined: string[]): string[] {
  const remaining = [...required];
  for (const concept of defined) {
    const idx = remaining.indexOf(concept);
    if (idx !== -1) remaining.splice(idx, 1);
  }
  return remaining;
}

function extractDirectiveConcepts(entries: string[]): string[] {
  const names: string[] = [];
  for (const entry of entries) {
    const [concepts] = extractConceptsFromDefinition(entry);
    names.push(...concepts);
  }
  return names;
}

function validateExportedConcepts(metadata: Record<string, unknown>, definitions: Section | null | undefined, tracedModule: string | undefined): void {
  const rawExports = metadata[EXPORTED_CONCEPTS_DIRECTIVE];
  if (!Array.isArray(rawExports) || rawExports.length === 0) return;
  const subject = tracedModule ? `Module '${tracedModule}'` : "Module";
  for (const entry of rawExports as string[]) {
    const [concepts] = extractConceptsFromDefinition(entry);
    if (concepts.length === 0) {
      throw new PlainSyntaxError(`Plain syntax error: ${subject} exports an invalid concept (\`${entry}\`). Expected a concept token, e.g. :ConceptName:.`);
    }
    for (const exportedConcept of concepts) {
      if (DEFAULT_CONCEPTS.has(exportedConcept)) {
        throw new PlainSyntaxError(
          `Plain syntax error: ${subject} cannot export default concept ${exportedConcept}. Only user-defined concepts can be exported.`,
        );
      }
      if (findConceptDefinitionsInPlainSource(exportedConcept, definitions ?? null).length === 0) {
        throw new PlainSyntaxError(
          `Plain syntax error: ${subject} exports undefined concept ${exportedConcept}. ` +
            "An exported concept must be defined in this module's definitions or in an imported module; a concept inherited from a base module cannot be re-exported.",
        );
      }
    }
  }
}

interface ImportContext {
  codeVariables: Record<string, Record<string, string>>;
  templateDirs: string[];
  importedModules: string[];
  modulesTrace: string[];
  plainSource: ParsedPlainSource;
  importedFrom: Map<AnyNode, string>;
}

function processImports(imports: string[], ctx: ImportContext): string[] {
  const requiredFromImports: string[] = [];
  for (const imp of imports) {
    if (ctx.modulesTrace.includes(imp)) {
      throw new PlainSyntaxError(`Plain syntax error: Circular import detected: ${imp}.`);
    }
    if (ctx.importedModules.includes(imp)) continue;
    ctx.importedModules.push(imp);
    const impResult = parsePlainFile(imp, ctx.codeVariables, ctx.templateDirs, ctx.importedModules, [...ctx.modulesTrace, imp]);
    if (hasFunctionalSpecsSection(impResult.plainSource)) {
      throw new ImportedModuleWithFunctionalitiesError(
        `Module '${imp}' is imported but contains functional specs. ` +
          "Imported modules may only provide definitions, implementation reqs, and test reqs — use 'base' instead of 'imports' if this module's functionalities should be built on.",
      );
    }
    mergeImportedSections(ctx.plainSource, impResult.plainSource, imp, impResult.importedFrom, ctx.importedFrom);
    requiredFromImports.push(...impResult.requiredConcepts);
  }
  return requiredFromImports;
}

// :Plain: func-id: import-templates
export function parsePlainSource(
  plainSourceText: string,
  codeVariables: Record<string, Record<string, string>>,
  templateDirs: string[],
  importedModules: string[],
  modulesTrace: string[],
  moduleName?: string,
): PlainFileParseResult {
  const plainSourceObj = readPlainSourceMetadata(plainSourceText, moduleName);
  const imports = (plainSourceObj.metadata[IMPORTS_DIRECTIVE] as string[] | undefined) ?? [];
  const baseModules = (plainSourceObj.metadata[BASE_DIRECTIVE] as string[] | undefined) ?? [];
  const declaredRequired = (plainSourceObj.metadata[REQUIRED_CONCEPTS_DIRECTIVE] as string[] | undefined) ?? [];
  const plainSource = newPlainSource();
  const importedFrom = new Map<AnyNode, string>();

  const requiredFromImports = processImports(imports, { codeVariables, templateDirs, importedModules, modulesTrace, plainSource, importedFrom });

  const restored = restoreStrippedLines(plainSourceText, plainSourceObj.content);
  const [, loadedTemplates] = getLoadedTemplates(templateDirs, normalizeLineEndings(plainSourceText), moduleName);
  const rendered = renderPlainSource(restored, loadedTemplates, codeVariables);
  checkNoTestSections(rendered, moduleName);

  const doc = parseMarkdown(rendered);
  removeQuotes(doc);
  const localSource = newPlainSource();
  readSections(localSource, doc, moduleName);
  checkForLinkedResources(localSource, templateDirs);
  mergeLocalSections(plainSource, localSource);

  const definedNames = collectDefinedConceptNames(sectionOf(plainSource, DEFINITIONS));
  const unsatisfiedImported = satisfyRequiredConcepts(requiredFromImports, definedNames);
  const hasOwnRequired = REQUIRED_CONCEPTS_DIRECTIVE in plainSourceObj.metadata;
  const ownRequired = hasOwnRequired ? extractDirectiveConcepts(declaredRequired) : [];
  const isImported = modulesTrace.length > 0;
  const requiredConcepts = isImported ? (hasOwnRequired ? [...unsatisfiedImported, ...ownRequired] : []) : [...unsatisfiedImported, ...ownRequired];

  validateExportedConcepts(plainSourceObj.metadata, sectionOf(plainSource, DEFINITIONS), moduleName ?? modulesTrace[modulesTrace.length - 1]);

  return { plainSource, plainSourceObj, baseModules, requiredConcepts, importedFrom };
}

// :Plain: func-id: import-templates
export function parsePlainFile(
  moduleName: string,
  codeVariables: Record<string, Record<string, string>>,
  templateDirs: string[],
  importedModules: string[],
  modulesTrace: string[],
): PlainFileParseResult {
  const plainSourceText = readModulePlainSource(moduleName, templateDirs);
  return parsePlainSource(plainSourceText, codeVariables, templateDirs, importedModules, modulesTrace, moduleName);
}

// :Plain: func-id: reuse-parses
export function sharedPlainFileParse(moduleName: string, templateDirs: string[]): PlainFileParseResult {
  const key = `${process.cwd()}\0${templateDirs.join("\0")}\0${moduleName}`;
  return keptForParse(`shared\0${key}`, () => {
    const cached = fileParseCache.get(key);
    if (cached && readsHold(cached.reads)) {
      addReads(undefined, cached.reads);
      if (cached.error !== undefined) throw cached.error;
      return cached.result!;
    }
    let result: PlainFileParseResult | undefined;
    let error: unknown;
    const { reads } = noteReads(() => {
      try {
        result = parsePlainFile(moduleName, {}, templateDirs, [], []);
      } catch (e) {
        error = e;
      }
    });
    if (fileParseCache.has(key)) fileParseCache.delete(key);
    if (fileParseCache.size >= MAX_FILE_PARSE_CACHE) {
      const oldest = fileParseCache.keys().next().value;
      if (oldest !== undefined) fileParseCache.delete(oldest);
    }
    fileParseCache.set(key, { reads, result, error });
    if (error !== undefined) throw error;
    return result!;
  });
}

function addExportNodes(concepts: string[], definitions: Section, seenConcepts: Set<string>, seenNodes: Set<AnyNode>, collected: AnyNode[]): void {
  for (const concept of concepts) {
    if (seenConcepts.has(concept) || DEFAULT_CONCEPTS.has(concept)) continue;
    seenConcepts.add(concept);
    for (const node of findConceptDefinitionsInPlainSource(concept, definitions)) {
      if (!seenNodes.has(node)) {
        seenNodes.add(node);
        collected.push(node);
      }
    }
  }
}

// :Plain: func-id: inherit-modules
export function exportedDefinitionsOf(result: PlainFileParseResult): AnyNode[] {
  const rawExports = result.plainSourceObj.metadata[EXPORTED_CONCEPTS_DIRECTIVE];
  const definitions = sectionOf(result.plainSource, DEFINITIONS) ?? null;
  if (!Array.isArray(rawExports) || rawExports.length === 0 || !definitions) return [];

  const collected: AnyNode[] = [];
  const seenNodes = new Set<AnyNode>();
  const seenConcepts = new Set<string>();
  addExportNodes(extractDirectiveConcepts(rawExports as string[]), definitions, seenConcepts, seenNodes, collected);

  let cursor = 0;
  while (cursor < collected.length) {
    const referenced = extractConceptsFromText(renderToMarkdown(collected[cursor++]!));
    addExportNodes(referenced, definitions, seenConcepts, seenNodes, collected);
  }
  return collected;
}

interface BaseWalkContext {
  templateDirs: string[];
  processedBaseModules: string[];
  exports: Map<string, AnyNode[]>;
  ancestors: Map<string, Set<string>>;
}

function collectBaseAncestors(baseModules: string[], modulesTrace: string[], ctx: BaseWalkContext): void {
  for (const base of baseModules) {
    if (modulesTrace.includes(base)) {
      throw new PlainSyntaxError(`Plain syntax error: Circular base module detected: ${base}.`);
    }
    if (ctx.processedBaseModules.includes(base)) continue;
    const baseResult = sharedPlainFileParse(base, ctx.templateDirs);
    collectBaseAncestors(baseResult.baseModules, [...modulesTrace, base], ctx);
    const baseAncestors = new Set<string>();
    for (const parent of baseResult.baseModules) {
      baseAncestors.add(parent);
      for (const grand of ctx.ancestors.get(parent) ?? []) baseAncestors.add(grand);
    }
    ctx.ancestors.set(base, baseAncestors);
    ctx.processedBaseModules.push(base);
    ctx.exports.set(base, exportedDefinitionsOf(baseResult));
  }
}

function verifyBaseChainOrder(processedBaseModules: string[], ancestors: Map<string, Set<string>>): void {
  for (let i = 1; i < processedBaseModules.length; i++) {
    const prev = processedBaseModules[i - 1]!;
    const curr = processedBaseModules[i]!;
    if (!ancestors.get(curr)?.has(prev)) {
      throw new PlainSyntaxError(`Plain syntax error: There must be a fixed order how base modules are dependent (${curr}).`);
    }
  }
}

// :Plain: defaults: exports=new Map(); func-id: inherit-modules
export function processBaseModules(
  baseModules: string[],
  templateDirs: string[],
  processedBaseModules: string[],
  modulesTrace: string[],
  exports: Map<string, AnyNode[]> = new Map(),
): AnyNode[] {
  const ancestors = new Map<string, Set<string>>();
  collectBaseAncestors(baseModules, modulesTrace, { templateDirs, processedBaseModules, exports, ancestors });
  verifyBaseChainOrder(processedBaseModules, ancestors);

  const directExports: AnyNode[] = [];
  for (const base of baseModules) {
    directExports.push(...(exports.get(base) ?? []));
  }
  return directExports;
}

// :Plain: func-id: inherit-modules
export function processExportedDefinitions(plainSource: ParsedPlainSource, exportedDefinitions: AnyNode[]): void {
  if (exportedDefinitions.length === 0) return;
  if (!plainSource[DEFINITIONS]) plainSource[DEFINITIONS] = { children: [] };
  const section = plainSource[DEFINITIONS] as Section;
  const existing = new Set(section.children.map((child) => renderToMarkdown(child).trim()));
  for (const node of exportedDefinitions) {
    const trimmed = renderToMarkdown(node).trim();
    if (!existing.has(trimmed)) {
      existing.add(trimmed);
      section.children.push(node);
    }
  }
}

function readEntryText(plainSourceFileName: string, templateDirs: string[], moduleName: string): { text: string; entryDir: string } {
  if (isAbsolute(plainSourceFileName)) {
    const entryDir = dirname(plainSourceFileName);
    const text = openFrom([entryDir], basename(plainSourceFileName));
    if (text === null) {
      throw new ModuleDoesNotExistError(`Module does not exist (${moduleName}).`);
    }
    const blob = findLargeBase64Blob(text);
    if (blob) {
      throw new UnsupportedBase64Content(
        `Module '${moduleName}' contains a base64-encoded blob (${blob.length} characters) inlined in the memento. ` +
          "This is not supported. Remove the base64 data from the .plain file or if necessary, include the binary file path in the memento.",
      );
    }
    return { text, entryDir };
  }
  const resolved = findIn(templateDirs, plainSourceFileName);
  const text = readModulePlainSource(moduleName, templateDirs);
  return { text, entryDir: resolved ? dirname(resolved) : dirname(resolve(plainSourceFileName)) };
}

function validateParsedModule(result: PlainFileParseResult, moduleName: string, allowNoFunctionalities: boolean): void {
  if (result.requiredConcepts.length > 0) {
    throw new PlainSyntaxError(`Plain syntax error: Not all required concepts were defined. Missing required concepts: ${result.requiredConcepts.join(", ")}.`);
  }
  const hasFuncSection = hasFunctionalSpecsSection(result.plainSource);
  const funcCount = countFunctionalities(result.plainSource);
  if (!allowNoFunctionalities) {
    if (!hasFuncSection) {
      throw new MissingFunctionalitiesError(
        `Module '${moduleName}' does not have any functionality specified. At least one functionality is required for regeneration.`,
      );
    }
    if (funcCount === 0) {
      throw new PlainSyntaxError(
        `Plain syntax error: Module '${moduleName}' has a '${FUNCTIONAL_REQUIREMENTS}' section without a \`# <func-id>\` heading. ${OUTDATED_FUNCTIONALITY_SYNTAX_HINT}`,
      );
    }
  }
  validateFunctionalitiesHaveImplementationReqs(result.plainSource, moduleName, result.baseModules.length > 0);
}

function collectInheritedSpecs(baseOrder: string[], baseTrees: Map<string, MarshalledPlainSource>): InheritedFunctionalSpecItem[] {
  const inherited: InheritedFunctionalSpecItem[] = [];
  const seen = new Set<string>();
  for (const name of baseOrder) {
    const tree = baseTrees.get(name);
    if (!tree) continue;
    for (const spec of getFunctionalSpecs(tree)) {
      const key = `${name}\0${spec.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      inherited.push({ ...spec, module: name });
    }
  }
  return inherited;
}

function parseSingleModule(
  plainSourceFileName: string,
  templateDirs: string[],
  options: ParseOptions,
  parsedBaseTrees: Map<string, MarshalledPlainSource>,
): { parsed: ParsedModule; baseOrder: string[]; entryDir: string } {
  const suffix = extname(plainSourceFileName);
  if (suffix !== PLAIN_SOURCE_FILE_EXTENSION) {
    throw new PlainSyntaxError(`Plain syntax error: Invalid plain file extension: ${suffix}. Expected: ${PLAIN_SOURCE_FILE_EXTENSION}.`);
  }
  const moduleName = getModuleNameFromFilename(plainSourceFileName);
  const { text, entryDir } = readEntryText(plainSourceFileName, templateDirs, moduleName);
  const codeVariables: Record<string, Record<string, string>> = {};
  const result = parsePlainSource(text, codeVariables, templateDirs, [], [], moduleName);

  const baseOrder: string[] = [];
  const exportedDefs = processBaseModules(result.baseModules, templateDirs, baseOrder, []);
  processExportedDefinitions(result.plainSource, exportedDefs);
  validateParsedModule(result, moduleName, options.allowNoFunctionalities === true);

  const marshalled = marshallPlainSource(result.plainSource);
  processCodeVariables(marshalled, codeVariables);

  const validationErrors = validateConcepts(marshalled);
  if (validationErrors.length > 0) {
    const msg = `Found ${validationErrors.length} errors in the plain file:\n${validationErrors.join("\n")}`;
    throw new PlainSyntaxError(`Plain syntax error: ${msg}`);
  }

  const defs = getSectionItems(marshalled, DEFINITIONS);
  if (defs && defs.length > 1) sortDefinitions(defs);

  for (const baseName of baseOrder) {
    if (!parsedBaseTrees.has(baseName)) {
      const baseFile = getFilenameFromModuleName(baseName);
      const { parsed: baseParsed } = parseSingleModule(baseFile, templateDirs, { allowNoFunctionalities: true }, parsedBaseTrees);
      parsedBaseTrees.set(baseName, baseParsed[1]);
    }
  }
  const inherited = collectInheritedSpecs(baseOrder, parsedBaseTrees);
  if (inherited.length > 0) marshalled[BASE_FUNCTIONAL_SPECS] = inherited;

  return { parsed: [moduleName, marshalled, result.baseModules], baseOrder, entryDir };
}

// :Plain: defaults: options={}; func-id: parse-module
export function plainFileParser(plainSourceFileName: string, templateDirs: string[], options: ParseOptions = {}): [string, MarshalledPlainSource, string[]] {
  const tests = options.testDir !== undefined ? `${resolve(options.testDir)}${options.requireTestPlainFiles === true ? "!" : ""}` : "";
  const key = `${options.allowNoFunctionalities ? "any" : "regenerable"}\0${process.cwd()}\0${templateDirs.join("\0")}\0${plainSourceFileName}\0${tests}`;
  return cachedModule(key, templateDirs, options.testDir, () => {
    const baseTrees = new Map<string, MarshalledPlainSource>();
    const { parsed, baseOrder, entryDir } = parseSingleModule(plainSourceFileName, templateDirs, options, baseTrees);
    if (options.testDir !== undefined) {
      const chain: Array<[string, MarshalledPlainSource]> = [
        ...baseOrder.map((name): [string, MarshalledPlainSource] => [name, baseTrees.get(name)!]),
        [parsed[0], parsed[1]],
      ];
      const testDirs = chain.map(([name]) => join(options.testDir!, name));
      const bound = bindTestPlainFiles(chain, testDirs, templateDirs, entryDir);
      if (options.requireTestPlainFiles) checkTestPlainFiles(chain, bound);
    }
    return parsed;
  });
}

// :Plain: defaults: options={}; func-id: inherit-modules
export function parseModuleChain(plainSourceFileName: string, templateDirs: string[], options: ParseOptions = {}): Array<[string, MarshalledPlainSource]> {
  return withParseCache(() => {
    const baseTrees = new Map<string, MarshalledPlainSource>();
    const { parsed, baseOrder } = parseSingleModule(plainSourceFileName, templateDirs, options, baseTrees);
    return [...baseOrder.map((name): [string, MarshalledPlainSource] => [name, baseTrees.get(name)!]), [parsed[0], parsed[1]]];
  });
}
