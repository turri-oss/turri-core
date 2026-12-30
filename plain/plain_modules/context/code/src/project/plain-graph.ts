// Project plain source graph: module links, section items, concepts and scenario bindings.
// func-id: [graph-module-links, graph-source-items, graph-scenario-bindings]
import { readdirSync, readFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import {
  attempt,
  BASE_DIRECTIVE,
  DEFAULT_CONCEPT_DEFINITIONS,
  DEFINITIONS,
  definitionText,
  extractConceptsFromDefinition,
  extractConceptsFromText,
  FUNCTIONAL_REQUIREMENTS,
  functionalitiesOf,
  IMPORTS_DIRECTIVE,
  isStdlibModule,
  lineNumber,
  linksIn,
  loadFrontmatter,
  modulePlainFile,
  namesIn,
  NON_FUNCTIONAL_REQUIREMENTS,
  PLAIN_SOURCE_FILE_EXTENSION,
  plainFileParser,
  readModule,
  readPlainSourceMetadata,
  renderTokens,
  renderToMarkdown,
  resolveTemplateDirs,
  resourceFile,
  sectionOf,
  sharedPlainFileParse,
  STDLIB_DIR,
  TEST_REQUIREMENTS,
  withParseCache,
  parseTestPlainFileSource,
  type AnyNode,
  type Scenario,
} from "../plain/index.ts";
import { isWithin } from "./paths.ts";
import { locateModule } from "./requires-chain.ts";
import { projectTestFiles } from "./test-plain-files.ts";

/** A scenario of a test plain file: its scenario-id, its text, and the line its `# <scenario-id>` heading is on. */
export interface PlainScenario {
  id: string;
  text: string;
  line: number;
}

/**
 * A test plain file: the functional spec it binds to - its `module:` and `func_id:`, and that functional spec's item -
 * and its scenarios. A file that does not parse, is outside its module's folder or binds to no functional spec has
 * `error`, and `item` null.
 */
export interface PlainTestPlainFileNode {
  file: string;
  module: string | null;
  funcId: string | null;
  /** The functional spec's item id, or null. */
  item: string | null;
  conformance: PlainScenario[];
  acceptance: PlainScenario[];
  error?: string;
}

/** A module one .plain file names, and the file it is - null when it is not found. */
export interface PlainLink {
  name: string;
  file: string | null;
}

/** A .plain file: what it imports and its base modules, what imports it and what builds on it, its items, and why it does not parse. */
export interface PlainModuleNode {
  file: string;
  module: string;
  /** Resolved as the parser reads an import: a standard library module from turri's `stdlib/`. */
  imports: PlainLink[];
  /** Resolved as the base chain finds a base module. */
  base: PlainLink[];
  importedBy: PlainLink[];
  baseOf: PlainLink[];
  /** Its own items, in the order they are written: their ids. */
  items: string[];
  /** The parser's message, when the file does not parse. Its links are then what its front matter says, its items what of its own text reads. */
  error?: string;
}

export type PlainSection = typeof DEFINITIONS | typeof NON_FUNCTIONAL_REQUIREMENTS | typeof TEST_REQUIREMENTS | typeof FUNCTIONAL_REQUIREMENTS;

/** An item of a section: a list item, or a functional spec - its heading's line, its body's text. */
export interface PlainItemNode {
  /** `<file>:<line>`. */
  id: string;
  file: string;
  module: string;
  section: PlainSection;
  /** The line it starts on, from 1. */
  line: number;
  text: string;
  /** A functional spec's func-id, its `# <func-id>` heading. */
  funcId?: string;
  /** A functional spec's test plain file, and its scenarios - none when it has no file. */
  testPlainFile?: string | null;
  scenarios?: {
    conformance: PlainScenario[];
    acceptance: PlainScenario[];
  };
  /** The concepts a definition defines. */
  defines: string[];
  /** The concepts it names, each with the definition it is - an item's id - or null for ***plain's own and one defined nowhere it can see. */
  uses: Array<{
    concept: string;
    definition: string | null;
  }>;
  /**
   * The linked resources it names - `[text](target)` as the parser reads
   * them - with the file each is read from when regenerating, null when it is not there, and the line the link is on.
   */
  resources: Array<{
    text: string;
    target: string;
    file: string | null;
    line: number;
  }>;
}

/** A concept as defined in one place - or ***plain's own - and every item that names it there. */
export interface PlainConceptNode {
  concept: string;
  /** The item that defines it; null for ***plain's own. */
  definition: string | null;
  module: string | null;
  /** The definition's text after its concepts. */
  text: string;
  usedBy: string[];
}

/**
 * A project's ***plain as a graph: every .plain file in its folder and its `template/` folder, and every module they
 * import or require, wherever the parser finds it, the standard library's too. Never throws: a file that does not
 * parse is given with what its front matter says, what of its own text reads, and the error.
 */
export interface PlainGraph {
  modules: PlainModuleNode[];
  items: PlainItemNode[];
  concepts: PlainConceptNode[];
  /** The test plain files under the project's configured roots, each linked to the functional spec it binds to. */
  testPlainFiles: PlainTestPlainFileNode[];
}

const BULLET_PREFIX = /^[-*+]\s+/;

function listPlainNames(dir: string): string[] {
  try {
    return readdirSync(dir)
      .filter((name) => name.endsWith(PLAIN_SOURCE_FILE_EXTENSION))
      .sort()
      .map((name) => resolve(dir, name));
  } catch {
    return [];
  }
}

function readSourceLines(file: string, cache: Map<string, string[]>): string[] {
  let lines = cache.get(file);
  if (!lines) {
    try {
      lines = readFileSync(file, "utf8").split(/\r?\n/);
    } catch {
      lines = [];
    }
    cache.set(file, lines);
  }
  return lines;
}

function matchSourceLine(lines: string[], parsedLine: number, needle: string): number {
  if (!needle) return parsedLine;
  const current = lines[parsedLine - 1];
  if (current !== undefined && current.includes(needle)) return parsedLine;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i]!.includes(needle)) return i + 1;
  }
  return parsedLine;
}

