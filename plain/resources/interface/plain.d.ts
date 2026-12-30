// src/plain/catalogue.ts
// SDK: StdlibTemplate, StdlibKind, stdlibTemplates, isStack, STDLIB_KINDS
declare module "src/plain/catalogue.ts" {
/**
 * The ***plain standard library, as the agents that write mementos are told it: every stack's import name,
 * its conformance template and what it is, and where the files are - read from `stdlib/` each time, so
 * what they are told is what is there. Sorted, so the rules block it goes into is the same every turn and
 * stays cached.
 */
export interface StdlibTemplate {
    /** What a module imports it as: `stdlib/backend/python-fastapi`. */
    name: string;
    /** Where it is: turri's `stdlib/backend/python-fastapi.plain`. */
    file: string;
    /** The kind of software it is for - `backend`, `frontend`, `cli`, `library` - or `lang`, a language's. */
    kind: StdlibKind;
    description: string;
    text: string;
    /** The modules its front matter imports, as the parser reads it. */
    imports: string[];
    /** A stack's conformance template, when it has one: `stdlib/backend/conformance/python-fastapi`. */
    conformance?: string;
    /** A conformance template's stack, when it is one's: `stdlib/backend/python-fastapi`. */
    tests?: string;
}
export type StdlibKind = "backend" | "frontend" | "cli" | "library" | "lang";
// :Plain: defaults: dir=STDLIB_DIR; func-id: list-stacks
export function stdlibTemplates(dir?: string): StdlibTemplate[];
// :Plain: func-id: list-stacks
/** A stack to import - not a kind's `common`, not a conformance template, and not a language's. */
export function isStack(template: Pick<StdlibTemplate, "name">): boolean;
// :Plain: func-id: list-stacks
export function conformanceOf(stack: string): string;
// :Plain: func-id: list-stacks
/** The standard library's kinds, in the order they are listed, each with its title. Only the first four have stacks. */
export const STDLIB_KINDS: ReadonlyArray<{
    kind: StdlibKind;
    title: string;
}>;
// :Plain: defaults: templates=stdlibTemplates(), dir=STDLIB_DIR; func-id: list-stacks
export function stdlibCatalogue(templates?: StdlibTemplate[], dir?: string): string;
// :Plain: defaults: templates=stdlibTemplates(); func-id: list-stacks
export function stdlibStackCount(templates?: StdlibTemplate[]): number;
// :Plain: defaults: templates=stdlibTemplates(), dir=STDLIB_DIR; func-id: list-stacks
export function describeStdlib(templates?: StdlibTemplate[], dir?: string): string;
}

// src/plain/concepts.ts
// SDK: findConcepts, conceptBeingTyped
declare module "src/plain/concepts.ts" {
import { type AnyNode, type Section } from "src/plain/markdown.ts";
import { type MarshalledPlainSource, type MementoItem } from "src/plain/memento.ts";
// :Plain: func-id: recognise-concepts
export const DEFAULT_CONCEPT_DEFINITIONS: Readonly<Record<string, string>>;
// :Plain: func-id: recognise-concepts
export const DEFAULT_CONCEPTS: Set<string>;
// :Plain: func-id: recognise-concepts
/** Every concept written in a piece of text - `:User:` - with where it is, as the parser reads concepts in a memento. */
export function findConcepts(text: string): Array<{
    concept: string;
    start: number;
    end: number;
}>;
// :Plain: func-id: recognise-concepts
/** The concept being typed at the end of a piece of text - `:Us` - with where it starts, or undefined when there is none. */
export function conceptBeingTyped(text: string): {
    typed: string;
    start: number;
} | undefined;
// :Plain: func-id: recognise-concepts
export function definitionText(text: string): string;
// :DefinitionDeclarations: func-id: recognise-concepts
// [declared names, declaration errors], NOT [declarations, references].
// For body mentions use extractConceptsFromText(definitionText(text)).
export function extractConceptsFromDefinition(text: string): [string[], string[]];
// :Plain: func-id: recognise-concepts
export function extractConceptsFromText(text: string): string[];
// :Plain: func-id: recognise-concepts
export function collectConcepts(plainSource: MarshalledPlainSource): [string[], string[]];
// :Plain: func-id: recognise-concepts
export function validateConcepts(marshalled: MarshalledPlainSource): string[];
// :Plain: func-id: recognise-concepts
export function findConceptDefinitionsInPlainSource(concept: string, definitions: Section | null): AnyNode[];
// :Plain: func-id: order-definitions
export const MAX_REPORTED_CYCLES = 10;
// :Plain: func-id: order-definitions
export function formatCyclesError(adjacency: Map<string, string[]>, conceptDefinitions: Map<string, MementoItem>): string;
// :Plain: func-id: order-definitions
export function sortDefinitions(definitions: MementoItem[]): void;
}

