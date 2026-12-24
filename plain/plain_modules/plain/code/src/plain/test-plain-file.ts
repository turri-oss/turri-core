import { load as loadYaml } from "js-yaml";
import { DEFAULT_CONCEPTS, extractConceptsFromText } from "./concepts.ts";
import { PlainSyntaxError } from "./errors.ts";
import { getLoadedTemplates } from "./files.ts";
import { normalizeLineEndings, restoreStrippedLines } from "./frontmatter.ts";
import { findLinkedResources } from "./linked-resources.ts";
import { renderPlainSource } from "./liquid.ts";
import { parseMarkdown, type LinkedResource } from "./markdown.ts";
import { processSectionCodeVariables } from "./marshall.ts";
import { ACCEPTANCE_TEST_HEADING, CONFORMANCE_TEST_HEADING, isSemanticId, type CodeVariable, type ScenarioItem } from "./memento.ts";

// :Plain: func-id: read-scenarios
export const MODULE_KEY = "module";
// :Plain: func-id: read-scenarios
export const FUNC_ID_KEY = "func_id";
// :Plain: func-id: read-scenarios
export const FRONTMATTER_KEYS: string[] = [MODULE_KEY, FUNC_ID_KEY];
// :Plain: func-id: read-scenarios
export const SECTION_HEADINGS: readonly ["conformance tests", "acceptance tests"] = [CONFORMANCE_TEST_HEADING, ACCEPTANCE_TEST_HEADING];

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

const FRONTMATTER_BLOCK = /^-{3,}[ \t]*\n(?:([\s\S]*?)\n)?-{3,}[ \t]*(?:\n|$)/;
const SECTION_LINE = /^\*\*\*([^*].*)\*\*\*$/;
const SCENARIO_HEADING = /^#\s+(.+)$/;
const FENCE_OPEN = /^[ \t]*(?:(`{3,})[^`]*|(~{3,}).*)$/;

function at(lineNumber: number, name: string): string {
  return `Syntax error at line ${lineNumber} in test plain file '${name}'`;
}

function syntax(message: string): PlainSyntaxError {
  return new PlainSyntaxError(`Plain syntax error: ${message}`);
}

// :Plain: func-id: read-scenarios
export function scenarioItem(scenario: Scenario): ScenarioItem {
  const item: ScenarioItem = {
    id: scenario.id,
    text: scenario.text,
    linked_resources: scenario.linkedResources,
  };
  if (scenario.codeVariables.length > 0) item.code_variables = scenario.codeVariables;
  return item;
}

// :Plain: func-id: read-scenarios
export function scenariosOf(file: TestPlainFile): Scenario[] {
  return [...file.conformanceTests, ...file.acceptanceTests];
}

// :Plain: func-id: read-scenarios
export function isTestPlainFile(metadata: Record<string, unknown>): boolean {
  return MODULE_KEY in metadata && FUNC_ID_KEY in metadata;
}

// :Plain: func-id: read-scenarios
export function loadFrontmatter(text: string): { metadata: Record<string, unknown>; content: string } {
  const normalized = normalizeLineEndings(text);
  const match = FRONTMATTER_BLOCK.exec(normalized);
  if (!match) return { metadata: {}, content: normalized.trim() };
  const parsed = loadYaml(match[1] ?? "");
  const metadata = typeof parsed === "object" && parsed !== null && !Array.isArray(parsed) ? { ...(parsed as Record<string, unknown>) } : {};
  return { metadata, content: normalized.slice(match[0].length).trim() };
}

// :Plain: func-id: read-scenarios
export function readMetadata(text: string, name: string): { metadata: Record<string, unknown>; content: string } {
  let loaded: { metadata: Record<string, unknown>; content: string };
  try {
    loaded = loadFrontmatter(text);
  } catch (e) {
    throw syntax(`Test plain file '${name}' has invalid frontmatter: ${e instanceof Error ? e.message : String(e)}`);
  }
  const { metadata, content } = loaded;
  for (const key of FRONTMATTER_KEYS) {
    if (!(key in metadata)) throw syntax(`Test plain file '${name}' has no \`${key}:\` key in its frontmatter.`);
    const value = metadata[key];
    if (typeof value !== "string" || value.trim() === "") {
      throw syntax(`Test plain file '${name}': the frontmatter key \`${key}:\` must be a non-empty string.`);
    }
    metadata[key] = value.trim();
  }
  for (const key of Object.keys(metadata)) {
    if (!FRONTMATTER_KEYS.includes(key)) {
      throw syntax(`Test plain file '${name}' has the frontmatter key \`${key}:\`; only \`module:\` and \`func_id:\` are allowed.`);
    }
  }
  return { metadata, content };
}

