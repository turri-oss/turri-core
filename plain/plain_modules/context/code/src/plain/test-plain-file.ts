// Test plain file parsing: frontmatter, conformance/acceptance scenarios, links and concepts.
import { load as loadYaml } from "js-yaml";
import { extractConceptsFromText } from "./concepts.ts";
import { PlainSyntaxError } from "./errors.ts";
import { getLoadedTemplates } from "./files.ts";
import { normalizeLineEndings, restoreStrippedLines } from "./frontmatter.ts";
import { findLinkedResources } from "./linked-resources.ts";
import { renderPlainSource } from "./liquid.ts";
import { parseMarkdown, type LinkedResource } from "./markdown.ts";
import { processSectionCodeVariables } from "./marshall.ts";
import { ACCEPTANCE_TEST_HEADING, CONFORMANCE_TEST_HEADING, isSemanticId, type CodeVariable, type ScenarioItem } from "./memento.ts";

export const MODULE_KEY = "module";
export const FUNC_ID_KEY = "func_id";
export const FRONTMATTER_KEYS: string[] = [MODULE_KEY, FUNC_ID_KEY];
export const SECTION_HEADINGS = [CONFORMANCE_TEST_HEADING, ACCEPTANCE_TEST_HEADING] as const;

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
const HEADING_LINE = /^#(?!#)(?:\s+(.*))?$/;
const OPEN_FENCE = /^[ \t]*(`{3,}|~{3,})/;

function syntaxError(message: string): PlainSyntaxError {
  return new PlainSyntaxError(`Plain syntax error: ${message}`);
}

function at(lineNumber: number, name: string): string {
  return `Syntax error at line ${lineNumber} in test plain file '${name}'`;
}

export function scenarioItem(scenario: Scenario): ScenarioItem {
  const item: ScenarioItem = {
    id: scenario.id,
    text: scenario.text,
    linked_resources: scenario.linkedResources.map((r) => ({ text: r.text, target: r.target })),
  };
  if (scenario.codeVariables.length > 0) {
    item.code_variables = scenario.codeVariables.map((v) => ({ name: v.name, value: v.value }));
  }
  return item;
}

export function scenariosOf(file: TestPlainFile): Scenario[] {
  return [...file.conformanceTests, ...file.acceptanceTests];
}

export function isTestPlainFile(metadata: Record<string, unknown>): boolean {
  return MODULE_KEY in metadata && FUNC_ID_KEY in metadata;
}

export function loadFrontmatter(text: string): { metadata: Record<string, unknown>; content: string } {
  const normalized = normalizeLineEndings(text);
  const match = FRONTMATTER_BLOCK.exec(normalized);
  if (!match) return { metadata: {}, content: normalized.trim() };
  const loaded = loadYaml(match[1] ?? "");
  const metadata = typeof loaded === "object" && loaded !== null && !Array.isArray(loaded) ? { ...(loaded as Record<string, unknown>) } : {};
  return { metadata, content: normalized.slice(match[0].length).trim() };
}

export function readMetadata(text: string, name: string): { metadata: Record<string, unknown>; content: string } {
  let loaded: { metadata: Record<string, unknown>; content: string };
  try {
    loaded = loadFrontmatter(text);
  } catch (e) {
    throw syntaxError(`Test plain file '${name}' has invalid frontmatter: ${e instanceof Error ? e.message : String(e)}`);
  }

  const { metadata } = loaded;
  for (const key of FRONTMATTER_KEYS) {
    if (!(key in metadata)) {
      throw syntaxError(`Test plain file '${name}' has no \`${key}:\` key in its frontmatter.`);
    }
    const value = metadata[key];
    if (typeof value !== "string" || value.trim() === "") {
      throw syntaxError(`Test plain file '${name}': the frontmatter key \`${key}:\` must be a non-empty string.`);
    }
  }
  for (const key of Object.keys(metadata)) {
    if (!FRONTMATTER_KEYS.includes(key)) {
      throw syntaxError(`Test plain file '${name}' has the frontmatter key \`${key}:\`; only \`module:\` and \`func_id:\` are allowed.`);
    }
  }
  return loaded;
}

interface ActiveScenario {
  id: string;
  lineNumber: number;
  lines: string[];
  fence: { char: string; length: number } | null;
}

