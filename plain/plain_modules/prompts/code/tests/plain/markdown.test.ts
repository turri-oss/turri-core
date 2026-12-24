import { describe, expect, it } from "vitest";
import {
  blocksToLines,
  getRawText,
  lineNumber,
  parseMarkdown,
  removeQuotes,
  renderToMarkdown,
  renderTokens,
  RESOURCE_MARKER,
  traverse,
} from "../../src/plain/markdown.ts";

describe("plain:render-markdown", () => {
  it("preserves inline delimiters, code fences, indented code, lists, and blank lines", () => {
    const src = [
      "Paragraph with *em* and _em2_ and **strong** and __strong2__ and `code`.",
      "",
      "```ts",
      "const x = 1;",
      "```",
      "",
      "    indented code",
      "",
      "- outer",
      "  - nested",
    ].join("\n");
    const doc = parseMarkdown(src);
    const children = doc.children ?? [];
    expect(lineNumber(children[0]!)).toBe(1);
    expect(renderToMarkdown(doc)).toBe(src);
    expect(blocksToLines(children).length).toBeGreaterThan(0);
    expect(renderTokens(children)).toBe(src);
  });

  it("renders links as resource markers and extracts raw text via traverse", () => {
    const doc = parseMarkdown("- [A](t)");
    expect(renderToMarkdown(doc)).toBe(`- \`${RESOURCE_MARKER}A\``);
    expect(getRawText(doc)).toContain("A");
    expect(traverse(doc, "link")).toHaveLength(1);
  });

  it("normalizes GFM tables with alignment and padding", () => {
    const src = ["| A | B | C |", "| :--- | :---: | ---: |", "| 1 | 2 | 3 |"].join("\n");
    const rendered = renderToMarkdown(parseMarkdown(src));
    expect(rendered).toBe(["| A   |  B  |   C |", "| --- | :-: | --: |", "| 1   |  2  |   3 |"].join("\n"));
  });

  it("removes blockquotes as comments without losing adjacent blank lines", () => {
    const src = ["First", "> a comment", "", "Second"].join("\n");
    const doc = parseMarkdown(src);
    removeQuotes(doc);
    expect(renderToMarkdown(doc)).toBe("First\n\nSecond");
  });
});
