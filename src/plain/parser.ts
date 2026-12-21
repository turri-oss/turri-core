import { resolve, join, extname, isAbsolute, basename } from "node:path";
import { extractConceptsFromDefinition, DEFAULT_CONCEPTS, findConceptDefinitionsInPlainSource, validateConcepts, sortDefinitions } from "./concepts.ts";
import {
  PlainSyntaxError,
  ImportedModuleWithFunctionalitiesError,
  ModuleDoesNotExistError,
  UnsupportedBase64Content,
  MissingFunctionalitiesError,
} from "./errors.ts";
import { getLoadedTemplates, findIn, openFrom, findLargeBase64Blob, type Reads, readsHold, addReads, noteReads } from "./files.ts";
import { renderPlainSource } from "./liquid.ts";
import { isStdlibModule, stdlibModuleFile, readStdlibModule } from "./stdlib.ts";
import { type AnyNode, parseMarkdown, removeQuotes, renderToMarkdown } from "./markdown.ts";
import {
  LIST_SECTION_HEADINGS,
  ALLOWED_IMPORT_SPECIFICATION_HEADINGS,
  DEFINITIONS,
  type MarshalledPlainSource,
  type FunctionalSpecItem,
  getFunctionalSpecs,
  BASE_FUNCTIONAL_SPECS,
  type InheritedSpecificationItem,
  CONFORMANCE_TESTS,
  ACCEPTANCE_TESTS,
  TEST_PLAIN_FILES,
  type TestPlainFileBinding,
  FUNCTIONAL_REQUIREMENTS,
  getSpecificationItems,
} from "./spec.ts";
import { bindTestPlainFiles, checkTestPlainFiles } from "./test-bindings.ts";
import {
  type ParsedPlainSource,
  hasFunctionalSpecsSection,
  sectionOf,
  newPlainSource,
  checkNoTestSections,
  readSections,
  countFunctionalities,
  validateFunctionalitiesHaveImplementationReqs,
} from "./sections.ts";
import {
  type FrontmatterPost,
  PLAIN_SOURCE_FILE_EXTENSION,
  REQUIRED_CONCEPTS_DIRECTIVE,
  normalizeLineEndings,
  readPlainSourceMetadata,
  IMPORTS_DIRECTIVE,
  restoreStrippedLines,
  EXPORTED_CONCEPTS_DIRECTIVE,
  BASE_DIRECTIVE,
  OUTDATED_FUNCTIONALITY_SYNTAX_HINT,
} from "./frontmatter.ts";
import { cachedModule, withParseCache, type ParsedModule } from "./parse-cache.ts";
import { checkForLinkedResources } from "./linked-resources.ts";
import { marshallPlainSource, processCodeVariables } from "./marshall.ts";

export interface PlainFileParseResult {
  plainSource: ParsedPlainSource;
  plainSourceObj: FrontmatterPost;
  baseModules: string[];
  requiredConcepts: string[];
  /** The items its imports brought into its sections, each with the module it is written in. turri's: the Python parser does not keep it. */
  importedFrom: Map<AnyNode, string>;
}

export function getFilenameFromModuleName(moduleName: string): string {
  return `${moduleName}${PLAIN_SOURCE_FILE_EXTENSION}`;
}

export function getModuleNameFromFilename(filename: string): string {
  return filename.split(PLAIN_SOURCE_FILE_EXTENSION).join("");
}

