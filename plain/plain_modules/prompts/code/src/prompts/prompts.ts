// :Prompts:
// func-id: [inspect-prompts, format-prompts]
import { readFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";

const DEFAULT_PROMPTS_URL = new URL("../../genome/prompts/", import.meta.url);
const PROMPT_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*(?:\/[a-z0-9]+(?:-[a-z0-9]+)*)*$/;
const VALUE_NAME = /^[A-Za-z][A-Za-z0-9_]*$/;
const ESCAPED_OR_TAG = /\\\{\{|\{\{(!--[\s\S]*?--|[^{}]*)\}\}/g;
const UNESCAPED_TRIPLE_OPENING = /(?<!\\)\{\{\{/;
const HORIZONTAL_SPACE = /^[ \t]*$/;

export const PROMPTS_DIR: string = fileURLToPath(DEFAULT_PROMPTS_URL);

/** What a prompt needs from the code, by name: a text to put in, or a flag that keeps a passage. */
export type PromptValueKind = "text" | "flag";

/** The values a prompt is rendered with. */
export type PromptValues = Readonly<Record<string, string | boolean>>;

/** The prompts of one folder. */
export interface PromptLibrary {
  /** The prompt `name`, rendered with `values`: every value it uses, and none it does not. */
  render(name: string, values?: PromptValues): string;
  /** The values the prompt `name` needs, its partials' with them, by name. */
  values(name: string): ReadonlyMap<string, PromptValueKind>;
  /** The prompts the prompt `name` includes, by name. */
  partials(name: string): string[];
}

type Node =
  | { kind: "text"; text: string }
  | { kind: "value"; name: string; line: number }
  | { kind: "if"; flag: string; line: number; then: Node[]; else?: Node[] }
  | { kind: "partial"; name: string; line: number; indent?: string; eol?: string };

interface IfFrame {
  flag: string;
  line: number;
  then: Node[];
  else?: Node[];
  inElse: boolean;
}

interface ParsedPrompt {
  nodes: Node[];
  partials: string[];
}

interface StandaloneLine {
  lineStart: number;
  indent: string;
  eol: string;
  nextCursor: number;
}

function asDirectoryUrl(dir: string | URL): URL {
  if (typeof dir !== "string") return dir;
  const withSeparator = dir.endsWith("/") || dir.endsWith("\\") ? dir : `${dir}/`;
  return pathToFileURL(withSeparator);
}

function assertPromptName(name: string): void {
  if (!PROMPT_NAME.test(name)) {
    throw new Error(`prompt ${name}: a prompt is named by its path in its folder, lowercase, without .md`);
  }
}

function assertValueName(promptName: string, line: number, valueName: string): void {
  if (!VALUE_NAME.test(valueName)) {
    throw new Error(`prompt ${promptName}, line ${line}: ${valueName} is not a value's name`);
  }
}

function lineAt(source: string, index: number): number {
  let line = 1;
  for (let i = 0; i < index; i += 1) {
    if (source[i] === "\n") line += 1;
  }
  return line;
}

function checkStrayOpening(promptName: string, source: string, start: number, end: number): void {
  const stray = source.slice(start, end).indexOf("{{");
  if (stray !== -1) {
    const line = lineAt(source, start + stray);
    throw new Error(`prompt ${promptName}, line ${line}: two braces that open no tag - write \\{{ for them as they are`);
  }
}

function standaloneBounds(source: string, tagStart: number, tagEnd: number): StandaloneLine | undefined {
  const lineStart = tagStart === 0 ? 0 : source.lastIndexOf("\n", tagStart - 1) + 1;
  const indent = source.slice(lineStart, tagStart);
  if (!HORIZONTAL_SPACE.test(indent)) return undefined;
  const nlIndex = source.indexOf("\n", tagEnd);
  const after = nlIndex === -1 ? source.slice(tagEnd) : source.slice(tagEnd, nlIndex);
  if (!HORIZONTAL_SPACE.test(after)) return undefined;
  return {
    lineStart,
    indent,
    eol: nlIndex === -1 ? "" : "\n",
    nextCursor: nlIndex === -1 ? source.length : nlIndex + 1,
  };
}

function isStandaloneKind(trimmed: string): boolean {
  return trimmed.startsWith("!--") || trimmed.startsWith("#") || trimmed === "else" || trimmed.startsWith("/") || trimmed.startsWith(">");
}

function pushText(target: Node[], text: string): void {
  if (text.length > 0) target.push({ kind: "text", text });
}

function activeList(root: Node[], stack: IfFrame[]): Node[] {
  const top = stack[stack.length - 1];
  if (!top) return root;
  return top.inElse ? top.else! : top.then;
}

function handleBlockOpen(promptName: string, trimmed: string, line: number, stack: IfFrame[]): void {
  const parts = trimmed.slice(1).trim().split(/\s+/);
  if (parts[0] !== "if" || parts.length !== 2) {
    throw new Error(`prompt ${promptName}, line ${line}: {{${trimmed}}} - the only block is {{#if name}}`);
  }
  const flag = parts[1]!;
  assertValueName(promptName, line, flag);
  stack.push({ flag, line, then: [], inElse: false });
}

function handleElse(promptName: string, line: number, stack: IfFrame[]): void {
  const top = stack[stack.length - 1];
  if (!top || top.inElse) {
    throw new Error(`prompt ${promptName}, line ${line}: {{else}} outside an {{#if}}`);
  }
  top.inElse = true;
  top.else = [];
}

function handleBlockClose(promptName: string, trimmed: string, line: number, root: Node[], stack: IfFrame[]): void {
  const top = stack.pop();
  if (trimmed !== "/if" || !top) {
    throw new Error(`prompt ${promptName}, line ${line}: {{${trimmed}}} closes no {{#if}}`);
  }
  const node: Node = top.else
    ? { kind: "if", flag: top.flag, line: top.line, then: top.then, else: top.else }
    : { kind: "if", flag: top.flag, line: top.line, then: top.then };
  activeList(root, stack).push(node);
}

interface ParseState {
  promptName: string;
  root: Node[];
  stack: IfFrame[];
  partials: string[];
}

function handleTag(state: ParseState, trimmed: string, line: number, standalone: StandaloneLine | undefined): void {
  if (trimmed.startsWith("!--")) return;
  if (trimmed.startsWith("#")) {
    handleBlockOpen(state.promptName, trimmed, line, state.stack);
    return;
  }
  if (trimmed === "else") {
    handleElse(state.promptName, line, state.stack);
    return;
  }
  if (trimmed.startsWith("/")) {
    handleBlockClose(state.promptName, trimmed, line, state.root, state.stack);
    return;
  }
  if (trimmed.startsWith(">")) {
    const target = trimmed.slice(1).trim();
    assertPromptName(target);
    state.partials.push(target);
    const node: Node = standalone
      ? { kind: "partial", name: target, line, indent: standalone.indent, eol: standalone.eol }
      : { kind: "partial", name: target, line };
    activeList(state.root, state.stack).push(node);
    return;
  }
  assertValueName(state.promptName, line, trimmed);
  activeList(state.root, state.stack).push({ kind: "value", name: trimmed, line });
}

function parsePrompt(promptName: string, source: string): ParsedPrompt {
  const triple = UNESCAPED_TRIPLE_OPENING.exec(source);
  if (triple) {
    throw new Error(`prompt ${promptName}, line ${lineAt(source, triple.index)}: three braces - every value goes in as it is, with two`);
  }

  const state: ParseState = { promptName, root: [], stack: [], partials: [] };
  const pattern = new RegExp(ESCAPED_OR_TAG.source, ESCAPED_OR_TAG.flags);
  let cursor = 0;

  for (let match = pattern.exec(source); match !== null; match = pattern.exec(source)) {
    const tagStart = match.index;
    const tagEnd = tagStart + match[0].length;
    checkStrayOpening(promptName, source, cursor, tagStart);

    if (match[0] === "\\{{") {
      pushText(activeList(state.root, state.stack), source.slice(cursor, tagStart));
      pushText(activeList(state.root, state.stack), "{{");
      cursor = tagEnd;
      continue;
    }

    const trimmed = match[1]!.trim();
    const standalone = isStandaloneKind(trimmed) ? standaloneBounds(source, tagStart, tagEnd) : undefined;
    pushText(activeList(state.root, state.stack), source.slice(cursor, standalone ? standalone.lineStart : tagStart));
    handleTag(state, trimmed, lineAt(source, tagStart), standalone);
    cursor = standalone ? standalone.nextCursor : tagEnd;
  }

  checkStrayOpening(promptName, source, cursor, source.length);
  pushText(activeList(state.root, state.stack), source.slice(cursor));

  const unclosed = state.stack[state.stack.length - 1];
  if (unclosed) {
    throw new Error(`prompt ${promptName}: {{#if ${unclosed.flag}}} is never closed`);
  }
  return { nodes: state.root, partials: state.partials };
}

function recordKind(rootName: string, found: Map<string, PromptValueKind>, name: string, kind: PromptValueKind, location: string): void {
  const existing = found.get(name);
  if (existing && existing !== kind) {
    throw new Error(`prompt ${rootName}, ${location}: ${name} is used both as a text and as a flag`);
  }
  if (!existing) found.set(name, kind);
}

function stripTrailingNewline(text: string): string {
  return text.endsWith("\n") ? text.slice(0, -1) : text;
}

function validateValues(promptName: string, needed: ReadonlyMap<string, PromptValueKind>, supplied: PromptValues): void {
  for (const [key, kind] of needed) {
    if (!Object.hasOwn(supplied, key) || supplied[key] === undefined) {
      const prefix = kind === "flag" ? "#if " : "";
      throw new Error(`prompt ${promptName}: no value for {{${prefix}${key}}}`);
    }
    const val = supplied[key];
    if (kind === "flag" && typeof val !== "boolean") {
      throw new Error(`prompt ${promptName}: ${key} is a flag, a boolean - given a ${typeof val}`);
    }
    if (kind === "text" && typeof val !== "string") {
      throw new Error(`prompt ${promptName}: ${key} is a text, a string - given a ${typeof val}`);
    }
  }
  for (const key of Object.keys(supplied)) {
    if (!needed.has(key)) {
      throw new Error(`prompt ${promptName}: given ${key}, which it does not use`);
    }
  }
}

/** The prompts in the folder `dir` - a path, or a `file:` URL - each read and parsed once. */
export function promptLibrary(dir: string | URL): PromptLibrary {
  const base = asDirectoryUrl(dir);
  const cache = new Map<string, ParsedPrompt>();

  function load(name: string): ParsedPrompt {
    assertPromptName(name);
    const cached = cache.get(name);
    if (cached) return cached;
    const raw = readFileSync(new URL(`${name}.md`, base), "utf8").replace(/\r\n/g, "\n");
    const parsed = parsePrompt(name, raw);
    cache.set(name, parsed);
    return parsed;
  }

  function collectFromNodes(rootName: string, nodes: Node[], found: Map<string, PromptValueKind>, chain: string[], through: string | undefined): void {
    for (const node of nodes) {
      if (node.kind === "text") continue;
      const loc = through ?? `line ${node.line}`;
      if (node.kind === "value") {
        recordKind(rootName, found, node.name, "text", loc);
      } else if (node.kind === "if") {
        recordKind(rootName, found, node.flag, "flag", loc);
        collectFromNodes(rootName, node.then, found, chain, through);
        if (node.else) collectFromNodes(rootName, node.else, found, chain, through);
      } else {
        if (chain.includes(node.name)) {
          throw new Error(`prompt ${node.name} includes itself: ${[...chain, node.name].join(" > ")}`);
        }
        const partial = load(node.name);
        collectFromNodes(rootName, partial.nodes, found, [...chain, node.name], `${loc}, through ${node.name}`);
      }
    }
  }

  function renderPartial(node: Extract<Node, { kind: "partial" }>, values: PromptValues): string {
    const expanded = stripTrailingNewline(renderNodes(load(node.name).nodes, values));
    if (node.indent === undefined) return expanded;
    if (expanded.length === 0) return "";
    return `${expanded.replace(/^/gm, node.indent)}${node.eol ?? ""}`;
  }

  function renderNode(node: Node, values: PromptValues): string {
    switch (node.kind) {
      case "text":
        return node.text;
      case "value":
        return values[node.name] as string;
      case "if": {
        const branch = values[node.flag] ? node.then : node.else;
        return branch ? renderNodes(branch, values) : "";
      }
      case "partial":
        return renderPartial(node, values);
    }
  }

  function renderNodes(nodes: Node[], values: PromptValues): string {
    let out = "";
    for (const node of nodes) {
      out += renderNode(node, values);
    }
    return out;
  }

  function values(name: string): ReadonlyMap<string, PromptValueKind> {
    const parsed = load(name);
    const found = new Map<string, PromptValueKind>();
    collectFromNodes(name, parsed.nodes, found, [name], undefined);
    return found;
  }

  function partials(name: string): string[] {
    return [...load(name).partials];
  }

  function render(name: string, supplied: PromptValues = {}): string {
    const needed = values(name);
    validateValues(name, needed, supplied);
    return stripTrailingNewline(renderNodes(load(name).nodes, supplied));
  }

  return { render, values, partials };
}

const bundled = promptLibrary(DEFAULT_PROMPTS_URL);

/** The prompt `name` in `genome/prompts`, rendered with `values`: every value it uses, and none it does not. */
export function formatPrompt(name: string, values?: PromptValues): string {
  return bundled.render(name, values);
}

/** The values the prompt `name` in `genome/prompts` needs, by name. */
export function promptValues(name: string): ReadonlyMap<string, PromptValueKind> {
  return bundled.values(name);
}

/** The prompts the prompt `name` in `genome/prompts` includes. */
export function promptPartials(name: string): string[] {
  return bundled.partials(name);
}
