// conformance tests of plain:parse-module
import assert from "node:assert/strict";
import test from "node:test";
import type {
  AnyNode,
  DiffWhere,
  FunctionalSpecItem,
  HighlightState,
  LinkedResource,
  MarshalledPlainSource,
  MementoItem,
  MementoSections,
  ModuleConcept,
  ParseOptions,
  PlainRole,
  Scenario,
  ScenarioText,
  StdlibKind,
  StdlibTemplate,
  TestPlainFileBinding,
  Token,
} from "../code/src/plain/index.ts";
import { expectNamedError, loadPlain, requireDefined, withTempDir, writeFixture, type PlainApi } from "./support/plain.ts";

type ExpectedStdlibKind = "backend" | "frontend" | "cli" | "library" | "lang";
interface ExpectedStdlibTemplate {
  name: string;
  file: string;
  kind: ExpectedStdlibKind;
  description: string;
  text: string;
  imports: string[];
  conformance?: string;
  tests?: string;
}
type ExpectedDiffWhere = Record<number, { file: string; line: number; section?: string; written?: string }>;
interface ExpectedToken {
  text: string;
  scopes: string[];
}
interface ExpectedHighlightState {
  readonly __highlightState: true;
}
type ExpectedPlainRole = "section" | "concept" | "link" | "literal" | "keyword" | "module" | "comment" | "bullet" | "id";
interface ExpectedLinkedResource {
  text: string;
  target: string;
}
interface ExpectedAnyNode {
  linked_resources?: ExpectedLinkedResource[];
  raw?: boolean;
  openDelimiter?: string;
  closeDelimiter?: string;
  leader?: string;
  indentation?: number;
  prepend?: number;
  blankRuns?: number[];
  sourceLine?: string;
  fence?: { indentation: number; delimiter: string; infoString: string };
  type: string;
  value?: string;
  children?: ExpectedAnyNode[];
  position?: {
    start: { line: number; column: number; offset?: number };
    end: { line: number; column: number; offset?: number };
  };
  [key: string]: unknown;
}
interface ExpectedModuleConcept {
  concept: string;
  definition: string;
  module: string | null;
}
interface ExpectedParseOptions {
  allowNoFunctionalities?: boolean;
  testDir?: string;
  requireTestPlainFiles?: boolean;
}
interface ExpectedCodeVariable {
  name: string;
  value: string;
}
interface ExpectedMementoItem {
  markdown: string;
  linked_resources?: ExpectedLinkedResource[];
  code_variables?: ExpectedCodeVariable[];
}
interface ExpectedScenarioItem {
  id: string;
  text: string;
  linked_resources: ExpectedLinkedResource[];
  code_variables?: ExpectedCodeVariable[];
}
interface ExpectedFunctionalSpecItem {
  id: string;
  markdown: string;
  linked_resources: ExpectedLinkedResource[];
  conformance_tests: ExpectedScenarioItem[];
  acceptance_tests: ExpectedScenarioItem[];
  code_variables?: ExpectedCodeVariable[];
}
interface ExpectedMarshalledPlainSource {
  [heading: string]: unknown;
}
interface ExpectedScenarioText {
  id: string;
  text: string;
}
interface ExpectedMementoSections {
  definitions: string[];
  "implementation reqs": string[];
  "test reqs": string[];
  "functional specs": string[];
  conformance_tests: ExpectedScenarioText[];
  acceptance_tests: ExpectedScenarioText[];
}
interface ExpectedTestPlainFileBinding {
  module: string;
  func_id: string;
}
interface ExpectedScenario {
  id: string;
  lineNumber: number;
  text: string;
  linkedResources: ExpectedLinkedResource[];
  codeVariables: ExpectedCodeVariable[];
}
interface ExpectedSection {
  children: ExpectedAnyNode[];
}
interface ExpectedFunctionality {
  id: string;
  lineNumber: number;
  body: ExpectedAnyNode[];
  linkedResources: ExpectedLinkedResource[];
}
type ExpectedParsedPlainSource = Record<string, ExpectedSection | ExpectedFunctionality[] | null | undefined>;
interface ExpectedFrontmatterPost {
  metadata: Record<string, unknown>;
  content: string;
}
interface ExpectedPlainFileParseResult {
  plainSource: ExpectedParsedPlainSource;
  plainSourceObj: ExpectedFrontmatterPost;
  baseModules: string[];
  requiredConcepts: string[];
  importedFrom: Map<ExpectedAnyNode, string>;
}
interface ExpectedReadModule {
  parsed?: ExpectedPlainFileParseResult;
  definitions: Array<{ node: ExpectedAnyNode; module: string }>;
}
interface ExpectedCollectedLinkedResource extends ExpectedLinkedResource {
  sections: string[];
}
interface ExpectedTestPlainFile {
  name: string;
  module: string;
  funcId: string;
  conformanceTests: ExpectedScenario[];
  acceptanceTests: ExpectedScenario[];
}

