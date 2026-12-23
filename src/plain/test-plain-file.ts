/**
 * Parsing and validation of test `.plain` files (conformance and acceptance scenarios).
 * Implements `plain:read-scenarios`.
 */

import { load as yamlLoad } from "js-yaml";
import { extractConceptsFromText } from "./concepts.ts";
import { PlainSyntaxError } from "./errors.ts";
import { getLoadedTemplates } from "./files.ts";
import { missingLinkError } from "./link-errors.ts";
import { resolveLinkedResource } from "./linked-resources.ts";
import { normalizeLineEndings, PLAIN_SOURCE_FILE_EXTENSION, restoreStrippedLines } from "./frontmatter.ts";
import { renderPlainSource } from "./liquid.ts";
import { getRawText, parseMarkdown, traverse, type LinkedResource } from "./markdown.ts";
import { processSectionCodeVariables } from "./marshall.ts";
import { isSemanticId, type CodeVariable, type ScenarioItem } from "./memento.ts";

// plain:read-scenarios: frontmatter and section constants
export const MODULE_KEY = "module";
export const FUNC_ID_KEY = "func_id";
export const FRONTMATTER_KEYS = [MODULE_KEY, FUNC_ID_KEY];
export const SECTION_HEADINGS = ["conformance tests", "acceptance tests"] as const;

export interface Scenario {
  id: string;
  lineNumber: number;
  text: string;
  linkedResources: LinkedResource[];
  codeVariables: CodeVariable[];
}

export interface TestPlainFile {
  name: string;
  module: string;
  funcId: string;
  conformanceTests: Scenario[];
  acceptanceTests: Scenario[];
}

// plain:read-scenarios: convert a Scenario to a ScenarioItem
export function scenarioItem(scenario: Scenario): ScenarioItem {
  const item: ScenarioItem = {
    id: scenario.id,
    text: scenario.text,
    linked_resources: [...scenario.linkedResources],
  };
  if (scenario.codeVariables.length > 0) {
    item.code_variables = [...scenario.codeVariables];
  }
  return item;
}

// plain:read-scenarios: return all scenarios in a TestPlainFile (conformance then acceptance)
export function scenariosOf(file: TestPlainFile): Scenario[] {
  return [...file.conformanceTests, ...file.acceptanceTests];
}

// plain:read-scenarios: check if metadata looks like a test plain file
export function isTestPlainFile(metadata: Record<string, unknown>): boolean {
  return MODULE_KEY in metadata && FUNC_ID_KEY in metadata;
}

// plain:read-scenarios: load raw YAML frontmatter and body
export function loadFrontmatter(text: string): { metadata: Record<string, unknown>; content: string } {
  const normalized = normalizeLineEndings(text);
  const match = /^---[ \t]*\n([\s\S]*?)^---[ \t]*(?:\n|$)/m.exec(normalized);
  if (!match || match.index !== 0) {
    return { metadata: {}, content: normalized };
  }
  const loaded = yamlLoad(match[1] ?? "");
  const metadata = loaded && typeof loaded === "object" && !Array.isArray(loaded) ? { ...(loaded as Record<string, unknown>) } : {};
  return { metadata, content: normalized.slice(match[0].length) };
}

// plain:read-scenarios: validate and read test plain file metadata
export function readMetadata(text: string, name: string): { metadata: Record<string, unknown>; content: string } {
  let parsed: { metadata: Record<string, unknown>; content: string };
  try {
    parsed = loadFrontmatter(text);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    throw new PlainSyntaxError(`Test plain file '${name}' has invalid frontmatter: ${msg}`);
  }

  for (const key of FRONTMATTER_KEYS) {
    if (!(key in parsed.metadata)) {
      throw new PlainSyntaxError(`Plain syntax error: '${name}' is not a test plain file; it must have both \`module:\` and \`func_id:\` in its frontmatter.`);
    }
    const val = parsed.metadata[key];
    if (typeof val !== "string" || !val.trim()) {
      throw new PlainSyntaxError(`Test plain file '${name}': the frontmatter key \`${key}:\` must be a non-empty string.`);
    }
  }

  for (const key of Object.keys(parsed.metadata)) {
    if (!FRONTMATTER_KEYS.includes(key)) {
      throw new PlainSyntaxError(`Test plain file '${name}' has the frontmatter key \`${key}:\`; only \`module:\` and \`func_id:\` are allowed.`);
    }
  }

  return parsed;
}

// plain:read-scenarios: parse scenarios from rendered test plain file text
interface ScenarioParseState {
  result: Record<string, Scenario[]>;
  sectionLines: Record<string, number>;
  currentSection: string | null;
  currentId: string | null;
  currentLine: number;
  currentBody: string[];
  fenceChar: string | null;
  fenceLen: number;
  seenIds: Map<string, number>;
}