function firstNeedleOfListItem(rendered: string): string {
  const first = rendered.split(/\r?\n/)[0] ?? "";
  return first.replace(BULLET_PREFIX, "").trim();
}

function correctLinkLine(lines: string[], itemStart: number, parsedItemLine: number, parsedLinkLine: number, target: string): number {
  const shifted = parsedLinkLine + (itemStart - parsedItemLine);
  const literal = `](${target})`;
  const atShifted = lines[shifted - 1];
  if (atShifted !== undefined && atShifted.includes(literal)) return shifted;
  for (let i = Math.max(0, itemStart - 1); i < lines.length; i++) {
    if (lines[i]!.includes(literal)) return i + 1;
  }
  return shifted;
}

function readDeclarations(raw: string): { imports: string[]; base: string[]; error?: string } {
  const normalized = raw.replace(/\r\n/g, "\n");
  try {
    const meta = readPlainSourceMetadata(normalized).metadata;
    return { imports: namesIn(meta[IMPORTS_DIRECTIVE]), base: namesIn(meta[BASE_DIRECTIVE]) };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const recovered = attempt(() => loadFrontmatter(normalized).metadata);
    return {
      imports: recovered ? namesIn(recovered[IMPORTS_DIRECTIVE]) : [],
      base: recovered ? namesIn(recovered[BASE_DIRECTIVE]) : [],
      error: message,
    };
  }
}

function collectResourcesForNodes(nodes: AnyNode[], lines: string[], itemStart: number, parsedItemLine: number, dirs: string[]): PlainItemNode["resources"] {
  const out: PlainItemNode["resources"] = [];
  for (const node of nodes) {
    for (const link of linksIn(node)) {
      const parsedLinkLine = lineNumber(link.node) ?? parsedItemLine;
      const line = correctLinkLine(lines, itemStart, parsedItemLine, parsedLinkLine, link.target);
      out.push({ text: link.text, target: link.target, file: resourceFile(link.target, dirs), line });
    }
  }
  return out;
}