// src/plain/cycles.ts
declare module "src/plain/cycles.ts" {
export type Graph<T> = Map<T, Iterable<T>>;
// :Plain: func-id: order-definitions
export function stronglyConnectedComponents<T>(graph: Graph<T>): Array<Set<T>>;
// :Plain: func-id: order-definitions
export function simpleCycles<T>(graph: Graph<T>, limit?: number): Generator<T[]>;
}

// src/plain/diff-where.ts
// SDK: DiffWhere, locateDiffLines, DIFF_HEADER
declare module "src/plain/diff-where.ts" {
/**
 * Where the lines of a diff are in the .plain files: by a line's place in the diff, the file it is in and its
 * line there. Only lines that are in a file - added and unchanged ones; a removed line is in none now. `written`
 * is the line as the file has it - its links as written, not as the diff reads them - so a host can find it
 * again in the file's text once it is edited; absent in a ledger written before it.
 */
export type DiffWhere = Record<number, {
    file: string;
    line: number;
    section?: string;
    written?: string;
}>;
// :Plain: func-id: locate-changes
export const SECTION: RegExp;
// :Plain: func-id: locate-changes
/**
 * Place a ***plain diff's lines in the .plain files they come from - `files`, the module's and every one it
 * reads, named as they are to be shown. A plain diff is of the memento as read, the files it imports laid into
 * it, so its own line numbers are not the file's: each line is found where it is written, the file a line
 * before it was found in first, from there on, and each place once.
 */
export function locateDiffLines(diff: string, files: Array<{
    name: string;
    text: string;
}>): DiffWhere;
// :DiffHeader: func-id: locate-changes
/** git's own header lines of a file's part of a diff - not the memento's. */
export const DIFF_HEADER: RegExp;
}

// src/plain/errors.ts
declare module "src/plain/errors.ts" {
// :Plain: func-id: parse-module
export class PlainSyntaxError extends Error {
    constructor(message: string);
}
// :Plain: func-id: parse-module
export class UnsupportedBase64Content extends Error {
    constructor(message: string);
}
// :Plain: func-id: parse-module
export class ModuleDoesNotExistError extends Error {
    constructor(message: string);
}
// :Plain: func-id: parse-module
export class MissingFunctionalitiesError extends Error {
    constructor(message: string);
}
// :Plain: func-id: import-templates
export class ImportedModuleWithFunctionalitiesError extends Error {
    constructor(message: string);
}
// :Plain: func-id: bind-scenarios
export class MissingTestPlainFileError extends Error {
    constructor(message: string);
}
// :Plain: func-id: select-context
export class InvalidFridArgument extends Error {
    constructor(message: string);
}
// :Plain: func-id: expand-source
export class InvalidLiquidVariableName extends Error {
    constructor(message: string);
}
}

// src/plain/files.ts
// SDK: resolveTemplateDirs
declare module "src/plain/files.ts" {
// :Plain: func-id: find-files
export function openFrom(dirs: string[], fileName: string): string | null;
// :Plain: func-id: find-files
export function findIn(dirs: string[], fileName: string): string | null;
// :Plain: func-id: find-files
export function isFile(path: string): boolean;
const FOUND: unique symbol;
const MISSING: unique symbol;
export type Reads = Map<string, string | typeof FOUND | typeof MISSING>;
// :Plain: func-id: reuse-parses
export function noteReads<T>(run: () => T): {
    value: T;
    reads: Reads;
};
// :Plain: defaults: into=noted; func-id: reuse-parses
export function addReads(into: Reads | undefined, reads: Reads): void;
// :Plain: func-id: reuse-parses
export function withScopedReads<T>(run: () => T): T;
// :Plain: func-id: find-files
export function readsHold(reads: Reads): boolean;
// :Plain: func-id: find-files
export function relativeResourcePath(baseDir: string, resourceDir: string, target: string): string;
// :Plain: func-id: find-files
export function resourceFile(target: string, templateDirs: string[]): string | null;
// :Plain: func-id: find-files
export function findLargeBase64Blob(text: string): string | null;
// :TemplateDiscovery: func-id: expand-source
// [expanded text without placeholders, original template texts keyed by include name]. Direct file export only.
export function getLoadedTemplates(templateDirs: string[], plainSource: string, templateName?: string): [string, Record<string, string>];
// :Plain: func-id: expand-source
export function liquidErrorMessage(error: Error & {
    token?: {
        begin?: number;
        input?: string;
    };
}, templateName?: string): string;
// :Plain: defaults: extra=[]; func-id: find-files
/**
 * Template search order, matching file_utils.get_template_directories: the plain file's
 * own directory first, then a sibling `template/` directory if there is one (where a
 * project keeps its import modules), then anything passed in, then PLAIN_TEMPLATE_DIRS.
 * A `stdlib/...` import is not looked for in them: it is turri's (see plain/stdlib.ts).
 */
export function resolveTemplateDirs(plainFile: string, extra?: string[]): string[];
export {};
}