interface ScenarioReaderState {
  name: string;
  result: Record<string, Scenario[]>;
  sectionLines: Map<string, number>;
  headingLines: Map<string, number>;
  currentSection: string | null;
  current: ActiveScenario | null;
}

function isClosingFence(line: string, fence: { char: string; length: number }): boolean {
  const trimmed = line.trim();
  if (trimmed.length < fence.length) return false;
  for (let i = 0; i < trimmed.length; i += 1) {
    if (trimmed[i] !== fence.char) return false;
  }
  return true;
}

function trimOuterBlankLines(lines: string[]): string[] {
  let start = 0;
  let end = lines.length;
  while (start < end && lines[start]!.trim() === "") start += 1;
  while (end > start && lines[end - 1]!.trim() === "") end -= 1;
  return lines.slice(start, end);
}

function closeScenario(state: ScenarioReaderState): void {
  const current = state.current;
  if (!current) return;
  if (current.fence) {
    throw syntaxError(`${at(current.lineNumber, state.name)}: Scenario \`${current.id}\` has a code fence that is not closed.`);
  }
  const body = trimOuterBlankLines(current.lines).join("\n");
  if (body.trim() === "") {
    throw syntaxError(`${at(current.lineNumber, state.name)}: Scenario \`${current.id}\` has no text.`);
  }
  state.result[state.currentSection!]!.push({
    id: current.id,
    lineNumber: current.lineNumber,
    text: body,
    linkedResources: [],
    codeVariables: [],
  });
  state.current = null;
}

function handleScenarioSection(state: ScenarioReaderState, lineNum: number, trimmed: string, inner: string): void {
  closeScenario(state);
  const where = at(lineNum, state.name);
  const heading = inner.toLowerCase();

  if (heading !== SECTION_HEADINGS[0] && heading !== SECTION_HEADINGS[1]) {
    throw syntaxError(
      `${where}: Invalid section (\`${trimmed}\`). A test plain file has the sections \`***${SECTION_HEADINGS[0]}***\` and \`***${SECTION_HEADINGS[1]}***\`, in this order.`,
    );
  }
  if (state.sectionLines.has(heading)) {
    throw syntaxError(`${where}: Duplicate section \`***${heading}***\`.`);
  }
  if (heading === SECTION_HEADINGS[0] && state.sectionLines.has(SECTION_HEADINGS[1])) {
    throw syntaxError(`${where}: The \`***${heading}***\` section must come before \`***${SECTION_HEADINGS[1]}***\`.`);
  }

  state.sectionLines.set(heading, lineNum);
  state.currentSection = heading;
}

function handleScenarioHeading(state: ScenarioReaderState, lineNum: number, scenarioId: string): void {
  closeScenario(state);
  const where = at(lineNum, state.name);

  if (!state.currentSection) {
    throw syntaxError(`${where}: Scenario \`${scenarioId}\` comes before the first section; a test plain file starts with \`***${SECTION_HEADINGS[0]}***\`.`);
  }
  if (!isSemanticId(scenarioId)) {
    throw syntaxError(`${where}: Invalid scenario-id (\`${scenarioId}\`). A scenario-id is lowercase letters and digits, with single hyphens between them.`);
  }
  if (state.headingLines.has(scenarioId)) {
    throw syntaxError(`${where}: Duplicate scenario-id \`${scenarioId}\`; it is first used at line ${state.headingLines.get(scenarioId)}.`);
  }

  state.headingLines.set(scenarioId, lineNum);
  state.current = { id: scenarioId, lineNumber: lineNum, lines: [], fence: null };
}