function processImports(
  plainSource: ParsedPlainSource,
  imports: string[],
  codeVariables: Record<string, Record<string, string>>,
  templateDirs: string[],
  importedModules: string[],
  modulesTrace: string[],
  importedFrom: Map<AnyNode, string>,
): string[] {
  const requiredConcepts: string[] = [];

  for (const moduleName of imports) {
    if (modulesTrace.includes(moduleName)) {
      throw new PlainSyntaxError(`Plain syntax error: Circular import detected: ${moduleName}.`);
    }
    if (importedModules.includes(moduleName)) continue;

    const result = parsePlainFile(moduleName, codeVariables, templateDirs, importedModules, modulesTrace);

    if (hasFunctionalSpecsSection(result.plainSource)) {
      throw new ImportedModuleWithFunctionalitiesError(
        `Module '${moduleName}' is imported but contains functional specs. ` +
          "Imported modules may only provide definitions, implementation reqs, and test reqs — " +
          "use 'base' instead of 'imports' if this module's functionalities should be built on.",
      );
    }

    for (const heading of LIST_SECTION_HEADINGS) {
      for (const item of sectionOf(result.plainSource, heading)?.children ?? []) importedFrom.set(item, result.importedFrom.get(item) ?? moduleName);
    }

    for (const heading of Object.keys(result.plainSource)) {
      if (!ALLOWED_IMPORT_SPECIFICATION_HEADINGS.includes(heading)) {
        throw new PlainSyntaxError(
          `Plain syntax error: Invalid specification heading (\`${heading}\`). ` + `Allowed headings: ${ALLOWED_IMPORT_SPECIFICATION_HEADINGS.join(", ")}`,
        );
      }

      if (plainSource[heading] == null) {
        plainSource[heading] = result.plainSource[heading] ?? null;
      } else if (result.plainSource[heading] != null) {
        sectionOf(plainSource, heading)!.children.push(...sectionOf(result.plainSource, heading)!.children);
      }
    }

    if (REQUIRED_CONCEPTS_DIRECTIVE in result.plainSourceObj.metadata) {
      for (const item of result.plainSourceObj.metadata[REQUIRED_CONCEPTS_DIRECTIVE] as string[]) {
        const [newConcepts] = extractConceptsFromDefinition(item);
        requiredConcepts.push(...newConcepts);
      }
      requiredConcepts.push(...result.requiredConcepts);
    }

    importedModules.push(moduleName);
  }

  return requiredConcepts;
}

export function parsePlainSource(
  plainSourceText: string,
  codeVariables: Record<string, Record<string, string>>,
  templateDirs: string[],
  importedModules: string[],
  modulesTrace: string[],
  moduleName?: string,
): PlainFileParseResult {
  plainSourceText = normalizeLineEndings(plainSourceText);

  const plainSourceObj = readPlainSourceMetadata(plainSourceText, moduleName);
  const plainSource = newPlainSource();

  let requiredConcepts: string[] = [];
  const importedFrom = new Map<AnyNode, string>();
  if (IMPORTS_DIRECTIVE in plainSourceObj.metadata) {
    requiredConcepts = processImports(
      plainSource,
      plainSourceObj.metadata[IMPORTS_DIRECTIVE] as string[],
      codeVariables,
      templateDirs,
      importedModules,
      modulesTrace,
      importedFrom,
    );
  }

  const [, loadedTemplates] = getLoadedTemplates(templateDirs, plainSourceText, moduleName);
  const plainSourceContent = restoreStrippedLines(plainSourceText, plainSourceObj.content);
  const plainSourceFullText = renderPlainSource(plainSourceContent, loadedTemplates, codeVariables);

  checkNoTestSections(plainSourceFullText, moduleName);

  // Blank lines are kept as the reference keeps them, parsed inside its renderer: one BlankLine token per blank line.
  const plainFile = parseMarkdown(plainSourceFullText);
  removeQuotes(plainFile);

  readSections(plainSource, plainFile, moduleName);

  const definedConcepts = new Set<string>();
  const definitionsSection = sectionOf(plainSource, DEFINITIONS);
  if (definitionsSection) {
    for (const token of definitionsSection.children) {
      const [newConcepts] = extractConceptsFromDefinition(renderToMarkdown(token));
      for (const concept of newConcepts) {
        definedConcepts.add(concept);
        const index = requiredConcepts.indexOf(concept);
        if (index !== -1) requiredConcepts.splice(index, 1);
      }
    }
  }

  if (EXPORTED_CONCEPTS_DIRECTIVE in plainSourceObj.metadata) {
    const tracedModule = modulesTrace[modulesTrace.length - 1];
    const subject = tracedModule ? `Module '${tracedModule}'` : "Module";

    for (const entry of plainSourceObj.metadata[EXPORTED_CONCEPTS_DIRECTIVE] as string[]) {
      const [exportedConcepts, errors] = extractConceptsFromDefinition(entry);
      if (errors.length > 0) {
        throw new PlainSyntaxError(
          `Plain syntax error: ${subject} exports an invalid concept (\`${entry}\`). ` + "Expected a concept token, e.g. :ConceptName:.",
        );
      }

      for (const exportedConcept of exportedConcepts) {
        if (DEFAULT_CONCEPTS.has(exportedConcept)) {
          throw new PlainSyntaxError(
            `Plain syntax error: ${subject} cannot export default concept ${exportedConcept}. ` + "Only user-defined concepts can be exported.",
          );
        }

        if (!definedConcepts.has(exportedConcept)) {
          let message = `Plain syntax error: ${subject} exports undefined concept ${exportedConcept}.`;
          if (BASE_DIRECTIVE in plainSourceObj.metadata) {
            message +=
              " An exported concept must be defined in this module's definitions or in an " +
              "imported module; a concept inherited from a base module cannot be re-exported.";
          }
          throw new PlainSyntaxError(message);
        }
      }
    }
  }

  const baseModules = (plainSourceObj.metadata[BASE_DIRECTIVE] as string[] | undefined) ?? [];

  return { plainSource, plainSourceObj, baseModules, requiredConcepts, importedFrom };
}