// src/plain/frontmatter.ts
declare module "src/plain/frontmatter.ts" {
// :Plain: func-id: read-directives
export const BASE_DIRECTIVE = "base";
// :Plain: func-id: read-directives
export const IMPORTS_DIRECTIVE = "imports";
// :Plain: func-id: read-directives
export const REQUIRED_CONCEPTS_DIRECTIVE = "required_concepts";
// :Plain: func-id: read-directives
export const EXPORTED_CONCEPTS_DIRECTIVE = "exported_concepts";
// :Plain: func-id: read-directives
export const OUTDATED_DIRECTIVES: Readonly<Record<string, string>>;
// :Plain: func-id: read-directives
export const OUTDATED_FUNCTIONALITY_SYNTAX_HINT = "A functionality is a `# <func-id>` heading followed by its body; the previous syntax is not supported.";
// :Plain: func-id: read-directives
export const PLAIN_SOURCE_FILE_EXTENSION = ".plain";
export interface FrontmatterPost {
    metadata: Record<string, unknown>;
    content: string;
}
// :Plain: func-id: read-directives
export function normalizeLineEndings(plainSourceText: string): string;
// :Plain: func-id: read-directives
export function restoreStrippedLines(plainSourceText: string, content: string): string;
// :Plain: func-id: read-directives
export function readPlainSourceMetadata(plainSourceText: string, moduleName?: string | null): FrontmatterPost;
}

// src/plain/highlight.ts
// SDK: Token, HighlightState, highlightLine, highlightLines, PlainRole, roleOf
declare module "src/plain/highlight.ts" {
/** A piece of a line, and the scopes it is in, outermost first. */
export interface Token {
    text: string;
    scopes: string[];
}
/** Where the lines so far leave off - the blocks open at the end of the last one - to give back with the next line. Opaque. */
export interface HighlightState {
    readonly __highlightState: true;
}
// :LineHighlighting: func-id: highlight-source
/**
 * One line of ***plain, highlighted: its tokens, and the state the next line starts from - the blocks
 * still open at its end.
 */
export function highlightLine(line: string, state?: HighlightState): {
    tokens: Token[];
    state: HighlightState;
};
// :Plain: func-id: highlight-source
/** Lines of ***plain, highlighted one after another - a block opened on one carried to the next. */
export function highlightLines(lines: string[]): Token[][];
/**
 * What a piece of ***plain is, for its colour: a section's header, a concept, a link, text in quotes or
 * backticks, a front matter key, a module a front matter names, a comment, a list's bullet, the `# <id>` heading of a
 * functional spec or a scenario.
 */
export type PlainRole = "section" | "concept" | "link" | "literal" | "keyword" | "module" | "comment" | "bullet" | "id";
// :Plain: func-id: highlight-source
/** A token's role: its innermost scope that has one. */
export function roleOf(scopes: string[]): PlainRole | undefined;
}

// src/plain/index.ts
// Exact named re-exports in order; source paths below denote sibling modules, not package specifiers.
// SDK tags mark documented declarations, not the full re-export set.
declare module "src/plain/index.ts" {
export { describeStdlib, isStack, STDLIB_KINDS, stdlibCatalogue, stdlibTemplates, type StdlibKind, type StdlibTemplate } from "src/plain/catalogue.ts";
export { conceptBeingTyped, DEFAULT_CONCEPT_DEFINITIONS, DEFAULT_CONCEPTS, definitionText, extractConceptsFromDefinition, extractConceptsFromText, findConcepts, validateConcepts, } from "src/plain/concepts.ts";
export { DIFF_HEADER, locateDiffLines, type DiffWhere } from "src/plain/diff-where.ts";
export { resolveTemplateDirs, resourceFile } from "src/plain/files.ts";
export { highlightLine, highlightLines, roleOf, type HighlightState, type PlainRole, type Token } from "src/plain/highlight.ts";
export { lineNumber, parseMarkdown, renderTokens, renderToMarkdown, RESOURCE_MARKER, type AnyNode, type LinkedResource } from "src/plain/markdown.ts";
export { attempt, conceptsOf, namesIn, readModule, type ModuleConcept } from "src/plain/module-concepts.ts";
export { BASE_DIRECTIVE, IMPORTS_DIRECTIVE, OUTDATED_FUNCTIONALITY_SYNTAX_HINT, PLAIN_SOURCE_FILE_EXTENSION, readPlainSourceMetadata } from "src/plain/frontmatter.ts";
export { functionalitiesOf, sectionOf } from "src/plain/sections.ts";
export { hasScheme, linksIn } from "src/plain/linked-resources.ts";
export { keptForParse, withParseCache } from "src/plain/parse-cache.ts";
export { modulePlainFile, plainFileParser, sharedPlainFileParse, type ParseOptions } from "src/plain/parser.ts";
export { discoverTestPlainFiles, readTestPlainFileText } from "src/plain/test-bindings.ts";
export { ACCEPTANCE_TEST_HEADING, ACCEPTANCE_TESTS, ALLOWED_SECTION_HEADINGS, BASE_FUNCTIONAL_SPECS, collectLinkedResources, CONFORMANCE_TEST_HEADING, CONFORMANCE_TESTS, DEFINITIONS, FUNCTIONAL_REQUIREMENTS, getFrids, getFunctionalSpecs, getInheritedFunctionalSpecs, mementoForFunction, hasScenarios, iterateFunctionalSpecs, NON_FUNCTIONAL_REQUIREMENTS, TEST_PLAIN_FILES, TEST_REQUIREMENTS, sectionMarkdown, testedFuncIds, type FunctionalSpecItem, type MarshalledPlainSource, type ScenarioText, type MementoItem, type MementoSections, type TestPlainFileBinding, } from "src/plain/memento.ts";
export { isStdlibModule, STDLIB_DIR } from "src/plain/stdlib.ts";
export { FUNC_ID_KEY, loadFrontmatter, MODULE_KEY, parseTestPlainFileSource, type Scenario } from "src/plain/test-plain-file.ts";
}