function flushScenario(state: ScenarioParseState, name: string): void {
  if (state.currentId === null || state.currentSection === null) return;
  while (state.currentBody.length > 0 && state.currentBody[0]!.trim() === "") state.currentBody.shift();
  while (state.currentBody.length > 0 && state.currentBody[state.currentBody.length - 1]!.trim() === "") {
    state.currentBody.pop();
  }
  const bodyText = state.currentBody.join("\n");
  if (!bodyText.trim()) {
    throw new PlainSyntaxError(`Plain syntax error: Test plain file '${name}', line ${state.currentLine}: scenario '# ${state.currentId}' has an empty body.`);
  }
  state.result[state.currentSection]!.push({
    id: state.currentId,
    lineNumber: state.currentLine,
    text: bodyText,
    linkedResources: [],
    codeVariables: [],
  });
  state.currentId = null;
  state.currentBody = [];
}

function handleFenceState(state: ScenarioParseState, line: string): boolean {
  if (state.fenceChar !== null) {
    const closeRe = new RegExp(`^[ \\t]*${state.fenceChar}{${state.fenceLen},}[ \\t]*$`);
    if (closeRe.test(line)) {
      state.fenceChar = null;
      state.fenceLen = 0;
    }
    if (state.currentId !== null) state.currentBody.push(line);
    return true;
  }
  const openMatch = /^[ \t]*(`{3,}|~{3,})/.exec(line);
  if (openMatch) {
    state.fenceChar = openMatch[1]![0]!;
    state.fenceLen = openMatch[1]!.length;
    if (state.currentId !== null) state.currentBody.push(line);
    return true;
  }
  return false;
}

function handleSectionMarker(state: ScenarioParseState, line: string, lineNo: number, name: string): boolean {
  const secMatch = /^\*\*\*([^*]+)\*\*\*[ \t]*$/.exec(line.trim());
  if (!secMatch) return false;
  flushScenario(state, name);
  const secName = secMatch[1]!.trim().toLowerCase();
  if (!(SECTION_HEADINGS as readonly string[]).includes(secName)) {
    throw new PlainSyntaxError(`Plain syntax error: Test plain file '${name}', line ${lineNo}: unrecognised section '***${secName}***'.`);
  }
  if (secName in state.result) {
    throw new PlainSyntaxError(`Plain syntax error: Test plain file '${name}', line ${lineNo}: duplicate section '***${secName}***'.`);
  }
  if (secName === "conformance tests" && "acceptance tests" in state.result) {
    throw new PlainSyntaxError(
      `Plain syntax error: Test plain file '${name}', line ${lineNo}: '***conformance tests***' must precede '***acceptance tests***'.`,
    );
  }
  state.result[secName] = [];
  state.sectionLines[secName] = lineNo;
  state.currentSection = secName;
  return true;
}

function handleScenarioHeading(state: ScenarioParseState, line: string, lineNo: number, name: string): boolean {
  const headingMatch = /^#\s+(.+)$/.exec(line);
  if (!headingMatch) return false;
  if (state.currentSection === null) {
    throw new PlainSyntaxError(`Plain syntax error: Test plain file '${name}', line ${lineNo}: scenario heading before any section.`);
  }
  flushScenario(state, name);
  const id = headingMatch[1]!.trim();
  if (!isSemanticId(id)) {
    throw new PlainSyntaxError(
      `Plain syntax error: Syntax error at line ${lineNo} in test plain file '${name}': Invalid scenario-id (\`${id}\`). A scenario-id is lowercase letters and digits, with single hyphens between them.`,
    );
  }
  const firstLine = state.seenIds.get(id);
  if (firstLine !== undefined) {
    throw new PlainSyntaxError(
      `Plain syntax error: Test plain file '${name}', line ${lineNo}: duplicate scenario id '${id}' (first defined at line ${firstLine}).`,
    );
  }
  state.seenIds.set(id, lineNo);
  state.currentId = id;
  state.currentLine = lineNo;
  state.currentBody = [];
  return true;
}

function validateReadScenariosResult(state: ScenarioParseState, name: string): void {
  const sections = Object.keys(state.result);
  if (sections.length === 0) {
    throw new PlainSyntaxError(`Plain syntax error: Test plain file '${name}' has no scenarios.`);
  }
  for (const sec of sections) {
    if (state.result[sec]!.length === 0) {
      throw new PlainSyntaxError(
        `Plain syntax error: Syntax error at line ${state.sectionLines[sec]} in test plain file '${name}': ***${sec}*** section has no scenarios. Leave out a section with none.`,
      );
    }
  }
}