/**
 * The file a module name is read from, as `readModulePlainSource` reads it - a standard library module's in turri's
 * `stdlib/`, any other's in the first template folder that has it - or null when there is none.
 */
export function modulePlainFile(moduleName: string, templateDirs: string[]): string | null {
  return isStdlibModule(moduleName) ? stdlibModuleFile(moduleName) : findIn(templateDirs, moduleName + PLAIN_SOURCE_FILE_EXTENSION);
}

export function readModulePlainSource(moduleName: string, templateDirs: string[]): string {
  // `stdlib/...` is turri's standard library, and only that - see stdlib.ts.
  const plainSourceText = isStdlibModule(moduleName)
    ? readStdlibModule(moduleName, templateDirs)
    : openFrom(templateDirs, moduleName + PLAIN_SOURCE_FILE_EXTENSION);
  if (plainSourceText === null) {
    throw new ModuleDoesNotExistError(`Module does not exist (${moduleName}).`);
  }

  const blob = findLargeBase64Blob(plainSourceText);
  if (blob !== null) {
    throw new UnsupportedBase64Content(
      `Module '${moduleName}' contains a base64-encoded blob (${blob.length} characters) ` +
        "inlined in the specification. This is not supported. " +
        "Remove the base64 data from the .plain file or if necessary, " +
        "include the binary file path in the specification.",
    );
  }

  return plainSourceText;
}

export function parsePlainFile(
  moduleName: string,
  codeVariables: Record<string, Record<string, string>>,
  templateDirs: string[],
  importedModules: string[],
  modulesTrace: string[],
): PlainFileParseResult {
  // A file parsed on its own - not an import inside another's parse, whose result hangs on what was imported before it -
  // is parsed once while nothing it read has changed: every module below a module in its chain parses each of them
  // again, and a project of long chains asked the same files thousands of times.
  const own = importedModules.length === 0 && modulesTrace.length === 0 && Object.keys(codeVariables).length === 0;
  if (!own) return parsePlainFileNow(moduleName, codeVariables, templateDirs, importedModules, modulesTrace);
  // A copy: the caller builds on what it is given.
  const copy = structuredClone(keptParse(moduleName, templateDirs));
  Object.assign(codeVariables, copy.codeVariables);
  return copy.result;
}

/** Files parsed on their own, with what each read - by working folder, template folders and module. Oldest out first. */
const keptFiles = new Map<string, { reads: Reads; parsed: KeptFile }>();

const KEPT_FILES = 500;

interface KeptFile {
  result: PlainFileParseResult;
  codeVariables: Record<string, Record<string, string>>;
}