// src/plain/linked-resources.ts
declare module "src/plain/linked-resources.ts" {
import { type AnyNode, type LinkedResource } from "src/plain/markdown.ts";
import { type ParsedPlainSource } from "src/plain/sections.ts";
// :Plain: func-id: track-links
export function hasScheme(target: string): boolean;
// :Plain: func-id: track-links
export function resolveLinkedResource(dirs: string[], target: string): string | null;
// :Plain: func-id: track-links
export function parseNoting<T>(run: () => T): {
    parsed?: T;
    error?: unknown;
    linked: string[];
};
// :Plain: func-id: track-links
export function linksIn(section: AnyNode): Array<{
    text: string;
    target: string;
    node: AnyNode;
}>;
// :Plain: defaults: dirs=[], where=""; func-id: track-links
export function findLinkedResources(nodes: AnyNode[], dirs?: string[], where?: string): LinkedResource[];
// :Plain: defaults: dirs=[]; func-id: track-links
export function checkSectionForLinkedResources(section: AnyNode, dirs?: string[]): void;
// :Plain: defaults: dirs=[]; func-id: track-links
export function checkForLinkedResources(plainSource: ParsedPlainSource, dirs?: string[]): void;
}

// src/plain/liquid.ts
declare module "src/plain/liquid.ts" {
import { Liquid } from "liquidjs";
export type LoadTemplateSource = (name: string) => string | null;
export interface PlainLiquidOptions {
    loadTemplateSource: LoadTemplateSource;
    codeVariables?: Record<string, Record<string, string>>;
    strictVariables?: boolean;
}
// :Plain: func-id: expand-source
export function createEnvironment(options: PlainLiquidOptions): Liquid;
// :Plain: func-id: expand-source
// Direct file API, not an index export. Preserve InvalidLiquidVariableName and PlainSyntaxError identities.
export function renderPlainSource(plainSource: string, loadedTemplates: Record<string, string>, codeVariables: Record<string, Record<string, string>>): string;
}

// src/plain/markdown.ts
// SDK: RESOURCE_MARKER
declare module "src/plain/markdown.ts" {
// :Plain: func-id: render-markdown
/**
 * The markdown layer.
 *
 * The Python parser leans on mistletoe for two things: an AST with line numbers,
 * and a MarkdownRenderer that round-trips a token back to markdown. mdast gives
 * us the first. The second is `renderToMarkdown` below - a serializer for the
 * subset of markdown the plain language uses, matching mistletoe's output
 * (source indentation preserved, links rewritten as `[resource]` spans).
 *
 * The reference parses inside the renderer's context, so blank lines are tokens of
 * their own (BlankLine), one per blank line, and survive in what is rendered; they
 * are recovered here from the source.
 */
export const RESOURCE_MARKER = "[resource]";
export interface PlainAnnotations {
    linked_resources?: LinkedResource[];
    raw?: boolean;
    openDelimiter?: string;
    closeDelimiter?: string;
    leader?: string;
    indentation?: number;
    prepend?: number;
    blankRuns?: number[];
    sourceLine?: string;
    fence?: {
        indentation: number;
        delimiter: string;
        infoString: string;
    };
}
// :ResourceOccurrence: func-id: [track-links, parse-module, read-scenarios, bind-scenarios]
// Exact object keys: text, target. In source order, including repeats:
// parsed list children: linked_resources (omit if empty); Functionality and Scenario: linkedResources (always);
// marshalled MementoItem: linked_resources (omit if empty); FunctionalSpecItem and bound ScenarioItem: linked_resources (always).
export interface LinkedResource {
    text: string;
    target: string;
}
export interface AnyNode extends PlainAnnotations {
    type: string;
    value?: string;
    children?: AnyNode[];
    position?: {
        start: {
            line: number;
            column: number;
            offset?: number;
        };
        end: {
            line: number;
            column: number;
            offset?: number;
        };
    };
    [key: string]: unknown;
}
export type Root = AnyNode;
export interface Section {
    children: AnyNode[];
}
// :Plain: func-id: render-markdown
export function parseMarkdown(text: string): Root;
// :Plain: func-id: render-markdown
export function lineNumber(node: AnyNode): number;
// :Plain: func-id: render-markdown
export function removeQuotes(node: AnyNode): void;
// :Plain: func-id: render-markdown
export function getRawText(node: AnyNode): string;
// :Plain: func-id: render-markdown
export function traverse(node: AnyNode, type: string): AnyNode[];
// :Plain: func-id: render-markdown
export function blocksToLines(nodes: AnyNode[]): string[];
// :Plain: func-id: render-markdown
export function renderToMarkdown(node: AnyNode): string;
// :Plain: func-id: render-markdown
export function renderTokens(nodes: AnyNode[]): string;
}

