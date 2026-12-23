/**
 * Markdown parsing, AST annotation, comment removal, and lossless/normalised rendering.
 * Implements `plain:render-markdown` and `plain:track-links`.
 */

import { fromMarkdown } from "mdast-util-from-markdown";
import { gfmTableFromMarkdown } from "mdast-util-gfm-table";
import { gfmTable } from "micromark-extension-gfm-table";

// plain:render-markdown: marker prefix for rendered resource links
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

export interface LinkedResource {
  text: string;
  target: string;
}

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

function annotateInlineDelimiters(node: AnyNode, source: string, startOffset: number, endOffset: number): void {
  const rawSlice = source.slice(startOffset, endOffset);
  if (node.type === "emphasis") {
    node.openDelimiter = rawSlice[0] ?? "*";
    node.closeDelimiter = rawSlice[rawSlice.length - 1] ?? "*";
  } else if (node.type === "strong") {
    node.openDelimiter = rawSlice.slice(0, 2) || "**";
    node.closeDelimiter = rawSlice.slice(-2) || "**";
  } else if (node.type === "inlineCode") {
    const openMatch = /^`+/.exec(rawSlice);
    const closeMatch = /`+$/.exec(rawSlice);
    node.openDelimiter = openMatch ? openMatch[0] : "`";
    node.closeDelimiter = closeMatch ? closeMatch[0] : "`";
    node.value = rawSlice.slice(node.openDelimiter.length, rawSlice.length - node.closeDelimiter.length);
  }
}