function recordConceptUses(
  itemId: string,
  text: string,
  defines: string[],
  visibleDefs: Map<string, string>,
  conceptMap: Map<string, PlainConceptNode>,
): PlainItemNode["uses"] {
  const declaredSet = new Set<string>(defines);
  const seen = new Set<string>();
  const uses: PlainItemNode["uses"] = [];
  for (const concept of extractConceptsFromText(text)) {
    if (declaredSet.has(concept) || seen.has(concept)) continue;
    seen.add(concept);
    const defId = visibleDefs.get(concept) ?? null;
    uses.push({ concept, definition: defId });
    const conceptKey = defId !== null ? `${concept}\u0000${defId}` : `${concept}\u0000`;
    const cNode = conceptMap.get(conceptKey);
    if (cNode && !cNode.usedBy.includes(itemId)) cNode.usedBy.push(itemId);
  }
  return uses;
}

function mapScenarios(scenarios: Scenario[], lines: string[]): PlainScenario[] {
  return scenarios.map((sc) => ({
    id: sc.id,
    text: sc.text,
    line: matchSourceLine(lines, sc.lineNumber, `# ${sc.id}`),
  }));
}

function checkModuleParseError(node: PlainModuleNode, fileDirs: string[], importedFiles: Set<string>): string | undefined {
  const isShared =
    importedFiles.has(node.file) || isWithin(node.file, STDLIB_DIR) || isStdlibModule(node.module) || basename(dirname(node.file)) === "template";
  try {
    if (isShared) {
      sharedPlainFileParse(node.module, fileDirs);
    } else {
      plainFileParser(basename(node.file), fileDirs, { allowNoFunctionalities: true });
    }
    return undefined;
  } catch (err) {
    return err instanceof Error ? err.message : String(err);
  }
}

function linkModuleDeps(
  node: PlainModuleNode,
  decl: { imports: string[]; base: string[] },
  fileDirs: string[],
  importedFiles: Set<string>,
  ensureModule: (file: string, name?: string) => PlainModuleNode,
): void {
  for (const imp of decl.imports) {
    const resolved = attempt(() => modulePlainFile(imp, fileDirs)) ?? null;
    const abs = resolved ? resolve(resolved) : null;
    node.imports.push({ name: imp, file: abs });
    if (!abs) continue;
    importedFiles.add(abs);
    const target = ensureModule(abs, imp);
    if (!target.importedBy.some((l) => l.file === node.file)) target.importedBy.push({ name: node.module, file: node.file });
  }
  for (const base of decl.base) {
    const resolved = attempt(() => locateModule(base, fileDirs)) ?? null;
    const abs = resolved ? resolve(resolved) : null;
    node.base.push({ name: base, file: abs });
    if (!abs) continue;
    const target = ensureModule(abs, base);
    if (!target.baseOf.some((l) => l.file === node.file)) target.baseOf.push({ name: node.module, file: node.file });
  }
}

function buildModuleGraph(resolvedProject: string, projectDirs: string[]): Map<string, PlainModuleNode> {
  const moduleNodes = new Map<string, PlainModuleNode>();
  const queue: string[] = [];
  const importedFiles = new Set<string>();

  const ensureModule = (file: string, name?: string): PlainModuleNode => {
    const abs = resolve(file);
    let node = moduleNodes.get(abs);
    if (!node) {
      node = { file: abs, module: name ?? basename(abs, PLAIN_SOURCE_FILE_EXTENSION), imports: [], base: [], importedBy: [], baseOf: [], items: [] };
      moduleNodes.set(abs, node);
      queue.push(abs);
    }
    return node;
  };

  for (const file of listPlainNames(resolvedProject)) ensureModule(file);
  for (const file of listPlainNames(join(resolvedProject, "template"))) ensureModule(file);

  for (let i = 0; i < queue.length; i++) {
    const node = moduleNodes.get(queue[i]!)!;
    const fileDirs = resolveTemplateDirs(node.file, projectDirs);
    let raw: string;
    try {
      raw = readFileSync(node.file, "utf8");
    } catch (err) {
      node.error = err instanceof Error ? err.message : String(err);
      continue;
    }
    const decl = readDeclarations(raw);
    if (decl.error !== undefined) node.error = decl.error;
    linkModuleDeps(node, decl, fileDirs, importedFiles, ensureModule);
    if (node.error === undefined) {
      const parseErr = checkModuleParseError(node, fileDirs, importedFiles);
      if (parseErr !== undefined) node.error = parseErr;
    }
  }
  return moduleNodes;
}