interface ExpectedPlainEntry {
  // catalogue.ts
  describeStdlib: (templates?: ExpectedStdlibTemplate[], dir?: string) => string;
  isStack: (template: Pick<ExpectedStdlibTemplate, "name">) => boolean;
  STDLIB_KINDS: ReadonlyArray<{ kind: ExpectedStdlibKind; title: string }>;
  stdlibCatalogue: (templates?: ExpectedStdlibTemplate[], dir?: string) => string;
  stdlibTemplates: (dir?: string) => ExpectedStdlibTemplate[];
  // concepts.ts
  conceptBeingTyped: (text: string) => { typed: string; start: number } | undefined;
  DEFAULT_CONCEPT_DEFINITIONS: Readonly<Record<string, string>>;
  DEFAULT_CONCEPTS: Set<string>;
  definitionText: (text: string) => string;
  extractConceptsFromDefinition: (text: string) => [string[], string[]];
  extractConceptsFromText: (text: string) => string[];
  findConcepts: (text: string) => Array<{ concept: string; start: number; end: number }>;
  validateConcepts: (marshalled: ExpectedMarshalledPlainSource) => string[];
  // diff-where.ts
  DIFF_HEADER: RegExp;
  locateDiffLines: (diff: string, files: Array<{ name: string; text: string }>) => ExpectedDiffWhere;
  // files.ts
  resolveTemplateDirs: (plainFile: string, extra?: string[]) => string[];
  resourceFile: (target: string, templateDirs: string[]) => string | null;
  // highlight.ts
  highlightLine: (line: string, state?: ExpectedHighlightState) => { tokens: ExpectedToken[]; state: ExpectedHighlightState };
  highlightLines: (lines: string[]) => ExpectedToken[][];
  roleOf: (scopes: string[]) => ExpectedPlainRole | undefined;
  // markdown.ts
  lineNumber: (node: ExpectedAnyNode) => number;
  parseMarkdown: (text: string) => ExpectedAnyNode;
  renderTokens: (nodes: ExpectedAnyNode[]) => string;
  renderToMarkdown: (node: ExpectedAnyNode) => string;
  RESOURCE_MARKER: "[resource]";
  // module-concepts.ts
  attempt: <T>(run: () => T) => T | undefined;
  conceptsOf: (plainFile: string, templateDirs?: string[]) => ExpectedModuleConcept[];
  namesIn: (value: unknown) => string[];
  readModule: (moduleName: string, plainFile: string, templateDirs: string[]) => ExpectedReadModule;
  // frontmatter.ts
  BASE_DIRECTIVE: "base";
  IMPORTS_DIRECTIVE: "imports";
  OUTDATED_FUNCTIONALITY_SYNTAX_HINT: "A functionality is a `# <func-id>` heading followed by its body; the previous syntax is not supported.";
  PLAIN_SOURCE_FILE_EXTENSION: ".plain";
  readPlainSourceMetadata: (plainSourceText: string, moduleName?: string | null) => ExpectedFrontmatterPost;
  // sections.ts
  functionalitiesOf: (plainSource: ExpectedParsedPlainSource) => ExpectedFunctionality[];
  sectionOf: (plainSource: ExpectedParsedPlainSource, heading: string) => ExpectedSection | null | undefined;
  // linked-resources.ts
  hasScheme: (target: string) => boolean;
  linksIn: (section: ExpectedAnyNode) => Array<{ text: string; target: string; node: ExpectedAnyNode }>;
  // parse-cache.ts
  keptForParse: <T>(key: string, compute: () => T) => T;
  withParseCache: <T>(run: () => T) => T;
  // parser.ts
  modulePlainFile: (moduleName: string, templateDirs: string[]) => string | null;
  plainFileParser: (plainSourceFileName: string, templateDirs: string[], options?: ExpectedParseOptions) => [string, ExpectedMarshalledPlainSource, string[]];
  sharedPlainFileParse: (moduleName: string, templateDirs: string[]) => ExpectedPlainFileParseResult;
  // test-bindings.ts
  discoverTestPlainFiles: (testDirs: string[], entryDir: string) => Array<[string, string]>;
  readTestPlainFileText: (path: string, name: string) => string;
  // memento.ts
  ACCEPTANCE_TEST_HEADING: "acceptance tests";
  ACCEPTANCE_TESTS: "acceptance_tests";
  ALLOWED_SECTION_HEADINGS: string[];
  BASE_FUNCTIONAL_SPECS: "base functional specs";
  collectLinkedResources: (
    tree: ExpectedMarshalledPlainSource,
    linkedResourcesList: ExpectedCollectedLinkedResource[],
    sectionItems: string[] | null,
    includeTestScenarios: boolean,
    frid?: string | null,
  ) => boolean;
  CONFORMANCE_TEST_HEADING: "conformance tests";
  CONFORMANCE_TESTS: "conformance_tests";
  DEFINITIONS: "definitions";
  FUNCTIONAL_REQUIREMENTS: "functional specs";
  getFrids: (tree: ExpectedMarshalledPlainSource) => Generator<string>;
  getFunctionalSpecs: (tree: ExpectedMarshalledPlainSource) => ExpectedFunctionalSpecItem[];
  getInheritedFunctionalSpecs: (
    tree: ExpectedMarshalledPlainSource,
    replaceCodeVariables?: boolean,
  ) => Array<{
    module: string;
    funcId: string;
    spec: string;
    conformanceTests: ExpectedScenarioText[];
    acceptanceTests: ExpectedScenarioText[];
  }>;
  mementoForFunction: (
    tree: ExpectedMarshalledPlainSource,
    frid: string,
    replaceCodeVariables?: boolean,
  ) => [ExpectedMementoSections, Record<string, string> | null];
  hasScenarios: (item: unknown) => boolean;
  iterateFunctionalSpecs: (
    tree: ExpectedMarshalledPlainSource,
    replaceCodeVariables?: boolean,
  ) => Generator<{
    funcId: string;
    mementoSections: ExpectedMementoSections;
    codeVariables: Record<string, string> | null;
  }>;
  NON_FUNCTIONAL_REQUIREMENTS: "implementation reqs";
  TEST_PLAIN_FILES: "test plain files";
  TEST_REQUIREMENTS: "test reqs";
  sectionMarkdown: (tree: ExpectedMarshalledPlainSource, heading: string) => string[];
  testedFuncIds: (tree: ExpectedMarshalledPlainSource | null | undefined) => string[];
  // stdlib.ts
  isStdlibModule: (moduleName: string) => boolean;
  STDLIB_DIR: string;
  // test-plain-file.ts
  FUNC_ID_KEY: "func_id";
  loadFrontmatter: (text: string) => { metadata: Record<string, unknown>; content: string };
  MODULE_KEY: "module";
  parseTestPlainFileSource: (
    plainSourceText: string,
    name: string,
    templateDirs: string[],
    codeVariables: Record<string, Record<string, string>>,
  ) => ExpectedTestPlainFile;
}