/**
 * A module's file parsed on its own - as `parsePlainFile(moduleName, {}, templateDirs, [], [])` parses it - shared with
 * every caller, not a copy: for what only reads it. What builds on a parse asks `parsePlainFile` for its own copy.
 */
export function sharedPlainFileParse(moduleName: string, templateDirs: string[]): PlainFileParseResult {
  return keptParse(moduleName, templateDirs).result;
}

/** A file parsed on its own, as kept while what it read holds - not to be changed: copy what is built on. */
function keptParse(moduleName: string, templateDirs: string[]): KeptFile {
  const key = `${process.cwd()}\0${templateDirs.join("\0")}\0${moduleName}`;
  const kept = keptFiles.get(key);
  if (kept !== undefined && readsHold(kept.reads)) {
    addReads(undefined, kept.reads);
    return kept.parsed;
  }
  const codeVariables: Record<string, Record<string, string>> = {};
  const { value: result, reads } = noteReads(() => parsePlainFileNow(moduleName, codeVariables, templateDirs, [], []));
  const parsed = { result, codeVariables };
  keptFiles.delete(key);
  keptFiles.set(key, { reads, parsed });
  while (keptFiles.size > KEPT_FILES) keptFiles.delete(keptFiles.keys().next().value!);
  return parsed;
}

function parsePlainFileNow(
  moduleName: string,
  codeVariables: Record<string, Record<string, string>>,
  templateDirs: string[],
  importedModules: string[],
  modulesTrace: string[],
): PlainFileParseResult {
  const plainSourceText = readModulePlainSource(moduleName, templateDirs);
  return parsePlainSource(plainSourceText, codeVariables, templateDirs, importedModules, [...modulesTrace, moduleName], moduleName);
}

/**
 * Parse every base module, deepest first, without validating it - each with code variables of its own - and
 * return the definitions the direct base modules export. A module listed again right after it was walked is
 * not parsed again, and what it exports is still visible to this module. `exports` records what each module walked
 * exports, so a repeat can find it.
 */
export function processBaseModules(
  baseModules: string[],
  templateDirs: string[],
  processedBaseModules: string[],
  modulesTrace: string[],
  exports: Map<string, AnyNode[]> = new Map(),
): AnyNode[] {
  const exportedDefinitions: AnyNode[] = [];

  for (const moduleName of baseModules) {
    if (modulesTrace.includes(moduleName)) {
      throw new PlainSyntaxError(`Plain syntax error: Circular base module detected: ${moduleName}.`);
    }

    if (processedBaseModules.length > 0 && moduleName === processedBaseModules[processedBaseModules.length - 1]) {
      // Already walked as an earlier entry; its exports are still visible to this module.
      exportedDefinitions.push(...(exports.get(moduleName) ?? []));
      continue;
    }

    // Only its base modules and what it exports are read: the kept parse, not a copy - but for what it exports, which the
    // module building on it takes into its own definitions.
    const { result } = keptParse(moduleName, templateDirs);

    if (result.baseModules.length === 0) {
      if (processedBaseModules.length > 0) {
        // Base modules must form one chain; independent modules cannot yet be merged.
        throw new PlainSyntaxError(`Plain syntax error: There must be a fixed order how base modules are dependent (${moduleName}).`);
      }
    } else {
      processBaseModules(result.baseModules, templateDirs, processedBaseModules, [...modulesTrace, moduleName], exports);
    }

    const own = structuredClone(exportedDefinitionsOf(result));
    exports.set(moduleName, own);
    exportedDefinitions.push(...own);

    processedBaseModules.push(moduleName);
  }

  return exportedDefinitions;
}

/**
 * The definitions a base module exports: those of its `exported_concepts`, with the definitions they use. What
 * it may export is checked as it is parsed (`parsePlainSource`).
 */