// src/plain/marshall.ts
declare module "src/plain/marshall.ts" {
import { type CodeVariable, type MarshalledPlainSource, type FunctionalSpecItem } from "src/plain/memento.ts";
import { type Functionality, type ParsedPlainSource } from "src/plain/sections.ts";
// :Plain: defaults: textKey="markdown"; func-id: expand-source
export function processSectionCodeVariables(section: {
    code_variables?: CodeVariable[];
} & Record<string, unknown>, codeVariables: Record<string, Record<string, string>>, textKey?: string): void;
// :Plain: func-id: expand-source
export function processCodeVariables(marshalled: MarshalledPlainSource, codeVariables: Record<string, Record<string, string>>): void;
// :Plain: func-id: parse-module
export function marshallFunctionality(functionality: Functionality): FunctionalSpecItem;
// :Plain: func-id: parse-module
export function marshallPlainSource(input: ParsedPlainSource): MarshalledPlainSource;
}

// src/plain/memento.ts
// SDK: DEFINITIONS, NON_FUNCTIONAL_REQUIREMENTS, TEST_REQUIREMENTS, FUNCTIONAL_REQUIREMENTS, CONFORMANCE_TESTS, ACCEPTANCE_TESTS, CONFORMANCE_TEST_HEADING, ACCEPTANCE_TEST_HEADING, ScenarioText, MarshalledPlainSource, MementoSections, iterateFunctionalSpecs
declare module "src/plain/memento.ts" {
import type { LinkedResource } from "src/plain/markdown.ts";
// :Plain: func-id: select-context
/**
 * Port of plain_spec.py. The reference keeps its names for a functional spec's id - `frid`, `get_frids` - and so do
 * the ports here: a frid is the functional spec's func-id, the `# <func-id>` heading it is written under.
 */
export const DEFINITIONS = "definitions";
// :Plain: func-id: select-context
export const NON_FUNCTIONAL_REQUIREMENTS = "implementation reqs";
// :Plain: func-id: select-context
export const TEST_REQUIREMENTS = "test reqs";
// :Plain: func-id: select-context
export const FUNCTIONAL_REQUIREMENTS = "functional specs";
// :Plain: func-id: select-context
export const CONFORMANCE_TESTS = "conformance_tests";
// :Plain: func-id: select-context
export const ACCEPTANCE_TESTS = "acceptance_tests";
// :Plain: func-id: select-context
export const CONFORMANCE_TEST_HEADING = "conformance tests";
// :Plain: func-id: select-context
export const ACCEPTANCE_TEST_HEADING = "acceptance tests";
// :Plain: func-id: select-context
export const BASE_FUNCTIONAL_SPECS = "base functional specs";
// :Plain: func-id: select-context
export const TEST_PLAIN_FILES = "test plain files";
// :Plain: func-id: select-context
export const LIST_SECTION_HEADINGS: string[];
// :Plain: func-id: select-context
export const ALLOWED_SECTION_HEADINGS: string[];
// :Plain: func-id: select-context
export const ALLOWED_IMPORT_SECTION_HEADINGS: string[];
// :Plain: func-id: select-context
export const SEMANTIC_ID_PATTERN: RegExp;
// :Plain: func-id: read-sections
export function isSemanticId(text: string): boolean;
export interface CodeVariable {
    name: string;
    value: string;
}
export interface MementoItem {
    markdown: string;
    linked_resources?: LinkedResource[];
    code_variables?: CodeVariable[];
}
export interface ScenarioItem {
    id: string;
    text: string;
    linked_resources: LinkedResource[];
    code_variables?: CodeVariable[];
}
export interface FunctionalSpecItem {
    id: string;
    markdown: string;
    linked_resources: LinkedResource[];
    [CONFORMANCE_TESTS]: ScenarioItem[];
    [ACCEPTANCE_TESTS]: ScenarioItem[];
    code_variables?: CodeVariable[];
}
export interface InheritedFunctionalSpecItem extends FunctionalSpecItem {
    module: string;
}
export interface TestPlainFileBinding {
    module: string;
    func_id: string;
}
/** A scenario as it is regenerated with: its scenario-id and its text, code variables put in place. */
export interface ScenarioText {
    id: string;
    text: string;
}
// :Plain: defaults: replaceCodeVariables=true; func-id: select-context
export function getInheritedFunctionalSpecs(tree: MarshalledPlainSource, replaceCodeVariables?: boolean): Array<{
    module: string;
    funcId: string;
    spec: string;
    conformanceTests: ScenarioText[];
    acceptanceTests: ScenarioText[];
}>;
/** The marshalled tree: heading -> list of items. Functional specs are named by their func-ids, in file order. */
export interface MarshalledPlainSource {
    [heading: string]: unknown;
}
// :Plain: func-id: select-context
export function getSectionItems(tree: MarshalledPlainSource, heading: string): MementoItem[] | undefined;
// :Plain: func-id: select-context
export function getFunctionalSpecs(tree: MarshalledPlainSource): FunctionalSpecItem[];
// :Plain: func-id: select-context
export function hasAcceptanceTests(tree: MarshalledPlainSource): boolean;
export interface CollectedLinkedResource extends LinkedResource {
    sections: string[];
}
// :Plain: func-id: inspect-resources
export function collectItemResources(sectionItem: {
    linked_resources?: LinkedResource[];
}, sectionHeading: string, linkedResourcesList: CollectedLinkedResource[]): void;
// :Plain: defaults: frid=null; func-id: inspect-resources
export function collectLinkedResources(tree: MarshalledPlainSource, linkedResourcesList: CollectedLinkedResource[], sectionItems: string[] | null, includeTestScenarios: boolean, frid?: string | null): boolean;
// :Plain: func-id: select-context
export function getFrids(tree: MarshalledPlainSource): Generator<string>;
// :Plain: func-id: select-context
export function getFirstFrid(tree: MarshalledPlainSource): string | null;
// :Plain: func-id: select-context
export function getNextFrid(tree: MarshalledPlainSource, frid: string): string | null;
// :Plain: func-id: select-context
export function getPreviousFrid(tree: MarshalledPlainSource, frid: string): string | null;
// :Plain: func-id: select-context
export function getFridsBefore(tree: MarshalledPlainSource, targetFrid: string): string[];
// :Plain: defaults: key="markdown"; func-id: select-context
export function getItemMarkdown(sectionItem: {
    code_variables?: CodeVariable[];
}, codeVariables: Record<string, string>, replaceCodeVariables: boolean, key?: string): string;
// :Plain: func-id: select-context
export function sectionMarkdown(tree: MarshalledPlainSource, heading: string): string[];
export interface MementoSections {
    [DEFINITIONS]: string[];
    [NON_FUNCTIONAL_REQUIREMENTS]: string[];
    [TEST_REQUIREMENTS]: string[];
    [FUNCTIONAL_REQUIREMENTS]: string[];
    [CONFORMANCE_TESTS]: ScenarioText[];
    [ACCEPTANCE_TESTS]: ScenarioText[];
}
// :Plain: defaults: replaceCodeVariables=true; func-id: select-context
export function mementoForFunction(tree: MarshalledPlainSource, frid: string, replaceCodeVariables?: boolean): [MementoSections, Record<string, string> | null];
// :Plain: defaults: replaceCodeVariables=true; func-id: select-context
/** Iterate every functional spec with the context that should be rendered for it. turri's, for a host. */
export function iterateFunctionalSpecs(tree: MarshalledPlainSource, replaceCodeVariables?: boolean): Generator<{
    funcId: string;
    mementoSections: MementoSections;
    codeVariables: Record<string, string> | null;
}>;
// :Plain: func-id: select-context
export function hashText(text: string): string;
// :Plain: func-id: select-context
export function getHashValue(mementoSections: unknown): string;
// :Plain: func-id: select-context
export function getFridsRange(tree: MarshalledPlainSource, start: string, end?: string): string[];
// :Plain: func-id: select-context
export function hasScenarios(item: unknown): boolean;
// :Plain: func-id: select-context
export function testedFuncIds(tree: MarshalledPlainSource | null | undefined): string[];
}

