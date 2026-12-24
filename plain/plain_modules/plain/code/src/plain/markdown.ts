import { fromMarkdown } from "mdast-util-from-markdown";
import { gfmTableFromMarkdown } from "mdast-util-gfm-table";
import { gfmTable } from "micromark-extension-gfm-table";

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

const MAX_MARKDOWN_CACHE = 1000;
const markdownCache = new Map<string, Root>();
const OPENING_FENCE = /^([ \t]*)(`{3,}|~{3,})([^\n]*)/;
const LIST_ITEM_PREFIX = /^([ \t]*)([-+*]|\d+[.)])([ \t]*)/;
const SETEXT_UNDERLINE = /^[ \t]*(=+|-+)[ \t]*$/;

function annotateInlineDelimiters(node: AnyNode, source: string): void {
  const start = node.position?.start.offset;
  const end = node.position?.end.offset;
  if (typeof start !== "number" || typeof end !== "number") return;
  if (node.type === "emphasis") {
    node.openDelimiter = source.slice(start, start + 1);
    node.closeDelimiter = source.slice(end - 1, end);
  } else if (node.type === "strong") {
    node.openDelimiter = source.slice(start, start + 2);
    node.closeDelimiter = source.slice(end - 2, end);
  }
}

function annotateBlockSource(node: AnyNode, lines: string[]): void {
  const startLine = node.position?.start.line;
  const endLine = node.position?.end.line;
  if (!startLine) return;
  const firstLine = lines[startLine - 1] ?? "";

  if (node.type === "thematicBreak") {
    node.sourceLine = firstLine.trim();
  } else if (node.type === "heading" && endLine && endLine > startLine) {
    const lastLine = lines[endLine - 1] ?? "";
    if (SETEXT_UNDERLINE.test(lastLine)) node.sourceLine = lastLine.trimEnd();
  } else if (node.type === "code") {
    const match = OPENING_FENCE.exec(firstLine);
    if (match) {
      node.fence = { indentation: match[1]!.length, delimiter: match[2]!, infoString: match[3]! };
    }
  } else if (node.type === "listItem") {
    const match = LIST_ITEM_PREFIX.exec(firstLine);
    if (match) {
      node.indentation = match[1]!.length;
      node.leader = match[2]!;
      node.prepend = match[1]!.length + match[2]!.length + Math.max(1, match[3]!.length);
    }
  }
}

function annotateTree(node: AnyNode, source: string, lines: string[]): void {
  annotateInlineDelimiters(node, source);
  annotateBlockSource(node, lines);
  if (!node.children) return;
  for (const child of node.children) annotateTree(child, source, lines);
}

// :Plain: func-id: render-markdown
export function parseMarkdown(text: string): Root {
  const cached = markdownCache.get(text);
  if (cached) return structuredClone(cached);

  const tree = fromMarkdown(text, {
    extensions: [gfmTable()],
    mdastExtensions: [gfmTableFromMarkdown()],
  }) as unknown as Root;

  const lines = text.split("\n");
  annotateTree(tree, text, lines);

  if (markdownCache.size >= MAX_MARKDOWN_CACHE) {
    const oldest = markdownCache.keys().next().value;
    if (oldest !== undefined) markdownCache.delete(oldest);
  }
  markdownCache.set(text, tree);
  return structuredClone(tree);
}

// :Plain: func-id: render-markdown
export function lineNumber(node: AnyNode): number {
  return node.position?.start.line ?? 0;
}

function removedLinesBetween(removed: Array<{ start: number; end: number }>, prevEnd: number, nextStart: number): number {
  let count = 0;
  for (const span of removed) {
    if (span.start > prevEnd && span.end < nextStart) count += span.end - span.start + 1;
  }
  return count;
}

function computeBlankRuns(kept: AnyNode[], removed: Array<{ start: number; end: number }>): number[] {
  const runs: number[] = [];
  for (let i = 0; i < kept.length - 1; i++) {
    const prevEnd = kept[i]!.position?.end.line;
    const nextStart = kept[i + 1]!.position?.start.line;
    if (!prevEnd || !nextStart) {
      runs.push(1);
      continue;
    }
    const gap = Math.max(0, nextStart - prevEnd - 1 - removedLinesBetween(removed, prevEnd, nextStart));
    runs.push(kept[i]!.type === "list" ? Math.min(gap, 1) : gap);
  }
  return runs;
}

// :Plain: func-id: render-markdown
export function removeQuotes(node: AnyNode): void {
  if (!node.children) return;
  const kept: AnyNode[] = [];
  const removedLines: Array<{ start: number; end: number }> = [];

  for (const child of node.children) {
    if (child.type === "blockquote") {
      const start = child.position?.start.line;
      const end = child.position?.end.line;
      if (start && end) removedLines.push({ start, end });
    } else {
      removeQuotes(child);
      kept.push(child);
    }
  }

  if (removedLines.length > 0 && kept.length > 1) {
    node.blankRuns = computeBlankRuns(kept, removedLines);
  }
  node.children = kept;
}

// :Plain: func-id: render-markdown
export function getRawText(node: AnyNode): string {
  if (typeof node.value === "string") return node.value;
  if (node.type === "break") return "\n";
  if (!node.children) return "";
  return node.children.map(getRawText).join("");
}

// :Plain: func-id: render-markdown
export function traverse(node: AnyNode, type: string): AnyNode[] {
  const found: AnyNode[] = [];
  function visit(current: AnyNode): void {
    if (current.type === type) found.push(current);
    if (current.children) {
      for (const child of current.children) visit(child);
    }
  }
  visit(node);
  return found;
}

function renderInlineNode(node: AnyNode): string {
  switch (node.type) {
    case "text":
    case "html":
      return (node.value as string) ?? "";
    case "inlineCode":
      return `\`${node.value as string}\``;
    case "emphasis":
      return `${node.openDelimiter ?? "*"}${renderInlineChildren(node)}${node.closeDelimiter ?? "*"}`;
    case "strong":
      return `${node.openDelimiter ?? "**"}${renderInlineChildren(node)}${node.closeDelimiter ?? "**"}`;
    case "link":
      return `\`${RESOURCE_MARKER}${renderInlineChildren(node)}\``;
    case "image":
      return `![${renderInlineChildren(node)}](${node.url as string})`;
    case "break":
      return "\n";
    case "delete":
      return `~~${renderInlineChildren(node)}~~`;
    default:
      if (node.children) return renderInlineChildren(node);
      if (typeof node.value === "string") return node.value;
      throw new Error(`Unknown token type: ${node.type}`);
  }
}

