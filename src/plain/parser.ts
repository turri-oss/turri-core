/**
 * Main `.plain` module parser: directives, Liquid expansion, Markdown sections,
 * imports, inheritance, concept validation, and test binding.
 * Implements `plain:parse-module`, `plain:import-templates`, `plain:inherit-modules`,
 * `plain:find-files`, `plain:track-links`, and `plain:reuse-parses`.
 */

import path from "node:path";
import { DEFAULT_CONCEPTS, extractConceptsFromDefinition, extractConceptsFromText, sortDefinitions, validateConcepts } from "./concepts.ts";
import {
  ImportedModuleWithFunctionalitiesError,
  MissingFunctionalitiesError,
  ModuleDoesNotExistError,
  PlainSyntaxError,
  UnsupportedBase64Content,
} from "./errors.ts";
import { findIn, findLargeBase64Blob, getLoadedTemplates, isFile, openFrom } from "./files.ts";
import { missingLinkError } from "./link-errors.ts";
import { resolveLinkedResource } from "./linked-resources.ts";
import {
  BASE_DIRECTIVE,
  EXPORTED_CONCEPTS_DIRECTIVE,
  IMPORTS_DIRECTIVE,
  PLAIN_SOURCE_FILE_EXTENSION,
  REQUIRED_CONCEPTS_DIRECTIVE,
  readPlainSourceMetadata,
  restoreStrippedLines,
  type FrontmatterPost,
} from "./frontmatter.ts";
import { renderPlainSource } from "./liquid.ts";
import { getRawText, lineNumber, parseMarkdown, removeQuotes, traverse, type AnyNode, type LinkedResource } from "./markdown.ts";
import { marshallPlainSource, processCodeVariables } from "./marshall.ts";
import {
  BASE_FUNCTIONAL_SPECS,
  DEFINITIONS,
  FUNCTIONAL_REQUIREMENTS,
  LIST_SECTION_HEADINGS,
  TEST_PLAIN_FILES,
  type FunctionalSpecItem,
  type InheritedFunctionalSpecItem,
  type MarshalledPlainSource,
  type MementoItem,
  type TestPlainFileBinding,
} from "./memento.ts";
import { cachedModule, keptForParse } from "./parse-cache.ts";
import {
  checkNoTestSections,
  countFunctionalities,
  functionalitiesOf,
  newPlainSource,
  readSections,
  sectionOf,
  syntaxErrorAt,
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

// plain:parse-module: convert module name to `.plain` filename
export function getFilenameFromModuleName(moduleName: string): string {
  const normalized = moduleName.replace(/\\/g, "/");
  return normalized.endsWith(PLAIN_SOURCE_FILE_EXTENSION) ? normalized : `${normalized}${PLAIN_SOURCE_FILE_EXTENSION}`;
}

// plain:parse-module: convert `.plain` filename to module name
export function getModuleNameFromFilename(filename: string): string {
  const base = path.basename(filename);
  return base.endsWith(PLAIN_SOURCE_FILE_EXTENSION) ? base.slice(0, -PLAIN_SOURCE_FILE_EXTENSION.length) : base;
}

// plain:find-files: locate a module's `.plain` file
export function modulePlainFile(moduleName: string, templateDirs: string[]): string | null {
  if (isStdlibModule(moduleName)) {
    return stdlibModuleFile(moduleName);
  }
  const fileName = getFilenameFromModuleName(moduleName);
  for (const dir of templateDirs) {
    const candidate = path.join(dir, fileName);
    if (openFrom([dir], fileName) !== null) {
      return candidate;
    }
  }
  return null;
}

// plain:find-files: read a module's `.plain` source text and check for large base64 blobs
export function readModulePlainSource(moduleName: string, templateDirs: string[]): string {
  let content: string | null = null;
  if (isStdlibModule(moduleName)) {
    content = readStdlibModule(moduleName, templateDirs);
  } else {
    const fileName = getFilenameFromModuleName(moduleName);
    content = openFrom(templateDirs, fileName);
  }
  if (content === null) {
    throw new ModuleDoesNotExistError(`Module does not exist (${moduleName}).`);
  }
  const blob = findLargeBase64Blob(content);
  if (blob !== null) {
    throw new UnsupportedBase64Content(`Unsupported base64 content in module '${moduleName}' (${blob.length} characters).`);
  }
  return content;
}

function validateSingleLink(link: AnyNode, templateDirs: string[], moduleName?: string): LinkedResource {
  const children = link.children ?? [];
  if (children.length !== 1) {
    throw new PlainSyntaxError(`Plain syntax error: ${syntaxErrorAt(lineNumber(link), moduleName)}link must have a single child.`);
  }
  const label = getRawText(children[0]!);
  const target = typeof link.url === "string" ? link.url : "";
  if (!target || path.isAbsolute(target) || /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(target)) {
    throw new PlainSyntaxError(`Plain syntax error: ${syntaxErrorAt(lineNumber(link), moduleName)}link target '${target}' must be a relative path.`);
  }
  if (target.endsWith(PLAIN_SOURCE_FILE_EXTENSION)) {
    throw new PlainSyntaxError(
      `Plain syntax error: ${syntaxErrorAt(lineNumber(link), moduleName)}link target '${target}' cannot be a ${PLAIN_SOURCE_FILE_EXTENSION} file.`,
    );
  }
  if (!resolveLinkedResource(templateDirs, target)) {
    throw missingLinkError(target, templateDirs);
  }
  return { text: label, target };
}

function validateAndCollectLinks(nodes: AnyNode[], templateDirs: string[], moduleName?: string): LinkedResource[] {
  const collected: LinkedResource[] = [];
  for (const node of nodes) {
    for (const link of traverse(node, "link")) {
      collected.push(validateSingleLink(link, templateDirs, moduleName));
    }
  }
  return collected;
}

function trackSectionLinks(plainSource: ParsedPlainSource, templateDirs: string[], moduleName?: string): void {
  for (const heading of LIST_SECTION_HEADINGS) {
    const sec = sectionOf(plainSource, heading);
    if (!sec) continue;
    for (const item of sec.children) {
      const links = validateAndCollectLinks([item], templateDirs, moduleName);
      if (links.length > 0) {
        item.linked_resources = links;
      }
    }
  }
  for (const fn of functionalitiesOf(plainSource)) {
    fn.linkedResources = validateAndCollectLinks(fn.body, templateDirs, moduleName);
  }
}

// plain:import-templates: parse a module's source text, expanding Liquid and merging imports depth-first
interface MergeImportArgs {
  imp: string;
  codeVariables: Record<string, Record<string, string>>;
  templateDirs: string[];
  importedModules: string[];
  nextTrace: string[];
  mergedSource: ReturnType<typeof newPlainSource>;
  importedFrom: Map<AnyNode, string>;
}

function mergeImportedModule(args: MergeImportArgs): string[] {
  const { imp, codeVariables, templateDirs, importedModules, nextTrace, mergedSource, importedFrom } = args;
  if (nextTrace.includes(imp)) {
    throw new PlainSyntaxError(`Plain syntax error: Circular import detected: ${[...nextTrace, imp].join(" -> ")}.`);
  }
  if (importedModules.includes(imp)) return [];
  importedModules.push(imp);
  const impResult = parsePlainFile(imp, codeVariables, templateDirs, importedModules, nextTrace);
  if (countFunctionalities(impResult.plainSource) > 0) {
    throw new ImportedModuleWithFunctionalitiesError(`Imported module '${imp}' cannot declare functional specs.`);
  }
  for (const heading of LIST_SECTION_HEADINGS) {
    const impSec = sectionOf(impResult.plainSource, heading);
    if (!impSec || impSec.children.length === 0) continue;
    let targetSec = sectionOf(mergedSource, heading);
    if (!targetSec) {
      targetSec = { children: [] };
      mergedSource[heading] = targetSec;
    }
    for (const item of impSec.children) {
      targetSec.children.push(item);
      if (!importedFrom.has(item)) {
        importedFrom.set(item, impResult.importedFrom.get(item) ?? imp);
      }
    }
  }
  return impResult.requiredConcepts;
}

function checkImportedRequiredConcepts(
  importedRequired: string[],
  plainSourceObj: { metadata: Record<string, unknown> },
  mergedSource: ParsedPlainSource,
  moduleName?: string,
): void {
  if (importedRequired.length === 0 || REQUIRED_CONCEPTS_DIRECTIVE in plainSourceObj.metadata) return;
  const mergedDefined = new Set<string>();
  for (const item of sectionOf(mergedSource, DEFINITIONS)?.children ?? []) {
    const [names] = extractConceptsFromDefinition(getRawText(item));
    for (const n of names) mergedDefined.add(n);
  }
  const unresolved = importedRequired.filter((req) => {
    const [names] = extractConceptsFromDefinition(req);
    return names.some((n) => !mergedDefined.has(n));
  });
  if (unresolved.length > 0) {
    throw new PlainSyntaxError(
      `Plain syntax error: Module '${moduleName ?? "<unknown>"}' does not satisfy imported required concepts: ${unresolved.join(", ")}.`,
    );
  }
}

export function parsePlainSource(
  plainSourceText: string,
  codeVariables: Record<string, Record<string, string>>,
  templateDirs: string[],
  importedModules: string[],
  modulesTrace: string[],
  moduleName?: string,
): PlainFileParseResult {
  const plainSourceObj = readPlainSourceMetadata(plainSourceText, moduleName);
  const restored = restoreStrippedLines(plainSourceText, plainSourceObj.content);
  const [, loadedTemplates] = getLoadedTemplates(templateDirs, restored, moduleName);
  const rendered = renderPlainSource(restored, loadedTemplates, codeVariables);

  checkNoTestSections(rendered, moduleName);

  const doc = parseMarkdown(rendered);
  removeQuotes(doc);

  const localSource = newPlainSource();
  readSections(localSource, doc, moduleName);
  trackSectionLinks(localSource, templateDirs, moduleName);

  const mergedSource = newPlainSource();
  const importedFrom = new Map<AnyNode, string>();

  const importsList = (plainSourceObj.metadata[IMPORTS_DIRECTIVE] as string[] | undefined) ?? [];
  const nextTrace = moduleName ? [...modulesTrace, moduleName] : [...modulesTrace];
  const importedRequired: string[] = [];

  for (const imp of importsList) {
    importedRequired.push(...mergeImportedModule({ imp, codeVariables, templateDirs, importedModules, nextTrace, mergedSource, importedFrom }));
  }

  // Append local items after imported items
  for (const heading of LIST_SECTION_HEADINGS) {
    const localSec = sectionOf(localSource, heading);
    if (!localSec || localSec.children.length === 0) continue;
    let targetSec = sectionOf(mergedSource, heading);
    if (!targetSec) {
      targetSec = { children: [] };
      mergedSource[heading] = targetSec;
    }
    for (const item of localSec.children) {
      targetSec.children.push(item);
    }
  }

  mergedSource[FUNCTIONAL_REQUIREMENTS] = functionalitiesOf(localSource);

  const baseModules = (plainSourceObj.metadata[BASE_DIRECTIVE] as string[] | undefined) ?? [];
  const requiredConcepts = (plainSourceObj.metadata[REQUIRED_CONCEPTS_DIRECTIVE] as string[] | undefined) ?? [];

  checkImportedRequiredConcepts(importedRequired, plainSourceObj, mergedSource, moduleName);

  return {
    plainSource: mergedSource,
    plainSourceObj,
    baseModules,
    requiredConcepts,
    importedFrom,
  };
}

// plain:import-templates: read and parse a module file by name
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

// plain:reuse-parses: share a parsed file result within an active parse scope
export function sharedPlainFileParse(moduleName: string, templateDirs: string[]): PlainFileParseResult {
  const key = `file:${moduleName}:${templateDirs.join("|")}`;
  return keptForParse(key, () => parsePlainFile(moduleName, {}, templateDirs, [], []));
}

// plain:inherit-modules: extract exported definitions from a parsed module
function collectExportedDependencies(exportedNames: Set<string>, children: AnyNode[]): Set<AnyNode> {
  const defByConcept = new Map<string, AnyNode>();
  for (const item of children) {
    const [defs] = extractConceptsFromDefinition(getRawText(item));
    for (const c of defs) defByConcept.set(c, item);
  }
  const neededItems = new Set<AnyNode>();
  const visitedConcepts = new Set<string>();
  const queue = Array.from(exportedNames);
  while (queue.length > 0) {
    const c = queue.shift()!;
    if (visitedConcepts.has(c)) continue;
    visitedConcepts.add(c);
    const item = defByConcept.get(c);
    if (!item) continue;
    neededItems.add(item);
    for (const ref of extractConceptsFromText(getRawText(item))) {
      if (!visitedConcepts.has(ref)) queue.push(ref);
    }
  }
  return neededItems;
}

export function exportedDefinitionsOf(result: PlainFileParseResult): AnyNode[] {
  const exportedDirectives = result.plainSourceObj.metadata[EXPORTED_CONCEPTS_DIRECTIVE] as string[] | undefined;
  if (!exportedDirectives || exportedDirectives.length === 0) {
    return [];
  }
  const exportedNames = new Set<string>();
  for (const d of exportedDirectives) {
    const [defs] = extractConceptsFromDefinition(d);
    for (const c of defs) exportedNames.add(c);
  }
  const defsSec = sectionOf(result.plainSource, DEFINITIONS);
  if (!defsSec) return [];

  const neededItems = collectExportedDependencies(exportedNames, defsSec.children);
  return defsSec.children.filter((item) => neededItems.has(item));
}

// plain:inherit-modules: collect exported definitions from base modules
export function processBaseModules(
  baseModules: string[],
  templateDirs: string[],
  processedBaseModules: string[],
  modulesTrace: string[],
  exports: Map<string, AnyNode[]> = new Map(),
): AnyNode[] {
  const ancestorsMap = new Map<string, Set<string>>();
  const collected: AnyNode[] = [];
  const walk = (mods: string[], trace: string[]): void => {
    for (let i = 0; i < mods.length; i++) {
      const base = mods[i]!;
      if (trace.includes(base)) {
        throw new PlainSyntaxError(`Plain syntax error: Circular base module detected: ${trace.at(-1) ?? base}.`);
      }
      if (!processedBaseModules.includes(base)) {
        processedBaseModules.push(base);
        const baseResult = sharedPlainFileParse(base, templateDirs);
        walk(baseResult.baseModules, [...trace, base]);
        const baseAncestors = new Set<string>(baseResult.baseModules);
        for (const b of baseResult.baseModules) {
          for (const a of ancestorsMap.get(b) ?? []) baseAncestors.add(a);
        }
        ancestorsMap.set(base, baseAncestors);
        const baseExports = exportedDefinitionsOf(baseResult);
        exports.set(base, baseExports);
      }
      if (i > 0 && !ancestorsMap.get(base)?.has(mods[i - 1]!)) {
        throw new PlainSyntaxError(`Plain syntax error: Base modules '${mods[i - 1]!}' and '${base}' do not form a single ordered chain.`);
      }
    }
  };
  walk(baseModules, modulesTrace);
  for (const base of baseModules) {
    collected.push(...(exports.get(base) ?? []));
  }
  return collected;
}

// plain:inherit-modules: append exported definitions after entry's imports and local definitions, suppressing identical trimmed definitions
export function processExportedDefinitions(plainSource: ParsedPlainSource, exportedDefinitions: AnyNode[]): void {
  if (exportedDefinitions.length === 0) return;
  let defsSec = sectionOf(plainSource, DEFINITIONS);
  if (!defsSec) {
    defsSec = { children: [] };
    plainSource[DEFINITIONS] = defsSec;
  }
  const existingTexts = new Set(defsSec.children.map((n) => getRawText(n).trim()));
  const toAppend: AnyNode[] = [];
  for (const node of exportedDefinitions) {
    const text = getRawText(node).trim();
    if (!existingTexts.has(text)) {
      existingTexts.add(text);
      toAppend.push(node);
    }
  }
  defsSec.children = [...defsSec.children, ...toAppend];
}

// plain:parse-module: parse an entry `.plain` file into [moduleName, ModuleTree, baseModules]
function validateExportedConcepts(exportedDirectives: string[] | undefined, moduleName: string, localAndImportedNames: Set<string>): void {
  if (!exportedDirectives) return;
  for (const d of exportedDirectives) {
    const [names] = extractConceptsFromDefinition(d);
    for (const n of names) {
      if (DEFAULT_CONCEPTS.has(n)) {
        throw new PlainSyntaxError(`Plain syntax error: Module '${moduleName}' cannot export built-in concept ${n}.`);
      }
      if (!localAndImportedNames.has(n)) {
        throw new PlainSyntaxError(`Plain syntax error: Module '${moduleName}' cannot export undefined or inherited concept ${n}.`);
      }
    }
  }
}

function collectAncestors(baseModules: string[], templateDirs: string[], options: ParseOptions): Array<[string, MarshalledPlainSource]> {
  const ancestors: Array<[string, MarshalledPlainSource]> = [];
  if (baseModules.length === 0) return ancestors;
  const visitedAncestors = new Set<string>();
  const visitAncestor = (mod: string): void => {
    if (visitedAncestors.has(mod)) return;
    visitedAncestors.add(mod);
    const modPath = findIn(templateDirs, `${mod}${PLAIN_SOURCE_FILE_EXTENSION}`) ?? `${mod}${PLAIN_SOURCE_FILE_EXTENSION}`;
    const [, modTree, modBases] = plainFileParser(modPath, templateDirs, { ...options, testDir: undefined });
    for (const b of modBases) visitAncestor(b);
    ancestors.push([mod, modTree]);
  };
  for (const b of baseModules) visitAncestor(b);
  return ancestors;
}

function resolveEntryDir(plainSourceFileName: string, moduleName: string, templateDirs: string[]): string {
  const resolvedEntry = isFile(plainSourceFileName) ? path.resolve(plainSourceFileName) : findIn(templateDirs, `${moduleName}${PLAIN_SOURCE_FILE_EXTENSION}`);
  return path.dirname(resolvedEntry ? path.resolve(resolvedEntry) : path.resolve(plainSourceFileName));
}

function attachAncestorsAndTests(
  ctx: { moduleName: string; marshalled: MarshalledPlainSource; baseModules: string[] },
  plainSourceFileName: string,
  templateDirs: string[],
  options: ParseOptions,
): void {
  const ancestors = collectAncestors(ctx.baseModules, templateDirs, options);

  if (options.testDir) {
    const entryDir = resolveEntryDir(plainSourceFileName, ctx.moduleName, templateDirs);
    const fullChain: Array<[string, MarshalledPlainSource]> = [...ancestors, [ctx.moduleName, ctx.marshalled]];
    const testSubdirs = fullChain.map(([mod]) => path.join(options.testDir!, mod));
    const bound = bindTestPlainFiles(fullChain, testSubdirs, templateDirs, entryDir);
    if (options.requireTestPlainFiles) {
      checkTestPlainFiles(fullChain, bound);
    }
    const bindings: Record<string, TestPlainFileBinding> = {};
    for (const b of bound) {
      bindings[b.name] = { module: b.parsed.module, func_id: b.parsed.funcId };
    }
    ctx.marshalled[TEST_PLAIN_FILES] = bindings;
  }

  if (ancestors.length > 0) {
    const inherited: InheritedFunctionalSpecItem[] = [];
    for (const [modName, modTree] of ancestors) {
      const funcs = (modTree[FUNCTIONAL_REQUIREMENTS] as FunctionalSpecItem[] | undefined) ?? [];
      for (const fn of funcs) inherited.push({ ...fn, module: modName });
    }
    if (inherited.length > 0) ctx.marshalled[BASE_FUNCTIONAL_SPECS] = inherited;
  }
}

export function plainFileParser(plainSourceFileName: string, templateDirs: string[], options: ParseOptions = {}): [string, MarshalledPlainSource, string[]] {
  const moduleName = getModuleNameFromFilename(plainSourceFileName);
  const cacheKey = `${path.resolve(plainSourceFileName)}|${templateDirs.join("|")}|${JSON.stringify(options)}`;

  return cachedModule(cacheKey, templateDirs, options.testDir, () => {
    const codeVariables: Record<string, Record<string, string>> = {};
    const result = parsePlainFile(moduleName, codeVariables, templateDirs, [], []);

    if (!options.allowNoFunctionalities && countFunctionalities(result.plainSource) === 0) {
      throw new MissingFunctionalitiesError(`Module '${moduleName}' has no functional specs.`);
    }

    validateFunctionalitiesHaveImplementationReqs(result.plainSource, moduleName, result.baseModules.length > 0);

    const exportedDefs = processBaseModules(result.baseModules, templateDirs, [], [moduleName]);
    processExportedDefinitions(result.plainSource, exportedDefs);

    const marshalled = marshallPlainSource(result.plainSource);
    processCodeVariables(marshalled, codeVariables);

    const defs = marshalled[DEFINITIONS] as MementoItem[] | undefined;
    if (Array.isArray(defs)) {
      sortDefinitions(defs);
    }

    // Validate exported_concepts do not name built-ins
    const localAndImportedNames = new Set<string>();
    for (const item of sectionOf(result.plainSource, DEFINITIONS)?.children ?? []) {
      const [names] = extractConceptsFromDefinition(getRawText(item));
      for (const n of names) localAndImportedNames.add(n);
    }

    const unresolvedReqs = result.requiredConcepts.filter((req) => {
      const [names] = extractConceptsFromDefinition(req);
      return names.some((n) => !localAndImportedNames.has(n));
    });
    if (unresolvedReqs.length > 0) {
      throw new PlainSyntaxError(`Plain syntax error: Module '${moduleName}' has unresolved required concepts: ${unresolvedReqs.join(", ")}.`);
    }

    const exportedDirectives = result.plainSourceObj.metadata[EXPORTED_CONCEPTS_DIRECTIVE] as string[] | undefined;
    validateExportedConcepts(exportedDirectives, moduleName, localAndImportedNames);

    const conceptErrors = validateConcepts(marshalled);
    if (conceptErrors.length > 0) {
      throw new PlainSyntaxError(`Plain syntax error: ${conceptErrors.join("\n")}`);
    }

    attachAncestorsAndTests({ moduleName, marshalled, baseModules: result.baseModules }, plainSourceFileName, templateDirs, options);

    return [moduleName, marshalled, result.baseModules];
  });
}

// plain:inherit-modules: parse a module and its base chain ancestor-first
export function parseModuleChain(plainSourceFileName: string, templateDirs: string[], options: ParseOptions = {}): Array<[string, MarshalledPlainSource]> {
  const [entryName, entryTree, entryBases] = plainFileParser(plainSourceFileName, templateDirs, {
    ...options,
    testDir: undefined,
    requireTestPlainFiles: false,
  });

  const chain: Array<[string, MarshalledPlainSource]> = [];
  const visited = new Set<string>();

  const visit = (modName: string, bases: string[], tree: MarshalledPlainSource): void => {
    if (visited.has(modName)) return;
    visited.add(modName);
    for (const b of bases) {
      if (!visited.has(b)) {
        const [, bTree, bBases] = plainFileParser(getFilenameFromModuleName(b), templateDirs, {
          allowNoFunctionalities: true,
        });
        visit(b, bBases, bTree);
      }
    }
    chain.push([modName, tree]);
  };

  visit(entryName, entryBases, entryTree);

  // Accumulate inherited functional specs onto entryTree
  const inherited: InheritedFunctionalSpecItem[] = [];
  for (const [modName, tree] of chain) {
    if (modName === entryName) continue;
    const funcs = (tree[FUNCTIONAL_REQUIREMENTS] as FunctionalSpecItem[] | undefined) ?? [];
    for (const fn of funcs) {
      inherited.push({ ...fn, module: modName });
    }
  }
  if (inherited.length > 0) {
    entryTree[BASE_FUNCTIONAL_SPECS] = inherited;
  }

  return chain;
}