// src/plain/module-concepts.ts
// SDK: ModuleConcept, conceptsOf
declare module "src/plain/module-concepts.ts" {
import { type AnyNode } from "src/plain/markdown.ts";
import { type PlainFileParseResult } from "src/plain/parser.ts";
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
export function readModule(moduleName: string, plainFile: string, templateDirs: string[]): ReadModule;
// :Plain: defaults: templateDirs=resolveTemplateDirs(plainFile); func-id: inspect-concepts
/**
 * Every concept a module can name: its own definitions, those its imports bring, those its base modules export,
 * and ***plain's own - read as the parser reads them. A module that does not parse gives what can be read of it.
 */
export function conceptsOf(plainFile: string, templateDirs?: string[]): ModuleConcept[];
// :Plain: func-id: inspect-concepts
export function attempt<T>(run: () => T): T | undefined;
// :Plain: func-id: inspect-concepts
export function namesIn(value: unknown): string[];
}

// src/plain/parse-cache.ts
declare module "src/plain/parse-cache.ts" {
import type { MarshalledPlainSource } from "src/plain/memento.ts";
// :Plain: func-id: reuse-parses
export function withParseCache<T>(run: () => T): T;
// :Plain: func-id: reuse-parses
export function cachedModule(key: string, templateDirs: string[], testDir: string | undefined, parse: (modules: Map<string, ParsedModule>) => ParsedModule): ParsedModule;
// :Plain: func-id: reuse-parses
export function keptForParse<T>(key: string, compute: () => T): T;
export type ParsedModule = [string, MarshalledPlainSource, string[]];
}