function renderInlineChildren(node: AnyNode): string {
  return (node.children ?? []).map(renderInlineNode).join("");
}

function padTableCell(value: string, width: number, align: string | null | undefined): string {
  if (align === "right") return value.padStart(width);
  if (align === "center") {
    const pad = Math.max(0, width - value.length);
    const left = Math.floor(pad / 2);
    const right = pad - left;
    return `${" ".repeat(left)}${value}${" ".repeat(right)}`;
  }
  return value.padEnd(width);
}

function tableSeparatorCell(width: number, align: string | null | undefined): string {
  if (align === "center") return `:${"-".repeat(width - 2)}:`;
  if (align === "right") return `${"-".repeat(width - 1)}:`;
  return "-".repeat(width);
}

function renderTable(node: AnyNode): string[] {
  const rows = (node.children ?? []).map((row) =>
    (row.children ?? []).map((cell) => {
      const firstLine = renderInlineChildren(cell).split("\n")[0] ?? "";
      return firstLine.replace(/\\\|/g, "|").replace(/\|/g, "\\|");
    }),
  );
  if (rows.length === 0) return [];
  const colCount = Math.max(...rows.map((r) => r.length));
  const aligns = (node.align as Array<string | null | undefined> | undefined) ?? [];
  const widths: number[] = [];
  for (let c = 0; c < colCount; c++) {
    widths.push(Math.max(3, ...rows.map((r) => (r[c] ?? "").length)));
  }

  const lines: string[] = [];
  for (let r = 0; r < rows.length; r++) {
    const cells = widths.map((w, c) => padTableCell(rows[r]![c] ?? "", w, aligns[c]));
    lines.push(`| ${cells.join(" | ")} |`);
    if (r === 0) {
      const separator = widths.map((w, c) => tableSeparatorCell(w, aligns[c]));
      lines.push(`| ${separator.join(" | ")} |`);
    }
  }
  return lines;
}

