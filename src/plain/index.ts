/**
 * Public entry point for the `:Language:` (`src/plain`) library.
 * Re-exports all public symbols from the plain modules.
 */

export { describeStdlib, isStack, STDLIB_KINDS, stdlibCatalogue, stdlibTemplates, type StdlibKind, type StdlibTemplate } from "./catalogue.ts";
export {
  conceptBeingTyped,
  DEFAULT_CONCEPT_DEFINITIONS,
  DEFAULT_CONCEPTS,
  definitionText,
  extractConceptsFromDefinition,
  extractConceptsFromText,
  findConcepts,
  validateConcepts,
} from "./concepts.ts";
export { DIFF_HEADER, locateDiffLines, type DiffWhere } from "./diff-where.ts";
export { resourceFile, resolveTemplateDirs } from "./files.ts";
export { highlightLine, highlightLines, roleOf, type HighlightState, type PlainRole, type Token } from "./highlight.ts";
export {
  ACCEPTANCE_TEST_HEADING,
  ACCEPTANCE_TESTS,
  ALLOWED_SECTION_HEADINGS,
  BASE_FUNCTIONAL_SPECS,
  collectLinkedResources,
  CONFORMANCE_TEST_HEADING,
  CONFORMANCE_TESTS,
  DEFINITIONS,
  FUNCTIONAL_REQUIREMENTS,
  getFrids,
  getFunctionalSpecs,
  getInheritedFunctionalSpecs,
  hasScenarios,
  iterateFunctionalSpecs,
  mementoForFunction,
  NON_FUNCTIONAL_REQUIREMENTS,
  sectionMarkdown,
  TEST_PLAIN_FILES,
  TEST_REQUIREMENTS,
  testedFuncIds,
  type FunctionalSpecItem,
  type MarshalledPlainSource,
  type MementoItem,
  type MementoSections,
  type ScenarioText,
  type TestPlainFileBinding,
} from "./memento.ts";
export { attempt, conceptsOf, namesIn, readModule, type ModuleConcept } from "./module-concepts.ts";
export { keptForParse, withParseCache } from "./parse-cache.ts";
export { modulePlainFile, plainFileParser, sharedPlainFileParse, type ParseOptions } from "./parser.ts";
export { discoverTestPlainFiles, readTestPlainFileText } from "./test-bindings.ts";
export { lineNumber, parseMarkdown, renderTokens, renderToMarkdown, RESOURCE_MARKER, type AnyNode, type LinkedResource } from "./markdown.ts";
export { BASE_DIRECTIVE, IMPORTS_DIRECTIVE, OUTDATED_FUNCTIONALITY_SYNTAX_HINT, PLAIN_SOURCE_FILE_EXTENSION, readPlainSourceMetadata } from "./frontmatter.ts";
export { functionalitiesOf, sectionOf } from "./sections.ts";
export { hasScheme, linksIn } from "./linked-resources.ts";
export { isStdlibModule, STDLIB_DIR } from "./stdlib.ts";
export { FUNC_ID_KEY, loadFrontmatter, MODULE_KEY, parseTestPlainFileSource, type Scenario } from "./test-plain-file.ts";