function indexVisibleDefinitions(
  modNode: PlainModuleNode,
  definitions: Array<{ node: AnyNode; module: string }>,
  fileDirs: string[],
  lineCache: Map<string, string[]>,
  conceptMap: Map<string, PlainConceptNode>,
): Map<string, string> {
  const visibleDefs = new Map<string, string>();
  for (const def of definitions) {
    const defFile = def.module === modNode.module ? modNode.file : attempt(() => modulePlainFile(def.module, fileDirs));
    if (!defFile) continue;
    const absDefFile = resolve(defFile);
    const md = renderToMarkdown(def.node).trim();
    const parsedLine = lineNumber(def.node) ?? 1;
    const actualLine = matchSourceLine(readSourceLines(absDefFile, lineCache), parsedLine, firstNeedleOfListItem(md));
    const defId = `${absDefFile}:${actualLine}`;
    const [declared] = extractConceptsFromDefinition(md);
    const body = definitionText(md);
    for (const concept of declared) {
      if (!visibleDefs.has(concept)) visibleDefs.set(concept, defId);
      const cKey = `${concept}\u0000${defId}`;
      if (!conceptMap.has(cKey)) {
        conceptMap.set(cKey, { concept, definition: defId, module: def.module, text: body, usedBy: [] });
      }
    }
  }
  return visibleDefs;
}

interface GraphBuildContext {
  projectDirs: string[];
  lineCache: Map<string, string[]>;
  conceptMap: Map<string, PlainConceptNode>;
  items: PlainItemNode[];
  funcItemByKey: Map<string, PlainItemNode>;
}

function collectListSectionItems(
  modNode: PlainModuleNode,
  sectionName: typeof DEFINITIONS | typeof NON_FUNCTIONAL_REQUIREMENTS | typeof TEST_REQUIREMENTS,
  nodes: AnyNode[],
  importedFrom: Map<AnyNode, string>,
  params: { lines: string[]; fileDirs: string[]; visibleDefs: Map<string, string>; ctx: GraphBuildContext },
): void {
  const { lines, fileDirs, visibleDefs, ctx } = params;
  for (const node of nodes) {
    if (importedFrom.has(node)) continue;
    const md = renderToMarkdown(node).trim();
    const parsedLine = lineNumber(node) ?? 1;
    const actualLine = matchSourceLine(lines, parsedLine, firstNeedleOfListItem(md));
    const id = `${modNode.file}:${actualLine}`;
    const defines = sectionName === DEFINITIONS ? extractConceptsFromDefinition(md)[0] : [];
    const uses = recordConceptUses(id, md, defines, visibleDefs, ctx.conceptMap);
    const resources = collectResourcesForNodes([node], lines, actualLine, parsedLine, fileDirs);
    ctx.items.push({ id, file: modNode.file, module: modNode.module, section: sectionName, line: actualLine, text: md, defines, uses, resources });
    modNode.items.push(id);
  }
}

function collectModuleItems(modNode: PlainModuleNode, ctx: GraphBuildContext): void {
  const fileDirs = resolveTemplateDirs(modNode.file, ctx.projectDirs);
  const read = attempt(() => readModule(modNode.module, modNode.file, fileDirs));
  if (!read) return;
  const visibleDefs = indexVisibleDefinitions(modNode, read.definitions, fileDirs, ctx.lineCache, ctx.conceptMap);
  const parsed = read.parsed;
  if (!parsed) return;
  const lines = readSourceLines(modNode.file, ctx.lineCache);

  for (const sectionName of [DEFINITIONS, NON_FUNCTIONAL_REQUIREMENTS, TEST_REQUIREMENTS] as const) {
    const sec = sectionOf(parsed.plainSource, sectionName);
    if (sec) collectListSectionItems(modNode, sectionName, sec.children ?? [], parsed.importedFrom, { lines, fileDirs, visibleDefs, ctx });
  }

  for (const func of functionalitiesOf(parsed.plainSource)) {
    const text = renderTokens(func.body);
    const parsedLine = func.lineNumber;
    const actualLine = matchSourceLine(lines, parsedLine, `# ${func.id}`);
    const id = `${modNode.file}:${actualLine}`;
    const uses = recordConceptUses(id, text, [], visibleDefs, ctx.conceptMap);
    const resources = collectResourcesForNodes(func.body, lines, actualLine, parsedLine, fileDirs);
    const item: PlainItemNode = {
      id,
      file: modNode.file,
      module: modNode.module,
      section: FUNCTIONAL_REQUIREMENTS,
      line: actualLine,
      text,
      funcId: func.id,
      testPlainFile: null,
      scenarios: { conformance: [], acceptance: [] },
      defines: [],
      uses,
      resources,
    };
    ctx.items.push(item);
    modNode.items.push(id);
    const key = `${modNode.module}:${func.id}`;
    if (!ctx.funcItemByKey.has(key)) ctx.funcItemByKey.set(key, item);
  }
}