export function exportedDefinitionsOf(result: PlainFileParseResult): AnyNode[] {
  if (!(EXPORTED_CONCEPTS_DIRECTIVE in result.plainSourceObj.metadata)) return [];
  const exportedConcepts = (result.plainSourceObj.metadata[EXPORTED_CONCEPTS_DIRECTIVE] as string[]).flatMap(
    (concept) => extractConceptsFromDefinition(concept)[0],
  );

  return exportedConcepts.flatMap((exportedConcept) =>
    findConceptDefinitionsInPlainSource(exportedConcept, sectionOf(result.plainSource, DEFINITIONS) ?? null),
  );
}

export function processExportedDefinitions(plainSource: ParsedPlainSource, exportedDefinitions: AnyNode[]): void {
  if (exportedDefinitions.length === 0) return;

  if (!plainSource[DEFINITIONS]) plainSource[DEFINITIONS] = { children: [] };
  const definitions = sectionOf(plainSource, DEFINITIONS)!;

  for (const exportedDefinition of exportedDefinitions) {
    const exportedRendered = renderToMarkdown(exportedDefinition).trim();
    const alreadyPresent = definitions.children.some((definition) => renderToMarkdown(definition).trim() === exportedRendered);
    if (!alreadyPresent) definitions.children.push(exportedDefinition);
  }
}

/**
 * Parse a .plain file into the marshalled tree.
 *
 * Returns the module name, the tree, and its base modules.
 */
