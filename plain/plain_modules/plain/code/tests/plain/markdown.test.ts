/**
 * Unit tests for Markdown parsing, rendering, and link tracking (`plain:render-markdown`, `plain:track-links`).
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { PlainSyntaxError } from "../../src/plain/errors.ts";
import { noteReads, readsHold } from "../../src/plain/files.ts";
import { findLinkedResources, parseNoting, resolveLinkedResource } from "../../src/plain/linked-resources.ts";
import { parseMarkdown, removeQuotes, renderToMarkdown, renderTokens } from "../../src/plain/markdown.ts";

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("plain:render-markdown & plain:track-links", () => {
  it("renders tables, links as resource markers, and removes blockquotes", () => {
    const md = "> comment\n\n| A | B |\n| :---: | ---: |\n| 1 | 2 |\n\n- [Doc](docs/a.md)\n";
    const tree = parseMarkdown(md);
    removeQuotes(tree);
    const rendered = renderTokens(tree.children ?? []);
    expect(rendered).toContain("|  A  |   B |");
    expect(rendered).toContain("| :-: | --: |");
    expect(rendered).toContain("- `[resource]Doc`");
    expect(rendered).not.toContain("comment");
  });

  it("tracks attempted resource paths even on failure", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "plain-links-"));
    tempDirs.push(dir);
    const tree = parseMarkdown("- [Missing](nope.txt)");
    const res = parseNoting(() => findLinkedResources(tree.children ?? [], [dir]));
    expect(res.error).toBeInstanceOf(PlainSyntaxError);
    expect(res.linked).toEqual([path.join(dir, "nope.txt")]);

    const dir2 = fs.mkdtempSync(path.join(os.tmpdir(), "plain-links2-"));
    tempDirs.push(dir2);
    const hitFile = path.join(dir2, "hit.txt");
    fs.writeFileSync(hitFile, "ok", "utf-8");
    const noted = noteReads(() => resolveLinkedResource([dir, dir2], "hit.txt"));
    expect(noted.value).toBe(hitFile);
    expect(readsHold(noted.reads)).toBe(true);
    fs.writeFileSync(path.join(dir, "hit.txt"), "shadow", "utf-8");
    expect(readsHold(noted.reads)).toBe(false);
  });

  it("preserves original inline delimiters, code fence attributes, blank-line spacing, and images", () => {
    const md = 'Use *em* and _em2_ and ![alt](img.png).\n\n```ts title="ex"\nconst x = 1;\n```';
    const doc = parseMarkdown(md);
    const out = renderToMarkdown(doc);
    expect(out).toContain("*em*");
    expect(out).toContain("_em2_");
    expect(out).toContain("![](img.png)");
    expect(out).toContain('```ts title="ex"');
  });

  it("stops at first existing directory target and lists numbered search folders on missing link", () => {
    const dir1 = fs.mkdtempSync(path.join(os.tmpdir(), "plain-md1-"));
    const dir2 = fs.mkdtempSync(path.join(os.tmpdir(), "plain-md2-"));
    try {
      fs.mkdirSync(path.join(dir1, "sub"));
      fs.writeFileSync(path.join(dir2, "sub"), "file-in-dir2");

      const doc = parseMarkdown("- See [Sub](sub).");
      expect(() => findLinkedResources(doc.children ?? [], [dir1, dir2])).toThrow(
        new RegExp(
          `Link sub does not exist[\\s\\S]*1\\. ${dir1.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}[\\s\\S]*2\\. ${dir2.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`,
        ),
      );
    } finally {
      fs.rmSync(dir1, { recursive: true, force: true });
      fs.rmSync(dir2, { recursive: true, force: true });
    }
  });
});
