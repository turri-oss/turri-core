// Markdown AST parsing with source annotations and round-trip rendering.
import { fromMarkdown } from "mdast-util-from-markdown";
import { gfmTableFromMarkdown } from "mdast-util-gfm-table";
import { gfmTable } from "micromark-extension-gfm-table";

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
const OPENING_FENCE = /^(`{3,}|~{3,})([^\n]*)/;
const LIST_ITEM_PREFIX = /^([ \t]*)([-*+]|\d+[.)])([ \t]*)/;

function rawSlice(text: string, node: AnyNode): string | undefined {
  const start = node.position?.start.offset;
  const end = node.position?.end.offset;
  if (start === undefined || end === undefined || end < start) return undefined;
  return text.slice(start, end);
}

function annotateCodeNode(node: AnyNode, lines: string[]): void {
  const line = node.position ? (lines[node.position.start.line - 1] ?? "") : "";
  const trimmedStart = line.replace(/^[ \t]*/, "");
  const indentation = line.length - trimmedStart.length;
  const fenceMatch = OPENING_FENCE.exec(trimmedStart);
  if (fenceMatch) {
    node.fence = {
      indentation,
      delimiter: fenceMatch[1]!,
      infoString: fenceMatch[2]!,
    };
  }
}

function annotateListItemNode(node: AnyNode, lines: string[]): void {
  const line = node.position ? (lines[node.position.start.line - 1] ?? "") : "";
  const match = LIST_ITEM_PREFIX.exec(line);
  if (!match) return;
  const indent = match[1]!.length;
  const leader = match[2]!;
  const spaceAfter = match[3]!.length;
  node.indentation = indent;
  node.leader = leader;
  node.prepend = indent + leader.length + Math.max(1, spaceAfter);
}

function annotateSingleNode(node: AnyNode, text: string, lines: string[]): void {
  switch (node.type) {
    case "text": {
      const slice = rawSlice(text, node);
      if (slice !== undefined) {
        node.value = slice.replace(/\n[ \t]*/g, "\n");
        node.raw = true;
      }
      return;
    }
    case "emphasis":
    case "strong": {
      const slice = rawSlice(text, node);
      const len = node.type === "strong" ? 2 : 1;
      if (slice && slice.length >= len * 2) {
        node.openDelimiter = slice.slice(0, len);
        node.closeDelimiter = slice.slice(slice.length - len);
      }
      return;
    }
    case "heading":
      if (node.position && node.position.end.line > node.position.start.line) {
        node.sourceLine = lines[node.position.end.line - 1] ?? "";
      }
      return;
    case "thematicBreak":
      if (node.position) node.sourceLine = (lines[node.position.start.line - 1] ?? "").trim();
      return;
    case "code":
      annotateCodeNode(node, lines);
      return;
    case "listItem":
      annotateListItemNode(node, lines);
      return;
  }
}

function annotateNode(node: AnyNode, text: string, lines: string[]): void {
  annotateSingleNode(node, text, lines);
  for (const child of node.children ?? []) annotateNode(child, text, lines);
}

export function parseMarkdown(text: string): Root {
  const cached = markdownCache.get(text);
  if (cached) {
    return structuredClone(cached);
  }

  const normalized = text.replace(/\r\n?/g, "\n");
  const root = fromMarkdown(normalized, {
    extensions: [gfmTable()],
    mdastExtensions: [gfmTableFromMarkdown()],
  }) as unknown as Root;

  const lines = normalized.split("\n");
  annotateNode(root, normalized, lines);

  if (markdownCache.size >= MAX_MARKDOWN_CACHE) {
    const oldest = markdownCache.keys().next().value;
    if (oldest !== undefined) markdownCache.delete(oldest);
  }
  markdownCache.set(text, structuredClone(root));
  return root;
}

export function lineNumber(node: AnyNode): number {
  return node.position?.start.line ?? 0;
}

function removedSpanLines(node: AnyNode): number {
  if (!node.position) return 0;
  return node.position.end.line - node.position.start.line + 1;
}

export function removeQuotes(node: AnyNode): void {
  if (!node.children) return;
  const kept: AnyNode[] = [];
  let pendingRemoved = 0;

  for (const child of node.children) {
    if (child.type === "blockquote") {
      pendingRemoved += removedSpanLines(child);
      continue;
    }
    if (pendingRemoved > 0) {
      const existing = typeof child._removedCommentLines === "number" ? child._removedCommentLines : 0;
      child._removedCommentLines = existing + pendingRemoved;
      pendingRemoved = 0;
    }
    removeQuotes(child);
    kept.push(child);
  }

  node.children = kept;
}

export function getRawText(node: AnyNode): string {
  if (typeof node.value === "string") return node.value;
  if (!node.children) return "";
  return node.children.map(getRawText).join("");
}

export function traverse(node: AnyNode, type: string): AnyNode[] {
  const result: AnyNode[] = [];
  const visit = (current: AnyNode): void => {
    if (current.type === type) result.push(current);
    if (current.children) {
      for (const child of current.children) visit(child);
    }
  };
  visit(node);
  return result;
}

function renderInlineChildren(node: AnyNode): string {
  if (!node.children) return "";
  return node.children.map(renderInline).join("");
}

function renderInline(node: AnyNode): string {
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
      return `![${renderInlineChildren(node)}](${(node.url as string) ?? ""})`;
    case "break":
      return "  \n";
    case "delete":
      return `~~${renderInlineChildren(node)}~~`;
    default:
      if (node.children) return renderInlineChildren(node);
      if (typeof node.value === "string") return node.value;
      throw new Error(`Unknown token type: ${node.type}`);
  }
}

function formatTableCell(cell: AnyNode): string {
  const rendered = renderInlineChildren(cell);
  const firstLine = rendered.split("\n")[0] ?? "";
  return firstLine.replace(/\\\|/g, "|").replace(/\|/g, "\\|");
}

function padCell(text: string, width: number, align: string | null | undefined): string {
  if (align === "right") return text.padStart(width);
  if (align === "center") {
    const pad = width - text.length;
    const left = Math.floor(pad / 2);
    const right = pad - left;
    return " ".repeat(left) + text + " ".repeat(right);
  }
  return text.padEnd(width);
}

function renderTable(node: AnyNode): string[] {
  const rows = (node.children ?? []).map((row) => (row.children ?? []).map(formatTableCell));
  if (rows.length === 0) return [];
  const colCount = Math.max(...rows.map((r) => r.length));
  const alignments = (node.align as Array<string | null | undefined> | undefined) ?? [];

  const widths: number[] = [];
  for (let col = 0; col < colCount; col += 1) {
    let max = 3;
    for (const row of rows) {
      const len = (row[col] ?? "").length;
      if (len > max) max = len;
    }
    widths.push(max);
  }

  const formatRow = (row: string[]): string => {
    const cells = widths.map((w, i) => padCell(row[i] ?? "", w, alignments[i]));
    return `| ${cells.join(" | ")} |`;
  };

  const separator = widths.map((w, i) => {
    const align = alignments[i];
    if (align === "center") return `:${"-".repeat(w - 2)}:`;
    if (align === "right") return `${"-".repeat(w - 1)}:`;
    return "-".repeat(w);
  });

  const lines: string[] = [formatRow(rows[0]!), `| ${separator.join(" | ")} |`];
  for (let i = 1; i < rows.length; i += 1) {
    lines.push(formatRow(rows[i]!));
  }
  return lines;
}

function renderCodeBlock(node: AnyNode): string[] {
  const content = (node.value as string) ?? "";
  const bodyLines = content === "" ? [] : content.split("\n");
  if (node.fence) {
    const indent = " ".repeat(node.fence.indentation);
    const open = `${indent}${node.fence.delimiter}${node.fence.infoString}`;
    const close = `${indent}${node.fence.delimiter}`;
    return [open, ...bodyLines.map((l) => (l ? `${indent}${l}` : "")), close];
  }
  return bodyLines.map((l) => (l ? `    ${l}` : ""));
}

function indentNonEmpty(lines: string[], indent: string): string[] {
  return lines.map((line) => (line ? `${indent}${line}` : ""));
}

function renderListItem(node: AnyNode): string[] {
  const indent = node.indentation ?? 0;
  const leader = node.leader ?? "-";
  const prepend = node.prepend ?? indent + leader.length + 1;
  const prefix = `${" ".repeat(indent)}${leader}`;
  const gapSpaces = " ".repeat(Math.max(1, prepend - prefix.length));
  const contIndent = " ".repeat(prepend);
  const children = node.children ?? [];
  if (children.length === 0) return [prefix];

  const lines: string[] = [];
  for (let i = 0; i < children.length; i += 1) {
    const child = children[i]!;
    if (i > 0) {
      const gap = blankLinesBetween(children[i - 1]!, child);
      for (let g = 0; g < gap; g += 1) lines.push("");
    }
    const childLines = blockToLines(child);
    if (i === 0) {
      lines.push(`${prefix}${gapSpaces}${childLines[0] ?? ""}`, ...indentNonEmpty(childLines.slice(1), contIndent));
    } else {
      lines.push(...(child.type === "list" ? childLines : indentNonEmpty(childLines, contIndent)));
    }
  }
  return lines;
}

function blankLinesBetween(prev: AnyNode, curr: AnyNode): number {
  const prevEnd = prev.position?.end.line;
  const currStart = curr.position?.start.line;
  if (prevEnd === undefined || currStart === undefined) return 0;
  const removed = typeof curr._removedCommentLines === "number" ? curr._removedCommentLines : 0;
  const raw = Math.max(0, currStart - prevEnd - 1 - removed);
  return prev.type === "list" ? Math.min(raw, 1) : raw;
}

function renderHeadingNode(node: AnyNode): string[] {
  const text = renderInlineChildren(node);
  if (node.sourceLine) return [text, node.sourceLine];
  return [`${"#".repeat(node.depth as number)}${text ? ` ${text}` : ""}`];
}

function renderDefinitionNode(node: AnyNode): string {
  const label = (node.label as string) ?? (node.identifier as string) ?? "";
  const url = (node.url as string) ?? "";
  const title = node.title ? ` "${node.title as string}"` : "";
  return `[${label}]: ${url}${title}`;
}

function blockToLines(node: AnyNode): string[] {
  switch (node.type) {
    case "root":
      return blocksToLines(node.children ?? []);
    case "paragraph":
      return renderInlineChildren(node).split("\n");
    case "heading":
      return renderHeadingNode(node);
    case "code":
      return renderCodeBlock(node);
    case "list":
      return blocksToLines(node.children ?? []);
    case "listItem":
      return renderListItem(node);
    case "blockquote":
      return blocksToLines(node.children ?? []).map((line) => `> ${line}`);
    case "thematicBreak":
      return [node.sourceLine ?? "---"];
    case "html":
      return ((node.value as string) ?? "").split("\n");
    case "table":
      return renderTable(node);
    case "definition":
      return [renderDefinitionNode(node)];
    default:
      throw new Error(`Unknown token type: ${node.type}`);
  }
}

export function blocksToLines(nodes: AnyNode[]): string[] {
  const lines: string[] = [];
  for (let i = 0; i < nodes.length; i += 1) {
    const node = nodes[i]!;
    if (i > 0) {
      const gap = blankLinesBetween(nodes[i - 1]!, node);
      for (let g = 0; g < gap; g += 1) lines.push("");
    }
    lines.push(...blockToLines(node));
  }
  return lines;
}

export function renderToMarkdown(node: AnyNode): string {
  return blockToLines(node)
    .join("\n")
    .replace(/^\n+|\n+$/g, "");
}

export function renderTokens(nodes: AnyNode[]): string {
  return blocksToLines(nodes)
    .join("\n")
    .replace(/^\n+|\n+$/g, "");
}