function annotateBlockNode(node: AnyNode, lines: string[], startLineNo: number, endLineNo: number): void {
  const startLine = lines[startLineNo - 1] ?? "";
  if (node.type === "code") {
    const fenceMatch = /^([ \t]*)(`{3,}|~{3,})(.*)$/.exec(startLine);
    if (fenceMatch) {
      node.fence = {
        indentation: fenceMatch[1]!.length,
        delimiter: fenceMatch[2]!,
        infoString: fenceMatch[3]!.trimEnd(),
      };
    }
  } else if (node.type === "listItem") {
    const itemMatch = /^([ \t]*)([-*+]|\d+[.)])([ \t]*)/.exec(startLine);
    if (itemMatch) {
      node.indentation = itemMatch[1]!.length;
      node.leader = itemMatch[2]!;
    }
  } else if (node.type === "thematicBreak") {
    node.sourceLine = startLine || "---";
  } else if (node.type === "heading" && node.depth === 1) {
    const endLine = lines[endLineNo - 1] ?? "";
    if (/^[=-]+\s*$/.test(endLine)) node.sourceLine = endLine;
  }
}

function annotateNode(node: AnyNode, source: string, lines: string[]): void {
  const pos = node.position;
  if (pos) {
    if (typeof pos.start.offset === "number" && typeof pos.end.offset === "number") {
      annotateInlineDelimiters(node, source, pos.start.offset, pos.end.offset);
    }
    annotateBlockNode(node, lines, pos.start.line, pos.end.line);
  }
  for (const child of node.children ?? []) {
    annotateNode(child, source, lines);
  }
}

// plain:render-markdown: parse Markdown into an annotated mdast Root
export function parseMarkdown(text: string): Root {
  const normalized = text.replace(/\r\n|\r/g, "\n");
  const tree = fromMarkdown(normalized, {
    extensions: [gfmTable()],
    mdastExtensions: [gfmTableFromMarkdown()],
  }) as unknown as AnyNode;
  const lines = normalized.split("\n");
  annotateNode(tree, normalized, lines);
  return tree;
}

// plain:render-markdown: return 1-based start line of a node
export function lineNumber(node: AnyNode): number {
  return node.position?.start.line ?? 0;
}

// plain:render-markdown: remove blockquote nodes (comments) recursively
export function removeQuotes(node: AnyNode): void {
  if (!Array.isArray(node.children)) return;
  const kept: AnyNode[] = [];
  for (const child of node.children) {
    if (child.type === "blockquote") {
      continue;
    }
    removeQuotes(child);
    kept.push(child);
  }
  node.children = kept;
}

// plain:render-markdown: extract plain text from a node and its descendants
export function getRawText(node: AnyNode): string {
  if (node.type === "text" || node.type === "inlineCode" || node.type === "code" || node.type === "html") {
    return node.value ?? "";
  }
  if (node.type === "break") {
    return "\n";
  }
  if (!Array.isArray(node.children)) {
    return node.value ?? "";
  }
  return node.children.map((c) => getRawText(c)).join("");
}

// plain:render-markdown: collect all descendant nodes of a given type
export function traverse(node: AnyNode, type: string): AnyNode[] {
  const results: AnyNode[] = [];
  if (node.type === type) {
    results.push(node);
  }
  if (Array.isArray(node.children)) {
    for (const child of node.children) {
      results.push(...traverse(child, type));
    }
  }
  return results;
}

const INLINE_RENDERERS: Record<string, (node: AnyNode) => string> = {
  text: (node) => node.value ?? "",
  html: (node) => node.value ?? "",
  break: () => "  \n",
  inlineCode: (node) => `${node.openDelimiter ?? "`"}${node.value ?? ""}${node.closeDelimiter ?? "`"}`,
  emphasis: (node) => `${node.openDelimiter ?? "*"}${(node.children ?? []).map(renderInline).join("")}${node.closeDelimiter ?? "*"}`,
  strong: (node) => `${node.openDelimiter ?? "**"}${(node.children ?? []).map(renderInline).join("")}${node.closeDelimiter ?? "**"}`,
  link: (node) => `\`${RESOURCE_MARKER}${(node.children ?? []).map(renderInline).join("")}\``,
  image: (node) => `![${(node.children ?? []).map(renderInline).join("")}](${typeof node.url === "string" ? node.url : ""})`,
};

function renderInline(node: AnyNode): string {
  const renderer = INLINE_RENDERERS[node.type];
  if (renderer) return renderer(node);
  return Array.isArray(node.children) ? node.children.map(renderInline).join("") : (node.value ?? "");
}

function padCell(text: string, width: number, align: string | null | undefined): string {
  const diff = width - text.length;
  if (diff <= 0) return text;
  if (align === "right") {
    return " ".repeat(diff) + text;
  }
  if (align === "center") {
    const left = Math.floor(diff / 2);
    const right = diff - left;
    return " ".repeat(left) + text + " ".repeat(right);
  }
  return text + " ".repeat(diff);
}

function renderTable(node: AnyNode): string {
  const rows = node.children ?? [];
  if (rows.length === 0) return "";
  const alignList = Array.isArray(node.align) ? (node.align as Array<string | null>) : [];

  const grid: string[][] = rows.map((row) =>
    (row.children ?? []).map((cell) => {
      const rendered = (cell.children ?? []).map(renderInline).join("");
      const firstLine = rendered.split("\n")[0] ?? "";
      return firstLine.replace(/\|/g, "\\|");
    }),
  );

  const colCount = Math.max(...grid.map((r) => r.length), 0);
  const widths: number[] = [];
  for (let c = 0; c < colCount; c++) {
    let maxW = 3;
    for (const r of grid) {
      const cell = r[c] ?? "";
      if (cell.length > maxW) maxW = cell.length;
    }
    widths.push(maxW);
  }

  const formatRow = (cells: string[]): string => {
    const parts: string[] = [];
    for (let c = 0; c < colCount; c++) {
      parts.push(padCell(cells[c] ?? "", widths[c]!, alignList[c]));
    }
    return `| ${parts.join(" | ")} |`;
  };

  const sepParts: string[] = [];
  for (let c = 0; c < colCount; c++) {
    const w = widths[c]!;
    const align = alignList[c];
    if (align === "center") {
      sepParts.push(`:${"-".repeat(Math.max(1, w - 2))}:`);
    } else if (align === "right") {
      sepParts.push(`${"-".repeat(Math.max(2, w - 1))}:`);
    } else {
      sepParts.push("-".repeat(w));
    }
  }
  const sepRow = `| ${sepParts.join(" | ")} |`;

  const out: string[] = [formatRow(grid[0] ?? []), sepRow];
  for (let r = 1; r < grid.length; r++) {
    out.push(formatRow(grid[r]!));
  }
  return out.join("\n");
}

function renderListItem(item: AnyNode, indentPrefix: string): string {
  const leader = item.leader ?? "-";
  const actualIndent = item.indentation !== undefined ? " ".repeat(item.indentation) : indentPrefix;
  const prefix = `${actualIndent}${leader} `;
  const contIndent = " ".repeat(prefix.length);
  const children = item.children ?? [];
  if (children.length === 0) return prefix.trimEnd();

  const parts: string[] = [];
  for (let i = 0; i < children.length; i++) {
    const child = children[i]!;
    if (child.type === "list") {
      parts.push(renderList(child, contIndent));
    } else if (child.type === "paragraph") {
      const text = (child.children ?? []).map(renderInline).join("");
      const lines = text.split("\n");
      if (i === 0) {
        parts.push(prefix + lines.map((l, idx) => (idx === 0 ? l : contIndent + l)).join("\n"));
      } else {
        parts.push(lines.map((l) => contIndent + l).join("\n"));
      }
    } else {
      const rendered = renderToMarkdown(child);
      const lines = rendered.split("\n");
      if (i === 0) {
        parts.push(prefix + lines.map((l, idx) => (idx === 0 ? l : contIndent + l)).join("\n"));
      } else {
        parts.push(lines.map((l) => contIndent + l).join("\n"));
      }
    }
  }
  return parts.join("\n");
}

function renderList(list: AnyNode, indentPrefix = ""): string {
  const items = list.children ?? [];
  const out: string[] = [];
  for (let i = 0; i < items.length; i++) {
    const item = items[i]!;
    out.push(renderListItem(item, indentPrefix));
    if (i < items.length - 1) {
      const prevEnd = item.position?.end.line;
      const nextStart = items[i + 1]!.position?.start.line;
      if (prevEnd !== undefined && nextStart !== undefined && nextStart - prevEnd > 1) {
        out.push("");
      }
    }
  }
  return out.join("\n");
}

const BLOCK_RENDERERS: Record<string, (node: AnyNode) => string> = {
  root: (node) => renderTokens(node.children ?? []),
  paragraph: (node) => (node.children ?? []).map(renderInline).join(""),
  heading: (node) => {
    const depth = typeof node.depth === "number" ? node.depth : 1;
    const text = (node.children ?? []).map(renderInline).join("");
    return node.sourceLine && depth === 1 ? `${text}\n${node.sourceLine}` : `${"#".repeat(depth)} ${text}`;
  },
  thematicBreak: (node) => node.sourceLine ?? "---",
  code: (node) => {
    const val = node.value ?? "";
    if (!node.fence)
      return val
        .split("\n")
        .map((l) => `    ${l}`)
        .join("\n");
    const ind = " ".repeat(node.fence.indentation);
    return `${ind}${node.fence.delimiter}${node.fence.infoString}\n${val}\n${ind}${node.fence.delimiter}`;
  },
  list: (node) => renderList(node),
  listItem: (node) => renderListItem(node, ""),
  table: (node) => renderTable(node),
  blockquote: (node) =>
    renderTokens(node.children ?? [])
      .split("\n")
      .map((l) => (l ? `> ${l}` : ">"))
      .join("\n"),
  html: (node) => node.value ?? "",
};

// plain:render-markdown: render a single mdast node back to Markdown
export function renderToMarkdown(node: AnyNode): string {
  const renderer = BLOCK_RENDERERS[node.type];
  return renderer ? renderer(node) : renderInline(node);
}

// plain:render-markdown: render an array of block nodes, preserving blank-line spacing
export function renderTokens(nodes: AnyNode[]): string {
  if (nodes.length === 0) return "";
  const parts: string[] = [];
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i]!;
    parts.push(renderToMarkdown(node));
    if (i < nodes.length - 1) {
      const prevEnd = node.position?.end.line;
      const nextStart = nodes[i + 1]!.position?.start.line;
      let blankLines = 1;
      if (prevEnd !== undefined && nextStart !== undefined) {
        blankLines = Math.max(1, nextStart - prevEnd - 1);
      }
      parts.push("\n".repeat(blankLines + 1));
    }
  }
  return parts.join("").replace(/^\n+|\n+$/g, "");
}

// plain:render-markdown: render block nodes and split into lines
export function blocksToLines(nodes: AnyNode[]): string[] {
  const rendered = renderTokens(nodes);
  return rendered ? rendered.split("\n") : [];
}