export function readScenarios(renderedText: string, name: string): Record<string, Scenario[]> {
  const lines = normalizeLineEndings(renderedText).split("\n");
  const state: ScenarioParseState = {
    result: {},
    sectionLines: {},
    currentSection: null,
    currentId: null,
    currentLine: 0,
    currentBody: [],
    fenceChar: null,
    fenceLen: 0,
    seenIds: new Map<string, number>(),
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const lineNo = i + 1;
    if (handleFenceState(state, line)) continue;
    if (handleSectionMarker(state, line, lineNo, name)) continue;
    if (handleScenarioHeading(state, line, lineNo, name)) continue;
    if (state.currentId !== null) {
      state.currentBody.push(line);
    } else if (line.trim() !== "" && !line.trim().startsWith(">")) {
      throw new PlainSyntaxError(`Plain syntax error: Test plain file '${name}', line ${lineNo}: unexpected content outside a scenario.`);
    }
  }

  if (state.fenceChar !== null) {
    throw new PlainSyntaxError(`Plain syntax error: Test plain file '${name}' has an unclosed code fence.`);
  }
  flushScenario(state, name);

  validateReadScenariosResult(state, name);
  return state.result;
}

// plain:read-scenarios: validate and record linked resources in a scenario
export function findScenarioLinkedResources(scenario: Scenario, templateDirs: string[], name: string): LinkedResource[] {
  const tree = parseMarkdown(scenario.text);
  const links = traverse(tree, "link");
  const resources: LinkedResource[] = [];

  for (const link of links) {
    const children = link.children ?? [];
    if (children.length !== 1) {
      throw new PlainSyntaxError(`Plain syntax error: Test plain file '${name}', line ${scenario.lineNumber}: link must have a single text child.`);
    }
    const label = getRawText(children[0]!);
    const target = typeof link.url === "string" ? link.url : "";
    if (!target || target.startsWith("/") || /^[a-zA-Z]+:/.test(target)) {
      throw new PlainSyntaxError(
        `Plain syntax error: Test plain file '${name}', line ${scenario.lineNumber}: link target '${target}' must be a relative path.`,
      );
    }
    if (target.endsWith(PLAIN_SOURCE_FILE_EXTENSION)) {
      throw new PlainSyntaxError(
        `Plain syntax error: Test plain file '${name}', line ${scenario.lineNumber}: link target '${target}' cannot be a ${PLAIN_SOURCE_FILE_EXTENSION} file.`,
      );
    }
    if (!resolveLinkedResource(templateDirs, target)) {
      throw missingLinkError(target, templateDirs, `test plain file '${name}', scenario '${scenario.id}'`);
    }
    resources.push({ text: label, target });
  }

  return resources;
}

// plain:read-scenarios: parse a test plain file from source text
export function parseTestPlainFileSource(
  plainSourceText: string,
  name: string,
  templateDirs: string[],
  codeVariables: Record<string, Record<string, string>>,
): TestPlainFile {
  const { metadata, content } = readMetadata(plainSourceText, name);
  const restored = restoreStrippedLines(plainSourceText, content);
  const [, loadedTemplates] = getLoadedTemplates(templateDirs, restored, name);
  const rendered = renderPlainSource(restored, loadedTemplates, codeVariables);
  const sections = readScenarios(rendered, name);

  const conformanceTests = sections["conformance tests"] ?? [];
  const acceptanceTests = sections["acceptance tests"] ?? [];

  for (const s of [...conformanceTests, ...acceptanceTests]) {
    s.linkedResources = findScenarioLinkedResources(s, templateDirs, name);
    const holder: { code_variables?: CodeVariable[] } & Record<string, unknown> = { text: s.text };
    processSectionCodeVariables(holder, codeVariables, "text");
    if (holder.code_variables) {
      s.codeVariables = holder.code_variables;
    }
  }

  return {
    name,
    module: String(metadata[MODULE_KEY]).trim(),
    funcId: String(metadata[FUNC_ID_KEY]).trim(),
    conformanceTests,
    acceptanceTests,
  };
}

// plain:read-scenarios: validate that all concepts referenced in scenarios are defined
export function validateScenarioConcepts(file: TestPlainFile, concepts: Set<string>): string[] {
  const errors: string[] = [];
  for (const s of scenariosOf(file)) {
    for (const c of extractConceptsFromText(s.text)) {
      if (!concepts.has(c)) {
        errors.push(`Undefined concept ${c} in test plain file '${file.name}', scenario '# ${s.id}'.`);
      }
    }
  }
  return errors;
}