type Bidirectional<A, B> = [A] extends [B] ? ([B] extends [A] ? true : never) : never;

function assertTypeMatch<_T extends true>(): void {
  // Compile-time check only.
}

const DECLARED_RUNTIME_EXPORTS = [
  "ACCEPTANCE_TESTS",
  "ACCEPTANCE_TEST_HEADING",
  "ALLOWED_SECTION_HEADINGS",
  "BASE_DIRECTIVE",
  "BASE_FUNCTIONAL_SPECS",
  "CONFORMANCE_TESTS",
  "CONFORMANCE_TEST_HEADING",
  "DEFAULT_CONCEPTS",
  "DEFAULT_CONCEPT_DEFINITIONS",
  "DEFINITIONS",
  "DIFF_HEADER",
  "FUNCTIONAL_REQUIREMENTS",
  "FUNC_ID_KEY",
  "IMPORTS_DIRECTIVE",
  "MODULE_KEY",
  "NON_FUNCTIONAL_REQUIREMENTS",
  "OUTDATED_FUNCTIONALITY_SYNTAX_HINT",
  "PLAIN_SOURCE_FILE_EXTENSION",
  "RESOURCE_MARKER",
  "STDLIB_DIR",
  "STDLIB_KINDS",
  "TEST_PLAIN_FILES",
  "TEST_REQUIREMENTS",
  "attempt",
  "collectLinkedResources",
  "conceptBeingTyped",
  "conceptsOf",
  "definitionText",
  "describeStdlib",
  "discoverTestPlainFiles",
  "extractConceptsFromDefinition",
  "extractConceptsFromText",
  "findConcepts",
  "functionalitiesOf",
  "getFrids",
  "getFunctionalSpecs",
  "getInheritedFunctionalSpecs",
  "hasScenarios",
  "hasScheme",
  "highlightLine",
  "highlightLines",
  "isStack",
  "isStdlibModule",
  "iterateFunctionalSpecs",
  "keptForParse",
  "lineNumber",
  "linksIn",
  "loadFrontmatter",
  "locateDiffLines",
  "mementoForFunction",
  "modulePlainFile",
  "namesIn",
  "parseMarkdown",
  "parseTestPlainFileSource",
  "plainFileParser",
  "readModule",
  "readPlainSourceMetadata",
  "readTestPlainFileText",
  "renderToMarkdown",
  "renderTokens",
  "resolveTemplateDirs",
  "resourceFile",
  "roleOf",
  "sectionMarkdown",
  "sectionOf",
  "sharedPlainFileParse",
  "stdlibCatalogue",
  "stdlibTemplates",
  "testedFuncIds",
  "validateConcepts",
  "withParseCache",
].sort();

