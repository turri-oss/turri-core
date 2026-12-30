// Prompt template library, parsing, inspection and rendering.
// func-id: [inspect-prompts, format-prompts]
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const BUNDLED_DIR_URL = new URL(new URL(import.meta.url).pathname.endsWith(".js") ? "../genome/prompts/" : "../../genome/prompts/", import.meta.url);

export const PROMPTS_DIR: string = fileURLToPath(BUNDLED_DIR_URL);

const PROMPT_NAME_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*(?:\/[a-z0-9]+(?:-[a-z0-9]+)*)*$/;
const VALUE_NAME_PATTERN = /^[A-Za-z][A-Za-z0-9_]*$/;
const ESCAPED_OPENING_OR_TAG_PATTERN = /\\\{\{|\{\{(!--[\s\S]*?--|[^{}]*)\}\}/g;
const UNESCAPED_TRIPLE_OPENING_PATTERN = /(?<!\\)\{\{\{/;
const HORIZONTAL_SPACE = /^[ \t]*$/;

/** A broken core installation or prompt contract cannot be fixed by retrying the agent's work. */
export class PromptError extends Error {
  constructor(cause: unknown) {
    const detail = cause instanceof Error ? cause.message : String(cause);
    super(
      `turri could not use its prompts in ${PROMPTS_DIR}: ${detail}. Check that the core and its prompts match. Rebuild the core (npm run build) or reinstall the package, then restart turri.`,
      { cause },
    );
    this.name = "PromptError";
  }
}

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

type AstNode =
  | { kind: "text"; value: string }
  | { kind: "value"; name: string; line: number }
  | { kind: "if"; name: string; line: number; thenBranch: AstNode[]; elseBranch: AstNode[] }
  | { kind: "partial"; name: string; standalone: boolean; indent: string; newline: string };

type Token =
  | { kind: "text"; value: string }
  | { kind: "comment"; start: number; end: number }
  | { kind: "value"; name: string; line: number }
  | { kind: "ifOpen"; name: string; line: number; start: number; end: number }
  | { kind: "else"; line: number; start: number; end: number }
  | { kind: "ifClose"; line: number; start: number; end: number }
  | { kind: "partial"; name: string; start: number; end: number; standalone: boolean; indent: string; newline: string };

interface ParsedPrompt {
  nodes: AstNode[];
  partials: string[];
}

function lineAt(source: string, offset: number): number {
  let line = 1;
  for (let i = 0; i < offset; i++) {
    if (source[i] === "\n") line++;
  }
  return line;
}

function assertValidPromptName(name: string): void {
  if (!PROMPT_NAME_PATTERN.test(name)) {
    throw new Error(`prompt ${JSON.stringify(name)}: a prompt is named by its path in its folder, lowercase, without .md`);
  }
}

function checkGapForUnmatchedOpening(promptName: string, source: string, gap: string, gapStart: number): void {
  const bad = gap.indexOf("{{");
  if (bad !== -1) {
    const loc = `line ${lineAt(source, gapStart + bad)}`;
    throw new Error(`prompt ${promptName}, ${loc}: two braces that open no tag - write \\{{ for them as they are`);
  }
}

function classifyTag(promptName: string, body: string, line: number, start: number, end: number): Token {
  const loc = `line ${line}`;
  if (body.startsWith("!--")) {
    return { kind: "comment", start, end };
  }
  if (body.startsWith("#")) {
    const parts = body.slice(1).trim().split(/\s+/);
    if (parts[0] !== "if" || parts.length !== 2) {
      throw new Error(`prompt ${promptName}, ${loc}: {{${body}}} - the only block is {{#if name}}`);
    }
    const varName = parts[1]!;
    if (!VALUE_NAME_PATTERN.test(varName)) {
      throw new Error(`prompt ${promptName}, ${loc}: ${varName} is not a value's name`);
    }
    return { kind: "ifOpen", name: varName, line, start, end };
  }
  if (body === "else") {
    return { kind: "else", line, start, end };
  }
  if (body.startsWith("/")) {
    if (body !== "/if") {
      throw new Error(`prompt ${promptName}, ${loc}: {{${body}}} closes no {{#if}}`);
    }
    return { kind: "ifClose", line, start, end };
  }
  if (body.startsWith(">")) {
    const partialName = body.slice(1).trim();
    assertValidPromptName(partialName);
    return { kind: "partial", name: partialName, start, end, standalone: false, indent: "", newline: "" };
  }
  if (!VALUE_NAME_PATTERN.test(body)) {
    throw new Error(`prompt ${promptName}, ${loc}: ${body} is not a value's name`);
  }
  return { kind: "value", name: body, line };
}

function tokenize(promptName: string, source: string): Token[] {
  const triple = UNESCAPED_TRIPLE_OPENING_PATTERN.exec(source);
  if (triple) {
    const loc = `line ${lineAt(source, triple.index)}`;
    throw new Error(`prompt ${promptName}, ${loc}: three braces - every value goes in as it is, with two`);
  }

  const tokens: Token[] = [];
  const regex = new RegExp(ESCAPED_OPENING_OR_TAG_PATTERN.source, ESCAPED_OPENING_OR_TAG_PATTERN.flags);
  let lastIndex = 0;

  for (const match of source.matchAll(regex)) {
    const index = match.index;
    if (index > lastIndex) {
      const gap = source.slice(lastIndex, index);
      checkGapForUnmatchedOpening(promptName, source, gap, lastIndex);
      tokens.push({ kind: "text", value: gap });
    }
    const raw = match[0];
    if (raw === "\\{{") {
      tokens.push({ kind: "text", value: "{{" });
    } else {
      const body = (match[1] ?? "").trim();
      tokens.push(classifyTag(promptName, body, lineAt(source, index), index, index + raw.length));
    }
    lastIndex = index + raw.length;
  }

  if (lastIndex < source.length) {
    const tail = source.slice(lastIndex);
    checkGapForUnmatchedOpening(promptName, source, tail, lastIndex);
    tokens.push({ kind: "text", value: tail });
  }

  return tokens;
}

function isStandaloneCandidate(token: Token): token is Extract<Token, { kind: "comment" | "ifOpen" | "else" | "ifClose" | "partial" }> {
  return token.kind === "comment" || token.kind === "ifOpen" || token.kind === "else" || token.kind === "ifClose" || token.kind === "partial";
}

function standaloneBounds(token: { start: number; end: number }, source: string): { before: string; after: string; hasNewline: boolean } | undefined {
  const lineStart = token.start === 0 ? 0 : source.lastIndexOf("\n", token.start - 1) + 1;
  const before = source.slice(lineStart, token.start);
  if (!HORIZONTAL_SPACE.test(before)) return undefined;

  const nlIndex = source.indexOf("\n", token.end);
  const after = source.slice(token.end, nlIndex === -1 ? source.length : nlIndex);
  if (!HORIZONTAL_SPACE.test(after)) return undefined;

  return { before, after, hasNewline: nlIndex !== -1 };
}

function applyStandalone(tokens: Token[], index: number, bounds: { before: string; after: string; hasNewline: boolean }): void {
  const prev = tokens[index - 1];
  if (prev?.kind === "text" && bounds.before.length > 0) {
    prev.value = prev.value.slice(0, prev.value.length - bounds.before.length);
  }
  const next = tokens[index + 1];
  const consumeAfter = bounds.after.length + (bounds.hasNewline ? 1 : 0);
  if (next?.kind === "text" && consumeAfter > 0) {
    next.value = next.value.slice(consumeAfter);
  }
  const token = tokens[index]!;
  if (token.kind === "partial") {
    token.standalone = true;
    token.indent = bounds.before;
    token.newline = bounds.hasNewline ? "\n" : "";
  }
}

function stripStandaloneLines(tokens: Token[], source: string): void {
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]!;
    if (!isStandaloneCandidate(token)) continue;
    const bounds = standaloneBounds(token, source);
    if (bounds) applyStandalone(tokens, i, bounds);
  }
}

interface IfFrame {
  name: string;
  line: number;
  thenNodes: AstNode[];
  elseNodes: AstNode[] | null;
}

function buildAst(promptName: string, tokens: Token[]): ParsedPrompt {
  const root: AstNode[] = [];
  const partials: string[] = [];
  const stack: IfFrame[] = [];

  const target = (): AstNode[] => {
    const frame = stack[stack.length - 1];
    if (!frame) return root;
    return frame.elseNodes ?? frame.thenNodes;
  };

  for (const token of tokens) {
    switch (token.kind) {
      case "comment":
        break;
      case "text":
        if (token.value.length > 0) target().push({ kind: "text", value: token.value });
        break;
      case "value":
        target().push({ kind: "value", name: token.name, line: token.line });
        break;
      case "partial":
        partials.push(token.name);
        target().push({
          kind: "partial",
          name: token.name,
          standalone: token.standalone,
          indent: token.indent,
          newline: token.newline,
        });
        break;
      case "ifOpen":
        stack.push({ name: token.name, line: token.line, thenNodes: [], elseNodes: null });
        break;
      case "else": {
        const frame = stack[stack.length - 1];
        if (!frame || frame.elseNodes !== null) {
          throw new Error(`prompt ${promptName}, line ${token.line}: {{else}} outside an {{#if}}`);
        }
        frame.elseNodes = [];
        break;
      }
      case "ifClose": {
        const frame = stack.pop();
        if (!frame) {
          throw new Error(`prompt ${promptName}, line ${token.line}: {{/if}} closes no {{#if}}`);
        }
        target().push({
          kind: "if",
          name: frame.name,
          line: frame.line,
          thenBranch: frame.thenNodes,
          elseBranch: frame.elseNodes ?? [],
        });
        break;
      }
    }
  }

  const unclosed = stack[stack.length - 1];
  if (unclosed) {
    throw new Error(`prompt ${promptName}: {{#if ${unclosed.name}}} is never closed`);
  }

  return { nodes: root, partials };
}

function parseTemplate(promptName: string, source: string): ParsedPrompt {
  const tokens = tokenize(promptName, source);
  stripStandaloneLines(tokens, source);
  return buildAst(promptName, tokens);
}

function snapshotDirectory(dir: string, prefix: string, out: Map<string, string>): void {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const fullPath = join(dir, entry.name);
    if (entry.isDirectory()) {
      const nextPrefix = prefix ? `${prefix}/${entry.name}` : entry.name;
      snapshotDirectory(fullPath, nextPrefix, out);
    } else if (entry.isFile() && entry.name.endsWith(".md")) {
      const stem = entry.name.slice(0, -3);
      const name = prefix ? `${prefix}/${stem}` : stem;
      if (PROMPT_NAME_PATTERN.test(name)) {
        const text = readFileSync(fullPath, "utf8").replace(/\r\n/g, "\n");
        out.set(name, text);
      }
    }
  }
}

function stripTrailingNewline(text: string): string {
  return text.endsWith("\n") ? text.slice(0, -1) : text;
}

function recordValue(
  rootName: string,
  chain: readonly string[],
  seen: Map<string, PromptValueKind>,
  ref: { name: string; kind: PromptValueKind; line: number },
): void {
  const existing = seen.get(ref.name);
  if (existing === undefined) {
    seen.set(ref.name, ref.kind);
    return;
  }
  if (existing !== ref.kind) {
    const lineLoc = `line ${ref.line}`;
    const loc = chain.length > 1 ? `${lineLoc}, through ${chain.slice(1).join(" > ")}` : lineLoc;
    throw new Error(`prompt ${rootName}, ${loc}: ${ref.name} is used both as a text and as a flag`);
  }
}

function validateRequiredValue(promptName: string, key: string, kind: PromptValueKind, values: PromptValues): void {
  if (!Object.hasOwn(values, key) || values[key] === undefined) {
    const prefix = kind === "flag" ? "#if " : "";
    throw new Error(`prompt ${promptName}: no value for {{${prefix}${key}}}`);
  }
  const actual = values[key];
  const expectedType = kind === "flag" ? "boolean" : "string";
  if (typeof actual !== expectedType) {
    const expectedLabel = kind === "flag" ? "flag, a boolean" : "text, a string";
    throw new Error(`prompt ${promptName}: ${key} is a ${expectedLabel} - given a ${typeof actual}`);
  }
}

function validateRenderValues(promptName: string, required: ReadonlyMap<string, PromptValueKind>, values: PromptValues): void {
  for (const [key, kind] of required) {
    validateRequiredValue(promptName, key, kind, values);
  }
  for (const key of Object.keys(values)) {
    if (!required.has(key)) {
      throw new Error(`prompt ${promptName}: given ${key}, which it does not use`);
    }
  }
}

/** Read the entire folder once, including partials a rare failure might first use hours later. */
export function promptLibrary(dir: string | URL): PromptLibrary {
  const rootDir = typeof dir === "string" ? dir : fileURLToPath(dir);
  const sources = new Map<string, string>();
  snapshotDirectory(rootDir, "", sources);
  const parsedCache = new Map<string, ParsedPrompt>();

  const getParsed = (name: string): ParsedPrompt => {
    assertValidPromptName(name);
    const cached = parsedCache.get(name);
    if (cached) return cached;
    const source = sources.get(name);
    if (source === undefined) {
      throw new Error(`prompt ${name}: missing from the prompt snapshot`);
    }
    const parsed = parseTemplate(name, source);
    parsedCache.set(name, parsed);
    return parsed;
  };

  const collectFromNodes = (rootName: string, nodes: readonly AstNode[], chain: readonly string[], seen: Map<string, PromptValueKind>): void => {
    for (const node of nodes) {
      if (node.kind === "value") {
        recordValue(rootName, chain, seen, { name: node.name, kind: "text", line: node.line });
      } else if (node.kind === "if") {
        recordValue(rootName, chain, seen, { name: node.name, kind: "flag", line: node.line });
        collectFromNodes(rootName, node.thenBranch, chain, seen);
        collectFromNodes(rootName, node.elseBranch, chain, seen);
      } else if (node.kind === "partial") {
        if (chain.includes(node.name)) {
          const fullChain = [...chain, node.name].join(" > ");
          throw new Error(`prompt ${node.name} includes itself: ${fullChain}`);
        }
        const child = getParsed(node.name);
        collectFromNodes(rootName, child.nodes, [...chain, node.name], seen);
      }
    }
  };

  const collectValues = (name: string): Map<string, PromptValueKind> => {
    const parsed = getParsed(name);
    const seen = new Map<string, PromptValueKind>();
    collectFromNodes(name, parsed.nodes, [name], seen);
    return seen;
  };

  const renderPartial = (node: Extract<AstNode, { kind: "partial" }>, values: PromptValues): string => {
    const child = getParsed(node.name);
    const expanded = stripTrailingNewline(renderNodes(child.nodes, values));
    if (!node.standalone) return expanded;
    return expanded.length > 0 ? `${expanded.replace(/^/gm, node.indent)}${node.newline}` : "";
  };

  const renderNodes = (nodes: readonly AstNode[], values: PromptValues): string => {
    let out = "";
    for (const node of nodes) {
      if (node.kind === "text") out += node.value;
      else if (node.kind === "value") out += values[node.name] as string;
      else if (node.kind === "if") out += renderNodes(values[node.name] === true ? node.thenBranch : node.elseBranch, values);
      else out += renderPartial(node, values);
    }
    return out;
  };

  return {
    render(name: string, values: PromptValues = {}): string {
      const required = collectValues(name);
      validateRenderValues(name, required, values);
      const parsed = getParsed(name);
      return stripTrailingNewline(renderNodes(parsed.nodes, values));
    },
    values(name: string): ReadonlyMap<string, PromptValueKind> {
      return collectValues(name);
    },
    partials(name: string): string[] {
      return [...getParsed(name).partials];
    },
  };
}

function openBundled(): PromptLibrary {
  try {
    return promptLibrary(BUNDLED_DIR_URL);
  } catch (error) {
    throw new PromptError(error);
  }
}

const bundled = openBundled();

/** The prompt `name` in `genome/prompts`, rendered with `values`: every value it uses, and none it does not. */
export function formatPrompt(name: string, values?: PromptValues): string {
  try {
    return bundled.render(name, values);
  } catch (error) {
    throw new PromptError(error);
  }
}

/** The values the prompt `name` in `genome/prompts` needs, by name. */
export function promptValues(name: string): ReadonlyMap<string, PromptValueKind> {
  return bundled.values(name);
}

/** The prompts the prompt `name` includes. */
export function promptPartials(name: string): string[] {
  return bundled.partials(name);
}