function renderCodeBlock(node: AnyNode): string[] {
  const raw = (node.value as string) ?? "";
  const contentLines = raw === "" ? [] : raw.split("\n");
  if (node.fence) {
    const indent = " ".repeat(node.fence.indentation);
    const open = `${indent}${node.fence.delimiter}${node.fence.infoString}`;
    const close = `${indent}${node.fence.delimiter}`;
    return [open, ...contentLines.map((line) => (line ? `${indent}${line}` : "")), close];
  }
  return contentLines.map((line) => `    ${line}`);
}

function renderListChild(child: AnyNode, isFirstParagraph: boolean, prefix: string, continuation: string): string[] {
  const childLines = renderBlockLines(child);
  if (isFirstParagraph) {
    return childLines.map((line, idx) => (idx === 0 ? `${prefix}${line}` : line ? `${continuation}${line}` : ""));
  }
  if (child.type === "list") return childLines;
  return childLines.map((line) => (line ? `${continuation}${line}` : ""));
}

function renderListItem(node: AnyNode): string[] {
  const indent = " ".repeat(node.indentation ?? 0);
  const leader = node.leader ?? "-";
  const prependWidth = node.prepend ?? (node.indentation ?? 0) + leader.length + 1;
  const continuation = " ".repeat(prependWidth);
  const children = node.children ?? [];
  if (children.length === 0) return [`${indent}${leader}`];

  const out: string[] = [];
  for (let i = 0; i < children.length; i++) {
    const child = children[i]!;
    if (i > 0) {
      const gap = gapBetween(children[i - 1]!, child, node.blankRuns?.[i - 1]);
      for (let g = 0; g < gap; g++) out.push("");
    }
    const isFirstPara = i === 0 && child.type === "paragraph";
    out.push(...renderListChild(child, isFirstPara, `${indent}${leader} `, continuation));
  }
  return out;
}

function gapBetween(prev: AnyNode, next: AnyNode, explicit?: number): number {
  if (explicit !== undefined) return explicit;
  const prevEnd = prev.position?.end.line;
  const nextStart = next.position?.start.line;
  if (prevEnd && nextStart) {
    const raw = Math.max(0, nextStart - prevEnd - 1);
    return prev.type === "list" ? Math.min(raw, 1) : raw;
  }
  if (prev.type === "listItem" && next.type === "listItem") return 0;
  return 1;
}

function blocksToLinesWithRuns(nodes: AnyNode[], blankRuns?: number[]): string[] {
  const lines: string[] = [];
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i]!;
    if (i > 0) {
      const gap = gapBetween(nodes[i - 1]!, node, blankRuns?.[i - 1]);
      for (let g = 0; g < gap; g++) lines.push("");
    }
    lines.push(...renderBlockLines(node));
  }
  return lines;
}

function renderBlockLines(node: AnyNode): string[] {
  switch (node.type) {
    case "root":
      return blocksToLinesWithRuns(node.children ?? [], node.blankRuns);
    case "paragraph":
      return renderInlineChildren(node).split("\n");
    case "heading": {
      const text = renderInlineChildren(node);
      if (node.sourceLine) return [text, node.sourceLine];
      return [`${"#".repeat(node.depth as number)}${text ? ` ${text}` : ""}`];
    }
    case "list":
      return blocksToLinesWithRuns(node.children ?? [], node.blankRuns);
    case "listItem":
      return renderListItem(node);
    case "code":
      return renderCodeBlock(node);
    case "blockquote":
      return blocksToLinesWithRuns(node.children ?? [], node.blankRuns).map((line) => `> ${line}`);
    case "thematicBreak":
      return [node.sourceLine ?? "---"];
    case "table":
      return renderTable(node);
    case "html":
      return ((node.value as string) ?? "").split("\n");
    case "definition":
      return [`[${node.label as string}]: ${node.url as string}${node.title ? ` "${node.title as string}"` : ""}`];
    default:
      throw new Error(`Unknown token type: ${node.type}`);
  }
}

// :Plain: func-id: render-markdown
export function blocksToLines(nodes: AnyNode[]): string[] {
  return blocksToLinesWithRuns(nodes);
}

// :Plain: func-id: render-markdown
export function renderToMarkdown(node: AnyNode): string {
  return renderBlockLines(node)
    .join("\n")
    .replace(/^\n+|\n+$/g, "");
}

// :Plain: func-id: render-markdown
export function renderTokens(nodes: AnyNode[]): string {
  return blocksToLines(nodes)
    .join("\n")
    .replace(/^\n+|\n+$/g, "");
}