// conformance scenario entry-contract of plain:parse-module
await test("entry-contract: exposes exact declared runtime names and bidirectional types", async () => {
  const plain = await loadPlain();

  // Bidirectional value-surface contract check without casts.
  const asExpected: ExpectedPlainEntry = plain;
  const backToActual: PlainApi = asExpected;
  assert.strictEqual(backToActual, plain);

  // Bidirectional type-only export contract checks.
  assertTypeMatch<Bidirectional<StdlibKind, ExpectedStdlibKind>>();
  assertTypeMatch<Bidirectional<StdlibTemplate, ExpectedStdlibTemplate>>();
  assertTypeMatch<Bidirectional<DiffWhere, ExpectedDiffWhere>>();
  assertTypeMatch<Bidirectional<HighlightState, ExpectedHighlightState>>();
  assertTypeMatch<Bidirectional<PlainRole, ExpectedPlainRole>>();
  assertTypeMatch<Bidirectional<Token, ExpectedToken>>();
  assertTypeMatch<Bidirectional<AnyNode, ExpectedAnyNode>>();
  assertTypeMatch<Bidirectional<LinkedResource, ExpectedLinkedResource>>();
  assertTypeMatch<Bidirectional<ModuleConcept, ExpectedModuleConcept>>();
  assertTypeMatch<Bidirectional<ParseOptions, ExpectedParseOptions>>();
  assertTypeMatch<Bidirectional<FunctionalSpecItem, ExpectedFunctionalSpecItem>>();
  assertTypeMatch<Bidirectional<MarshalledPlainSource, ExpectedMarshalledPlainSource>>();
  assertTypeMatch<Bidirectional<ScenarioText, ExpectedScenarioText>>();
  assertTypeMatch<Bidirectional<MementoItem, ExpectedMementoItem>>();
  assertTypeMatch<Bidirectional<MementoSections, ExpectedMementoSections>>();
  assertTypeMatch<Bidirectional<TestPlainFileBinding, ExpectedTestPlainFileBinding>>();
  assertTypeMatch<Bidirectional<Scenario, ExpectedScenario>>();

  // Exact runtime export name set.
  const actualNames = Object.keys(plain).sort();
  assert.deepStrictEqual(actualNames, DECLARED_RUNTIME_EXPORTS);

  // Direct-file-only exports must not leak into the entry point.
  for (const directOnly of [
    "getLoadedTemplates",
    "renderPlainSource",
    "parseProject",
    "cachedModule",
    "sortDefinitions",
    "conformanceOf",
    "stdlibStackCount",
    "readSections",
    "checkForLinkedResources",
    "parseModuleChain",
    "PlainSyntaxError",
  ]) {
    assert.strictEqual(directOnly in plain, false, `Unexpected direct-only export: ${directOnly}`);
  }
});