function bindOneTestFile(
  entry: { path: string; file: string; problem?: string },
  projectDirs: string[],
  funcItemByKey: Map<string, PlainItemNode>,
): PlainTestPlainFileNode {
  let raw: string;
  try {
    raw = readFileSync(entry.path, "utf8");
  } catch (err) {
    return {
      file: entry.path,
      module: null,
      funcId: null,
      item: null,
      conformance: [],
      acceptance: [],
      error: err instanceof Error ? err.message : String(err),
    };
  }
  const lines = raw.split(/\r?\n/);
  let parsedTest: ReturnType<typeof parseTestPlainFileSource>;
  try {
    parsedTest = parseTestPlainFileSource(raw, entry.file, projectDirs, {});
  } catch (err) {
    return {
      file: entry.path,
      module: null,
      funcId: null,
      item: null,
      conformance: [],
      acceptance: [],
      error: err instanceof Error ? err.message : String(err),
    };
  }
  const conformance = mapScenarios(parsedTest.conformanceTests, lines);
  const acceptance = mapScenarios(parsedTest.acceptanceTests, lines);
  if (entry.problem) {
    return { file: entry.path, module: parsedTest.module, funcId: parsedTest.funcId, item: null, conformance, acceptance, error: entry.problem };
  }
  const targetItem = funcItemByKey.get(`${parsedTest.module}:${parsedTest.funcId}`);
  if (!targetItem) {
    return {
      file: entry.path,
      module: parsedTest.module,
      funcId: parsedTest.funcId,
      item: null,
      conformance,
      acceptance,
      error: `${entry.file} binds to ${parsedTest.module}:${parsedTest.funcId}, and there is no such functional spec`,
    };
  }
  targetItem.testPlainFile = entry.path;
  targetItem.scenarios = { conformance, acceptance };
  return { file: entry.path, module: parsedTest.module, funcId: parsedTest.funcId, item: targetItem.id, conformance, acceptance };
}

/**
 * A project's ***plain as a graph: every .plain file in its folder and its `template/` folder, and every module they
 * import or require, wherever the parser finds it, the standard library's too. Never throws: a file that does not
 * parse is given with what its front matter says, what of its own text reads, and the error.
 */
export function plainGraph(projectDir: string): PlainGraph {
  const resolvedProject = resolve(projectDir);
  const projectDirs = resolveTemplateDirs(join(resolvedProject, `project${PLAIN_SOURCE_FILE_EXTENSION}`));
  const lineCache = new Map<string, string[]>();

  return withParseCache(() => {
    const moduleNodes = buildModuleGraph(resolvedProject, projectDirs);
    const conceptMap = new Map<string, PlainConceptNode>();
    for (const [concept, desc] of Object.entries(DEFAULT_CONCEPT_DEFINITIONS)) {
      conceptMap.set(`${concept}\u0000`, { concept, definition: null, module: null, text: desc, usedBy: [] });
    }
    const items: PlainItemNode[] = [];
    const funcItemByKey = new Map<string, PlainItemNode>();
    const ctx: GraphBuildContext = { projectDirs, lineCache, conceptMap, items, funcItemByKey };
    for (const modNode of moduleNodes.values()) {
      collectModuleItems(modNode, ctx);
    }
    const discoveredTests = attempt(() => projectTestFiles(resolvedProject)) ?? [];
    const testPlainFiles = discoveredTests.map((entry) => bindOneTestFile(entry, projectDirs, funcItemByKey));
    return { modules: [...moduleNodes.values()], items, concepts: [...conceptMap.values()], testPlainFiles };
  });
}