interface ActiveScenario {
  id: string;
  lineNumber: number;
  lines: string[];
}

interface ScenarioScanState {
  name: string;
  currentSection: string | null;
  current: ActiveScenario | null;
  fenceChar: string | null;
  fenceLen: number;
  sectionLines: Map<string, number>;
  headingLines: Map<string, number>;
  result: Record<string, Scenario[]>;
}

function finishScenario(state: ScenarioScanState): void {
  const current = state.current;
  if (!current) return;
  if (state.fenceChar !== null) {
    throw syntax(`${at(current.lineNumber, state.name)}: Scenario \`${current.id}\` has a code fence that is not closed.`);
  }
  let start = 0;
  let end = current.lines.length;
  while (start < end && current.lines[start]!.trim() === "") start++;
  while (end > start && current.lines[end - 1]!.trim() === "") end--;
  const text = current.lines.slice(start, end).join("\n");
  if (!text.trim()) {
    throw syntax(`${at(current.lineNumber, state.name)}: Scenario \`${current.id}\` has no text.`);
  }
  state.result[state.currentSection!]!.push({
    id: current.id,
    lineNumber: current.lineNumber,
    text,
    linkedResources: [],
    codeVariables: [],
  });
  state.current = null;
}

function handleTestSectionLine(state: ScenarioScanState, trimmed: string, lineNumber: number): void {
  const where = at(lineNumber, state.name);
  finishScenario(state);
  const heading = trimmed.slice(3, -3).trim().toLowerCase();
  if (!(SECTION_HEADINGS as readonly string[]).includes(heading)) {
    throw syntax(
      `${where}: Invalid section (\`${trimmed}\`). A test plain file has the sections \`***${SECTION_HEADINGS[0]}***\` and \`***${SECTION_HEADINGS[1]}***\`, in this order.`,
    );
  }
  if (state.sectionLines.has(heading)) {
    throw syntax(`${where}: Duplicate section \`***${heading}***\`.`);
  }
  if (heading === SECTION_HEADINGS[0] && state.sectionLines.has(SECTION_HEADINGS[1])) {
    throw syntax(`${where}: The \`***${heading}***\` section must come before \`***${SECTION_HEADINGS[1]}***\`.`);
  }
  state.sectionLines.set(heading, lineNumber);
  state.currentSection = heading;
}

function handleScenarioHeading(state: ScenarioScanState, scenarioId: string, lineNumber: number): void {
  const where = at(lineNumber, state.name);
  if (!state.currentSection) {
    throw syntax(`${where}: Scenario \`${scenarioId}\` comes before the first section; a test plain file starts with \`***${SECTION_HEADINGS[0]}***\`.`);
  }
  finishScenario(state);
  if (!isSemanticId(scenarioId)) {
    throw syntax(`${where}: Invalid scenario-id (\`${scenarioId}\`). A scenario-id is lowercase letters and digits, with single hyphens between them.`);
  }
  if (state.headingLines.has(scenarioId)) {
    throw syntax(`${where}: Duplicate scenario-id \`${scenarioId}\`; it is first used at line ${state.headingLines.get(scenarioId)}.`);
  }
  state.headingLines.set(scenarioId, lineNumber);
  state.current = { id: scenarioId, lineNumber, lines: [] };
}

function isClosingFence(line: string, fenceChar: string, fenceLen: number): boolean {
  const trimmed = line.trim();
  if (trimmed.length < fenceLen) return false;
  for (const ch of trimmed) {
    if (ch !== fenceChar) return false;
  }
  return true;
}

function handleScenarioLine(state: ScenarioScanState, line: string, lineNumber: number): void {
  if (state.fenceChar !== null) {
    state.current!.lines.push(line);
    if (isClosingFence(line, state.fenceChar, state.fenceLen)) {
      state.fenceChar = null;
      state.fenceLen = 0;
    }
    return;
  }

  const trimmed = line.trim();
  if (trimmed === "") {
    if (state.current) state.current.lines.push("");
    return;
  }
  if (trimmed.startsWith(">")) return;

  if (SECTION_LINE.test(trimmed)) {
    handleTestSectionLine(state, trimmed, lineNumber);
    return;
  }
  const headingMatch = SCENARIO_HEADING.exec(line);
  if (headingMatch) {
    handleScenarioHeading(state, headingMatch[1]!.trim(), lineNumber);
    return;
  }

  const where = at(lineNumber, state.name);
  if (!state.currentSection) {
    throw syntax(`${where}: Content before the first section (\`${trimmed}\`); a test plain file starts with \`***${SECTION_HEADINGS[0]}***\`.`);
  }
  if (!state.current) {
    throw syntax(`${where}: Content before the first \`# <scenario-id>\` heading in the \`${state.currentSection}\` section (\`${trimmed}\`).`);
  }
  const fenceMatch = FENCE_OPEN.exec(line);
  if (fenceMatch) {
    const fence = (fenceMatch[1] ?? fenceMatch[2])!;
    state.fenceChar = fence[0]!;
    state.fenceLen = fence.length;
  }
  state.current.lines.push(line);
}