// src/plain/parser.ts
// SDK: ParseOptions, plainFileParser
declare module "src/plain/parser.ts" {
import { type AnyNode } from "src/plain/markdown.ts";
import { type MarshalledPlainSource } from "src/plain/memento.ts";
import { type ParsedPlainSource } from "src/plain/sections.ts";
import { type FrontmatterPost } from "src/plain/frontmatter.ts";
export interface PlainFileParseResult {
    plainSource: ParsedPlainSource;
    plainSourceObj: FrontmatterPost;
    baseModules: string[];
    requiredConcepts: string[];
    importedFrom: Map<AnyNode, string>;
}
// :Plain: func-id: parse-module
export function getFilenameFromModuleName(moduleName: string): string;
// :Plain: func-id: parse-module
export function getModuleNameFromFilename(filename: string): string;
// :Plain: func-id: import-templates
export function parsePlainSource(plainSourceText: string, codeVariables: Record<string, Record<string, string>>, templateDirs: string[], importedModules: string[], modulesTrace: string[], moduleName?: string): PlainFileParseResult;
// :Plain: func-id: find-files
export function modulePlainFile(moduleName: string, templateDirs: string[]): string | null;
// :Plain: func-id: find-files
export function readModulePlainSource(moduleName: string, templateDirs: string[]): string;
// :Plain: func-id: import-templates
export function parsePlainFile(moduleName: string, codeVariables: Record<string, Record<string, string>>, templateDirs: string[], importedModules: string[], modulesTrace: string[]): PlainFileParseResult;
// :Plain: func-id: reuse-parses
export function sharedPlainFileParse(moduleName: string, templateDirs: string[]): PlainFileParseResult;
// :Plain: defaults: exports=new Map(); func-id: inherit-modules
export function processBaseModules(baseModules: string[], templateDirs: string[], processedBaseModules: string[], modulesTrace: string[], exports?: Map<string, AnyNode[]>): AnyNode[];
// :Plain: func-id: inherit-modules
export function exportedDefinitionsOf(result: PlainFileParseResult): AnyNode[];
// :Plain: func-id: inherit-modules
export function processExportedDefinitions(plainSource: ParsedPlainSource, exportedDefinitions: AnyNode[]): void;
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
// :Plain: defaults: options={}; func-id: parse-module
export function plainFileParser(plainSourceFileName: string, templateDirs: string[], options?: ParseOptions): [string, MarshalledPlainSource, string[]];
// :Plain: defaults: options={}; func-id: inherit-modules
export function parseModuleChain(plainSourceFileName: string, templateDirs: string[], options?: ParseOptions): Array<[string, MarshalledPlainSource]>;
}

// src/plain/project.ts
declare module "src/plain/project.ts" {
import type { MarshalledPlainSource } from "src/plain/memento.ts";
import { type BoundTestPlainFile } from "src/plain/test-bindings.ts";
export interface ProjectParseResult {
    chain: Array<[string, MarshalledPlainSource]>;
    testPlainFiles: BoundTestPlainFile[];
}
// :Plain: func-id: bind-scenarios
export function parseProject(plainFileName: string, templateDirs: string[], testDirs: string[], requireTestPlainFiles: boolean): ProjectParseResult;
}

// src/plain/sections.ts
declare module "src/plain/sections.ts" {
import { type AnyNode, type LinkedResource, type Section } from "src/plain/markdown.ts";
export interface Functionality {
    id: string;
    lineNumber: number;
    body: AnyNode[];
    linkedResources: LinkedResource[];
}
export type ParsedPlainSource = Record<string, Section | Functionality[] | null | undefined>;
// :Plain: func-id: read-sections
export function sectionOf(plainSource: ParsedPlainSource, heading: string): Section | null | undefined;
// :Plain: func-id: read-sections
export function functionalitiesOf(plainSource: ParsedPlainSource): Functionality[];
// :Plain: func-id: read-sections
export function newPlainSource(): ParsedPlainSource;
// :Plain: func-id: read-sections
export function hasFunctionalSpecsSection(plainSource: ParsedPlainSource): boolean;
// :Plain: func-id: read-sections
export function countFunctionalities(plainSource: ParsedPlainSource): number;
// :Plain: defaults: hasBase=false; func-id: read-sections
export function validateFunctionalitiesHaveImplementationReqs(plainSource: ParsedPlainSource, moduleName: string, hasBase?: boolean): void;
// :Plain: func-id: read-sections
export function syntaxErrorAt(line: number | null | undefined, moduleName: string | null | undefined): string;
// :Plain: func-id: read-sections
export const TEST_PLAIN_FILE_SECTION_HEADINGS: string[];
// :Plain: func-id: read-sections
export function checkNoTestSections(plainSourceFullText: string, moduleName?: string | null): void;
// :Plain: func-id: read-sections
export function sectionMarker(token: AnyNode): string | null;
// :Plain: func-id: read-sections
export function readSections(plainSource: ParsedPlainSource, document: AnyNode, moduleName?: string | null): void;
}