export interface ParseOptions {
  /**
   * Accept a module with no functional specs yet. Not renderable one functionality at a
   * time - there is none - but a spec change can already be built from it: a module whose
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

export function plainFileParser(plainSourceFileName: string, templateDirs: string[], options: ParseOptions = {}): [string, MarshalledPlainSource, string[]] {
  const tests = options.testDir === undefined ? "" : `${resolve(options.testDir)}${options.requireTestPlainFiles === true ? "!" : ""}`;
  const key = `${options.allowNoFunctionalities ? "any" : "renderable"}\0${process.cwd()}\0${templateDirs.join("\0")}\0${plainSourceFileName}\0${tests}`;
  return cachedModule(key, templateDirs, options.testDir, (modules) => parseWithTestPlainFiles(plainSourceFileName, templateDirs, modules, options));
}

/**
 * Port of plain_file.parse_module_chain: a module and every module in its base chain, each as its name and its
 * tree - every base module first, deepest ancestors first, then the module itself. A module reached through more
 * than one `base` path appears once, at its first (deepest) position.
 */
export function parseModuleChain(plainSourceFileName: string, templateDirs: string[], options: ParseOptions = {}): Array<[string, MarshalledPlainSource]> {
  return withParseCache(() => {
    const [moduleName, tree, baseModules] = plainFileParser(plainSourceFileName, templateDirs, options);
    const chain: Array<[string, MarshalledPlainSource]> = [];
    const walked = new Set<string>();
    const walk = (names: string[]) => {
      for (const name of names) {
        if (walked.has(name)) continue;
        const [baseName, baseTree, itsBase] = plainFileParser(`${name}${PLAIN_SOURCE_FILE_EXTENSION}`, templateDirs);
        walk(itsBase);
        if (walked.has(baseName)) continue;
        walked.add(baseName);
        chain.push([baseName, baseTree]);
      }
    };
    walk(baseModules);
    chain.push([moduleName, tree]);
    return chain;
  });
}

/**
 * A module parsed, and - with `options.testDir` - its chain's test plain files bound to it: the scenarios on its
 * functional specs and on the ones it inherits, `TEST_PLAIN_FILES` naming each file and what it binds to.
 */
function parseWithTestPlainFiles(plainSourceFileName: string, templateDirs: string[], cache: Map<string, ParsedModule>, options: ParseOptions): ParsedModule {
  const [moduleName, tree, baseModules] = parseModule(plainSourceFileName, templateDirs, cache, options);
  if (options.testDir === undefined) return [moduleName, tree, baseModules];

  // The chain, deepest first, each tree a copy the scenarios are bound into.
  const chain: Array<[string, MarshalledPlainSource]> = [];
  const walked = new Set<string>();
  const walk = (names: string[]) => {
    for (const name of names) {
      if (walked.has(name)) continue;
      let parsed = cache.get(name);
      if (parsed === undefined) {
        parsed = parseModule(`${name}${PLAIN_SOURCE_FILE_EXTENSION}`, templateDirs, cache);
        cache.set(name, parsed);
      }
      walk(parsed[2]);
      if (walked.has(parsed[0])) continue;
      walked.add(parsed[0]);
      chain.push([parsed[0], forBinding(parsed[1])]);
    }
  };
  walk(baseModules);
  const own = structuredClone(tree);
  chain.push([moduleName, own]);

  const testDirs = chain.map(([name]) => join(options.testDir!, name));
  const bound = bindTestPlainFiles(chain, testDirs, templateDirs, templateDirs[0] ?? ".");
  if (options.requireTestPlainFiles === true) checkTestPlainFiles(chain, bound);

  // What the module inherits carries the scenarios bound in the module it is written in.
  const boundItems = new Map<string, FunctionalSpecItem>();
  for (const [name, chainTree] of chain) for (const item of getFunctionalSpecs(chainTree)) boundItems.set(`${name}\0${item.id}`, item);
  const inherited = own[BASE_FUNCTIONAL_SPECS] as InheritedSpecificationItem[] | undefined;
  if (inherited !== undefined) {
    own[BASE_FUNCTIONAL_SPECS] = inherited.map((item) => {
      const boundItem = boundItems.get(`${item.module}\0${item.id}`);
      return boundItem === undefined ? item : { ...item, [CONFORMANCE_TESTS]: boundItem[CONFORMANCE_TESTS], [ACCEPTANCE_TESTS]: boundItem[ACCEPTANCE_TESTS] };
    });
  }
  own[TEST_PLAIN_FILES] = Object.fromEntries(
    bound.map((file): [string, TestPlainFileBinding] => [file.name, { module: file.parsed.module, func_id: file.parsed.funcId }]),
  );
  return [moduleName, own, baseModules];
}

/**
 * The functional specs a module inherits through `base`, bottom of the chain first.
 *
 * This is what `base` means: the base module's code is this module's starting
 * point, so its functional specs - and, transitively, its ancestors' - are previous
 * functional specs here. Each base module's own tree already carries what it inherits,
 * so taking that and then its own specs walks the whole chain; a module reached twice, as
 * when `base` lists ancestors for their exported concepts, is counted once.
 */
function inheritFunctionalSpecs(baseModules: string[], templateDirs: string[], cache: Map<string, ParsedModule>): InheritedSpecificationItem[] {
  const inherited: InheritedSpecificationItem[] = [];
  const seen = new Set<string>();
  const add = (item: InheritedSpecificationItem) => {
    const key = `${item.module}/${item.id}`;
    if (seen.has(key)) return;
    seen.add(key);
    inherited.push(item);
  };

  for (const name of baseModules) {
    let parsed = cache.get(name);
    if (parsed === undefined) {
      parsed = parseModule(`${name}${PLAIN_SOURCE_FILE_EXTENSION}`, templateDirs, cache);
      cache.set(name, parsed);
    }
    const [moduleName, tree] = parsed;
    for (const item of (tree[BASE_FUNCTIONAL_SPECS] as InheritedSpecificationItem[] | undefined) ?? []) add(item);
    for (const item of getFunctionalSpecs(tree)) add({ ...item, module: moduleName });
  }
  return inherited;
}

/**
 * A module of the chain as scenarios are bound into it: its functional specs, and their lists of scenarios, its own -
 * which binding adds to - and the rest the parsed tree's, which binding only reads. A whole copy of each would copy every
 * functional spec each module below inherits, for every module of a long chain.
 */
function forBinding(tree: MarshalledPlainSource): MarshalledPlainSource {
  const specs = tree[FUNCTIONAL_REQUIREMENTS];
  if (!Array.isArray(specs)) return { ...tree };
  const lists = (item: FunctionalSpecItem) =>
    Object.fromEntries(([CONFORMANCE_TESTS, ACCEPTANCE_TESTS] as const).flatMap((key) => (Array.isArray(item[key]) ? [[key, [...item[key]]]] : [])));
  return { ...tree, [FUNCTIONAL_REQUIREMENTS]: (specs as FunctionalSpecItem[]).map((item) => ({ ...item, ...lists(item) })) };
}

function parseModule(plainSourceFileName: string, templateDirs: string[], cache: Map<string, ParsedModule>, options: ParseOptions = {}): ParsedModule {
  const suffix = extname(plainSourceFileName);
  if (suffix !== PLAIN_SOURCE_FILE_EXTENSION) {
    throw new PlainSyntaxError(`Plain syntax error: Invalid plain file extension: ${suffix}. Expected: ${PLAIN_SOURCE_FILE_EXTENSION}.`);
  }

  const moduleName = isAbsolute(plainSourceFileName)
    ? basename(plainSourceFileName, PLAIN_SOURCE_FILE_EXTENSION)
    : plainSourceFileName.slice(0, -PLAIN_SOURCE_FILE_EXTENSION.length).split("\\").join("/");

  // Parsed already for a module above it - the cache holds only parses that passed every check, which `options` can
  // only relax: the same tree. A project's modules are asked for with and without their scenarios, each in every chain.
  const known = cache.get(moduleName);
  if (known !== undefined) return known;

  // Populated while Liquid renders; read back after the tree is marshalled.
  const codeVariables: Record<string, Record<string, string>> = {};

  const result = parsePlainFile(moduleName, codeVariables, templateDirs, [], []);

  if (result.requiredConcepts.length > 0) {
    throw new PlainSyntaxError(
      "Plain syntax error: Not all required concepts were defined. Missing required concepts: " + `${result.requiredConcepts.join(", ")}.`,
    );
  }

  if (!options.allowNoFunctionalities && !hasFunctionalSpecsSection(result.plainSource)) {
    // Valid as an imported module, but not renderable.
    throw new MissingFunctionalitiesError(
      `Module '${moduleName}' does not have any functionality specified. ` + "At least one functionality is required for rendering.",
    );
  }

  if (!options.allowNoFunctionalities && countFunctionalities(result.plainSource) === 0) {
    throw new PlainSyntaxError(
      `Plain syntax error: Module '${moduleName}' has a '${FUNCTIONAL_REQUIREMENTS}' section ` +
        `without a \`# <func-id>\` heading. ${OUTDATED_FUNCTIONALITY_SYNTAX_HINT}`,
    );
  }

  validateFunctionalitiesHaveImplementationReqs(result.plainSource, moduleName, result.baseModules.length > 0);

  const exportedDefinitions = processBaseModules(result.baseModules, templateDirs, [], []);
  processExportedDefinitions(result.plainSource, exportedDefinitions);
  checkForLinkedResources(result.plainSource, templateDirs);

  const marshalled = marshallPlainSource(result.plainSource);
  processCodeVariables(marshalled, codeVariables);

  const validationErrors = validateConcepts(marshalled);
  if (validationErrors.length > 0) {
    const msg = `Found ${validationErrors.length} errors in the plain file:\n${validationErrors.join("\n")}`;
    throw new PlainSyntaxError(`Plain syntax error: ${msg}`);
  }

  const definitions = getSpecificationItems(marshalled, DEFINITIONS);
  if (definitions !== undefined) sortDefinitions(definitions);

  // What `imports` brings - definitions, implementation reqs, test reqs - is already merged
  // into the module's own sections. What `base` brings is the functional specs.
  const inherited = inheritFunctionalSpecs(result.baseModules, templateDirs, cache);
  if (inherited.length > 0) marshalled[BASE_FUNCTIONAL_SPECS] = inherited;

  const parsed: ParsedModule = [moduleName, marshalled, result.baseModules];
  // Kept for the modules above it, and for itself asked again, when it passes every check `options` can relax.
  if (hasFunctionalSpecsSection(result.plainSource) && countFunctionalities(result.plainSource) > 0) cache.set(moduleName, parsed);
  return parsed;
}