// :Plain: func-id: read-scenarios
export function readScenarios(renderedText: string, name: string): Record<string, Scenario[]> {
  const state: ScenarioScanState = {
    name,
    currentSection: null,
    current: null,
    fenceChar: null,
    fenceLen: 0,
    sectionLines: new Map(),
    headingLines: new Map(),
    result: {
      [CONFORMANCE_TEST_HEADING]: [],
      [ACCEPTANCE_TEST_HEADING]: [],
    },
  };

  const lines = normalizeLineEndings(renderedText).split("\n");
  for (let i = 0; i < lines.length; i++) {
    handleScenarioLine(state, lines[i]!, i + 1);
  }
  finishScenario(state);

  if (state.sectionLines.size === 0) {
    throw syntax(`Test plain file '${name}' has no scenarios. A functional spec with none has no test plain file: delete it.`);
  }
  for (const heading of state.sectionLines.keys()) {
    if (state.result[heading]!.length === 0) {
      throw syntax(`${at(state.sectionLines.get(heading)!, name)}: The \`***${heading}***\` section has no scenarios. Leave out a section with none.`);
    }
  }
  return state.result;
}

// :Plain: func-id: read-scenarios
export function findScenarioLinkedResources(scenario: Scenario, templateDirs: string[], name: string): LinkedResource[] {
  const doc = parseMarkdown(scenario.text);
  const where = ` in test plain file '${name}', scenario \`${scenario.id}\``;
  return findLinkedResources([doc], templateDirs, where);
}

function finalizeScenario(scenario: Scenario, templateDirs: string[], name: string, codeVariables: Record<string, Record<string, string>>): void {
  scenario.linkedResources = findScenarioLinkedResources(scenario, templateDirs, name);
  const holder: { code_variables?: CodeVariable[] } & Record<string, unknown> = { text: scenario.text };
  processSectionCodeVariables(holder, codeVariables, "text");
  scenario.text = holder.text as string;
  if (holder.code_variables) scenario.codeVariables = holder.code_variables;
}

// :Plain: func-id: read-scenarios
export function parseTestPlainFileSource(
  plainSourceText: string,
  name: string,
  templateDirs: string[],
  codeVariables: Record<string, Record<string, string>>,
): TestPlainFile {
  const { metadata, content } = readMetadata(plainSourceText, name);
  const restored = restoreStrippedLines(plainSourceText, content);
  const [, loadedTemplates] = getLoadedTemplates(templateDirs, normalizeLineEndings(plainSourceText), name);
  const rendered = renderPlainSource(restored, loadedTemplates, codeVariables);
  const sections = readScenarios(rendered, name);
  const conformanceTests = sections[CONFORMANCE_TEST_HEADING] ?? [];
  const acceptanceTests = sections[ACCEPTANCE_TEST_HEADING] ?? [];

  for (const scenario of conformanceTests) finalizeScenario(scenario, templateDirs, name, codeVariables);
  for (const scenario of acceptanceTests) finalizeScenario(scenario, templateDirs, name, codeVariables);

  return {
    name,
    module: metadata[MODULE_KEY] as string,
    funcId: metadata[FUNC_ID_KEY] as string,
    conformanceTests,
    acceptanceTests,
  };
}

// :Plain: func-id: read-scenarios
export function validateScenarioConcepts(file: TestPlainFile, concepts: Set<string>): string[] {
  const errors: string[] = [];
  for (const scenario of scenariosOf(file)) {
    for (const concept of extractConceptsFromText(scenario.text)) {
      if (!concepts.has(concept) && !DEFAULT_CONCEPTS.has(concept)) {
        errors.push(`${at(scenario.lineNumber, file.name)}: Concept ${concept} used in scenario \`${scenario.id}\` is not defined in module '${file.module}'.`);
      }
    }
  }
  return errors;
}