function processScenarioLine(state: ScenarioReaderState, line: string, lineNum: number): void {
  if (state.current?.fence) {
    state.current.lines.push(line);
    if (isClosingFence(line, state.current.fence)) {
      state.current.fence = null;
    }
    return;
  }

  const trimmed = line.trim();
  if (trimmed.startsWith(">")) return;

  const sectionMatch = SECTION_LINE.exec(trimmed);
  if (sectionMatch) {
    handleScenarioSection(state, lineNum, trimmed, sectionMatch[1]!);
    return;
  }

  const headingMatch = HEADING_LINE.exec(trimmed);
  if (headingMatch) {
    handleScenarioHeading(state, lineNum, (headingMatch[1] ?? "").trim());
    return;
  }

  if (state.current) {
    const fenceMatch = OPEN_FENCE.exec(line);
    if (fenceMatch) {
      state.current.fence = { char: fenceMatch[1]![0]!, length: fenceMatch[1]!.length };
    }
    state.current.lines.push(line);
    return;
  }

  if (trimmed === "") return;
  const where = at(lineNum, state.name);
  if (!state.currentSection) {
    throw syntaxError(`${where}: Content before the first section (\`${trimmed}\`); a test plain file starts with \`***${SECTION_HEADINGS[0]}***\`.`);
  }
  throw syntaxError(`${where}: Content before the first \`# <scenario-id>\` heading in the \`${state.currentSection}\` section (\`${trimmed}\`).`);
}

export function readScenarios(renderedText: string, name: string): Record<string, Scenario[]> {
  const state: ScenarioReaderState = {
    name,
    result: { [SECTION_HEADINGS[0]]: [], [SECTION_HEADINGS[1]]: [] },
    sectionLines: new Map(),
    headingLines: new Map(),
    currentSection: null,
    current: null,
  };

  const lines = normalizeLineEndings(renderedText).split("\n");
  for (let i = 0; i < lines.length; i += 1) {
    processScenarioLine(state, lines[i]!, i + 1);
  }
  closeScenario(state);

  for (const heading of SECTION_HEADINGS) {
    if (state.sectionLines.has(heading) && state.result[heading]!.length === 0) {
      throw syntaxError(`${at(state.sectionLines.get(heading)!, name)}: The \`***${heading}***\` section has no scenarios. Leave out a section with none.`);
    }
  }
  if (state.result[SECTION_HEADINGS[0]]!.length === 0 && state.result[SECTION_HEADINGS[1]]!.length === 0) {
    throw syntaxError(`Test plain file '${name}' has no scenarios. A functional spec with none has no test plain file: delete it.`);
  }

  return state.result;
}

export function findScenarioLinkedResources(scenario: Scenario, templateDirs: string[], name: string): LinkedResource[] {
  const doc = parseMarkdown(scenario.text);
  return findLinkedResources(doc.children ?? [], templateDirs, ` in test plain file '${name}', scenario \`${scenario.id}\``);
}

export function parseTestPlainFileSource(
  plainSourceText: string,
  name: string,
  templateDirs: string[],
  codeVariables: Record<string, Record<string, string>>,
): TestPlainFile {
  const { metadata, content } = readMetadata(plainSourceText, name);
  const [, loadedTemplates] = getLoadedTemplates(templateDirs, plainSourceText, name);
  const lineRestored = restoreStrippedLines(plainSourceText, content);
  const rendered = renderPlainSource(lineRestored, loadedTemplates, codeVariables);
  const sections = readScenarios(rendered, name);

  const finalize = (scenario: Scenario): Scenario => {
    const holder: { text: string; code_variables?: CodeVariable[] } = { text: scenario.text };
    processSectionCodeVariables(holder, codeVariables, "text");
    scenario.text = holder.text;
    scenario.codeVariables = holder.code_variables ?? [];
    scenario.linkedResources = findScenarioLinkedResources(scenario, templateDirs, name);
    return scenario;
  };

  return {
    name,
    module: (metadata[MODULE_KEY] as string).trim(),
    funcId: (metadata[FUNC_ID_KEY] as string).trim(),
    conformanceTests: sections[SECTION_HEADINGS[0]]!.map(finalize),
    acceptanceTests: sections[SECTION_HEADINGS[1]]!.map(finalize),
  };
}

export function validateScenarioConcepts(file: TestPlainFile, concepts: Set<string>): string[] {
  const errors: string[] = [];
  for (const scenario of scenariosOf(file)) {
    for (const concept of extractConceptsFromText(scenario.text)) {
      if (!concepts.has(concept)) {
        errors.push(`${at(scenario.lineNumber, file.name)}: Concept ${concept} used in scenario \`${scenario.id}\` is not defined in module '${file.module}'.`);
      }
    }
  }
  return errors;
}
