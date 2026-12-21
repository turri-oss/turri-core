/** `@turri-dev/core/plain`: the ***plain language - parsing and checking it, its graph and concepts, highlighting it, and the standard library's stacks. */
export { baseOrder } from "../project/index.ts";
export { resolveTemplateDirs } from "../plain/index.ts";
export { checkPlainFile, checkPlainTargets, formatCheckResults, type CheckedFunctionalSpec, type CheckResult } from "../project/index.ts";
export { plainFileParser, type ParseOptions } from "../plain/index.ts";
export {
  ACCEPTANCE_TEST_HEADING,
  ACCEPTANCE_TESTS,
  CONFORMANCE_TEST_HEADING,
  CONFORMANCE_TESTS,
  DEFINITIONS,
  FUNCTIONAL_REQUIREMENTS,
  NON_FUNCTIONAL_REQUIREMENTS,
  TEST_REQUIREMENTS,
  iterateFunctionalSpecs,
  type MarshalledPlainSource,
  type ScenarioText,
  type MementoSections,
} from "../plain/index.ts";
export { highlightLine, highlightLines, roleOf, type HighlightState, type PlainRole, type Token } from "../plain/index.ts";
export { RESOURCE_MARKER } from "../plain/index.ts";
export { conceptsOf, type ModuleConcept } from "../plain/index.ts";
export { conceptBeingTyped, findConcepts } from "../plain/index.ts";
export {
  plainGraph,
  type PlainConceptNode,
  type PlainGraph,
  type PlainItemNode,
  type PlainLink,
  type PlainModuleNode,
  type PlainScenario,
  type PlainSection,
  type PlainTestPlainFileNode,
} from "../project/index.ts";
export { isStack, STDLIB_KINDS, stdlibTemplates, type StdlibKind, type StdlibTemplate } from "../plain/index.ts";
export { DIFF_HEADER, locateDiffLines, type DiffWhere } from "../plain/index.ts";