// src/plain/stdlib.ts
declare module "src/plain/stdlib.ts" {
// :Plain: func-id: find-files
export const STDLIB_PREFIX = "stdlib/";
// :Plain: func-id: find-files
export const STDLIB_DIR: string;
// :Plain: func-id: find-files
export function isStdlibModule(moduleName: string): boolean;
// :Plain: func-id: find-files
export function stdlibModuleFile(moduleName: string): string | null;
// :Plain: func-id: find-files
export function readStdlibModule(moduleName: string, templateDirs: string[]): string;
}

// src/plain/test-bindings.ts
declare module "src/plain/test-bindings.ts" {
import { type MarshalledPlainSource } from "src/plain/memento.ts";
import { type TestPlainFile } from "src/plain/test-plain-file.ts";
export interface BoundTestPlainFile {
    path: string;
    name: string;
    parsed: TestPlainFile;
}
// :Plain: func-id: bind-scenarios
// Pairs of [absolute native path, slash-separated name relative to entryDir].
export function discoverTestPlainFiles(testDirs: string[], entryDir: string): Array<[string, string]>;
// :Plain: func-id: bind-scenarios
export function readTestPlainFileText(path: string, name: string): string;
// :Plain: func-id: bind-scenarios
export function bindTestPlainFiles(chain: Array<[string, MarshalledPlainSource]>, testDirs: string[], templateDirs: string[], entryDir: string): BoundTestPlainFile[];
// :Plain: func-id: bind-scenarios
export function checkTestPlainFiles(chain: Array<[string, MarshalledPlainSource]>, bound: BoundTestPlainFile[]): void;
// :Plain: func-id: bind-scenarios
export function missingTestPlainFiles(chain: Array<[string, MarshalledPlainSource]>, bound: BoundTestPlainFile[]): Array<{
    module: string;
    funcId: string;
}>;
}

// src/plain/test-plain-file.ts
declare module "src/plain/test-plain-file.ts" {
import { type LinkedResource } from "src/plain/markdown.ts";
import { type CodeVariable, type ScenarioItem } from "src/plain/memento.ts";
// :Plain: func-id: read-scenarios
export const MODULE_KEY = "module";
// :Plain: func-id: read-scenarios
export const FUNC_ID_KEY = "func_id";
// :Plain: func-id: read-scenarios
export const FRONTMATTER_KEYS: string[];
// :Plain: func-id: read-scenarios
export const SECTION_HEADINGS: readonly ["conformance tests", "acceptance tests"];
export interface Scenario {
    id: string;
    lineNumber: number;
    text: string;
    linkedResources: LinkedResource[];
    codeVariables: CodeVariable[];
}
// :Plain: func-id: read-scenarios
export function scenarioItem(scenario: Scenario): ScenarioItem;
export interface TestPlainFile {
    name: string;
    module: string;
    funcId: string;
    conformanceTests: Scenario[];
    acceptanceTests: Scenario[];
}
// :Plain: func-id: read-scenarios
export function scenariosOf(file: TestPlainFile): Scenario[];
// :Plain: func-id: read-scenarios
export function isTestPlainFile(metadata: Record<string, unknown>): boolean;
// :Plain: func-id: read-scenarios
export function loadFrontmatter(text: string): {
    metadata: Record<string, unknown>;
    content: string;
};
// :Plain: func-id: read-scenarios
export function readMetadata(text: string, name: string): {
    metadata: Record<string, unknown>;
    content: string;
};
// :Plain: func-id: read-scenarios
export function readScenarios(renderedText: string, name: string): Record<string, Scenario[]>;
// :Plain: func-id: read-scenarios
export function findScenarioLinkedResources(scenario: Scenario, templateDirs: string[], name: string): LinkedResource[];
// :Plain: func-id: read-scenarios
export function parseTestPlainFileSource(plainSourceText: string, name: string, templateDirs: string[], codeVariables: Record<string, Record<string, string>>): TestPlainFile;
// :Plain: func-id: read-scenarios
export function validateScenarioConcepts(file: TestPlainFile, concepts: Set<string>): string[];
}