// conformance scenario body-spacing of plain:parse-module
await test("body-spacing: preserves blank lines and initializes empty resources and scenario lists", async () => {
  const { ACCEPTANCE_TESTS, CONFORMANCE_TESTS, getFunctionalSpecs, plainFileParser } = await loadPlain();

  await withTempDir("plain-parse-spacing-", (dir) => {
    const body = "First\n\n\nSecond\n- one\n- two";
    const entry = writeFixture(dir, "m.plain", ["***implementation reqs***", "", "- Use Node.", "", "***functional specs***", "", "# go", "", body].join("\n"));

    const [, tree] = plainFileParser(entry, [dir]);
    const specs = getFunctionalSpecs(tree);
    assert.strictEqual(specs.length, 1);
    const go = requireDefined(specs[0], "Expected functional spec go");
    assert.strictEqual(go.id, "go");
    assert.strictEqual(go.markdown, body);
    assert.deepStrictEqual(go.linked_resources, []);
    assert.deepStrictEqual(go[CONFORMANCE_TESTS], []);
    assert.deepStrictEqual(go[ACCEPTANCE_TESTS], []);
  });
});

// conformance scenario ordinary-inheritance of plain:parse-module
await test("ordinary-inheritance: returns direct bases, local spec and ancestor-first inherited specs", async () => {
  const { TEST_PLAIN_FILES, getFunctionalSpecs, getInheritedFunctionalSpecs, plainFileParser } = await loadPlain();

  await withTempDir("plain-parse-inherit-", (dir) => {
    writeFixture(dir, "bottom.plain", ["***implementation reqs***", "", "- Bottom req.", "", "***functional specs***", "", "# go", "", "bottom"].join("\n"));
    writeFixture(
      dir,
      "middle.plain",
      ["---", "base: bottom", "---", "", "***implementation reqs***", "", "- Middle req.", "", "***functional specs***", "", "# go", "", "middle"].join("\n"),
    );
    const topFile = writeFixture(
      dir,
      "top.plain",
      ["---", "base: middle", "---", "", "***implementation reqs***", "", "- Top req.", "", "***functional specs***", "", "# go", "", "top"].join("\n"),
    );

    const [name, tree, bases] = plainFileParser(topFile, [dir]);
    assert.strictEqual(name, "top");
    assert.deepStrictEqual(bases, ["middle"]);

    const local = getFunctionalSpecs(tree);
    assert.strictEqual(local.length, 1);
    assert.strictEqual(requireDefined(local[0], "Expected local go").markdown, "top");

    const inherited = getInheritedFunctionalSpecs(tree);
    assert.deepStrictEqual(
      inherited.map((item) => [item.module, item.funcId, item.spec]),
      [
        ["bottom", "go", "bottom"],
        ["middle", "go", "middle"],
      ],
    );
    assert.strictEqual(TEST_PLAIN_FILES in tree, false);
  });
});

// conformance scenario no-functionality of plain:parse-module
await test("no-functionality: allows module with only implementation reqs when allowNoFunctionalities is true", async () => {
  const { getFunctionalSpecs, plainFileParser } = await loadPlain();

  await withTempDir("plain-parse-no-func-", (dir) => {
    const entry = writeFixture(dir, "draft.plain", ["***implementation reqs***", "", "- Use TypeScript."].join("\n"));

    const [name, tree, bases] = plainFileParser(entry, [dir], { allowNoFunctionalities: true });
    assert.strictEqual(name, "draft");
    assert.deepStrictEqual(getFunctionalSpecs(tree), []);
    assert.deepStrictEqual(bases, []);
  });
});

// acceptance scenario standalone-default-export of plain:parse-module
await test("standalone-default-export: rejects exporting built-in concept on standalone entry", async () => {
  const { plainFileParser } = await loadPlain();

  await withTempDir("plain-parse-standalone-export-", (dir) => {
    const entry = writeFixture(
      dir,
      "bad.plain",
      [
        "---",
        'exported_concepts: [":Implementation:"]',
        "---",
        "",
        "***implementation reqs***",
        "",
        "- R.",
        "",
        "***functional specs***",
        "",
        "# go",
        "",
        "Hi.",
      ].join("\n"),
    );

    const error = expectNamedError(() => plainFileParser(entry, [dir]), "PlainSyntaxError");
    assert.strictEqual(
      error.message,
      "Plain syntax error: Module 'bad' cannot export default concept :Implementation:. Only user-defined concepts can be exported.",
    );
  });
});

// acceptance scenario mixed-default-export of plain:parse-module
await test("mixed-default-export: rejects built-in concept in mixed export list and succeeds once removed", async () => {
  const { plainFileParser } = await loadPlain();

  await withTempDir("plain-parse-mixed-export-", (dir) => {
    const makeMixed = (exportsLine: string): string =>
      [
        "---",
        exportsLine,
        "---",
        "",
        "***definitions***",
        "",
        "- :Ticket: is an issue.",
        "",
        "***implementation reqs***",
        "",
        "- Use Node.",
        "",
        "***functional specs***",
        "",
        "# go",
        "",
        "Handle :Ticket:.",
      ].join("\n");

    const entry = writeFixture(dir, "mixed.plain", makeMixed('exported_concepts: [":Ticket:", ":UnitTests:"]'));

    const error = expectNamedError(() => plainFileParser(entry, [dir]), "PlainSyntaxError");
    assert.strictEqual(
      error.message,
      "Plain syntax error: Module 'mixed' cannot export default concept :UnitTests:. Only user-defined concepts can be exported.",
    );

    writeFixture(dir, "mixed.plain", makeMixed('exported_concepts: [":Ticket:"]'));
    const [name] = plainFileParser(entry, [dir]);
    assert.strictEqual(name, "mixed");
  });
});
