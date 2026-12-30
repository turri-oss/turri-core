import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { PlainSyntaxError } from "../../src/plain/errors.ts";
import { parseMarkdown, removeQuotes, renderTokens, renderToMarkdown } from "../../src/plain/markdown.ts";
import { getFunctionalSpecs, getSectionItems, NON_FUNCTIONAL_REQUIREMENTS } from "../../src/plain/memento.ts";
import { plainFileParser } from "../../src/plain/parser.ts";

const tempDirs: string[] = [];
function makeTemp(): string {
  const dir = mkdtempSync(join(tmpdir(), "plain-md-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

describe("render-markdown", () => {
  it("preserves consecutive blank lines, tables, links and comment removal", () => {
    const md = "First\n\n\nSecond\n- one\n- two";
    const doc = parseMarkdown(md);
    expect(renderToMarkdown(doc)).toBe(md);
    expect(renderTokens(doc.children ?? [])).toBe(md);

    const linkDoc = parseMarkdown("- [A](t)");
    expect(renderToMarkdown(linkDoc)).toBe("- `[resource]A`");

    const commentDoc = parseMarkdown("First\n\n> hidden comment\n\nSecond");
    removeQuotes(commentDoc);
    expect(renderToMarkdown(commentDoc)).toBe("First\n\n\nSecond");

    const tableDoc = parseMarkdown("| A | B | C |\n| :--- | :---: | ---: |\n| 1 | a\\|b | 2 |");
    expect(renderToMarkdown(tableDoc)).toBe("| A   |  B   |   C |\n| --- | :--: | --: |\n| 1   | a\\|b |   2 |");
  });
});

describe("read-sections and track-links", () => {
  it("reports unknown section headings, obsolete bullets and original heading lines accurately", () => {
    const dir = makeTemp();
    writeFileSync(join(dir, "broken.plain"), "***definitions***\n\n***Nope:***\n");
    expect(() => plainFileParser(join(dir, "broken.plain"), [dir])).toThrow(
      "Plain syntax error: Syntax error at line 3 in module 'broken': Invalid section heading (`Nope:`). Allowed headings: definitions, implementation reqs, test reqs, functional specs",
    );

    writeFileSync(join(dir, "todo.plain"), "***implementation reqs***\n\n- A requirement.\n\n***functional specs***\n\n- A task can be added.\n");
    expect(() => plainFileParser(join(dir, "todo.plain"), [dir])).toThrow(
      "Plain syntax error: Syntax error at line 7 in module 'todo': Content before the first `# <func-id>` heading in the functional specs section (`A task can be added.`). A functionality is a `# <func-id>` heading followed by its body; the previous syntax is not supported.",
    );

    writeFileSync(join(dir, "m.plain"), "---\nimports: []\n---\n***implementation reqs***\n\n- Use Node.\n\n***functional specs***\n\n# Bad_ID\nBody\n");
    expect(() => plainFileParser(join(dir, "m.plain"), [dir])).toThrow(
      "Plain syntax error: Syntax error at line 10 in module 'm': Invalid func-id (`Bad_ID`). A func-id is lowercase letters and digits, with single hyphens between them.",
    );
  });

  it("tracks ordered ResourceOccurrence records and rejects missing or directory targets", () => {
    const dir = makeTemp();
    const extra = makeTemp();
    mkdirSync(join(dir, "docs"));
    writeFileSync(join(dir, "docs/start.md"), "start");
    writeFileSync(join(dir, "docs/api.md"), "api");
    writeFileSync(
      join(dir, "app.plain"),
      [
        "***implementation reqs***",
        "- Read [Guide](docs/start.md).",
        "- Use Node.",
        "",
        "***functional specs***",
        "# go",
        "See [API](docs/api.md) then [Guide](docs/start.md).",
      ].join("\n"),
    );

    const [, tree] = plainFileParser(join(dir, "app.plain"), [dir]);
    const reqs = getSectionItems(tree, NON_FUNCTIONAL_REQUIREMENTS)!;
    expect(reqs[0]!.linked_resources).toEqual([{ text: "Guide", target: "docs/start.md" }]);
    expect("linked_resources" in reqs[1]!).toBe(false);
    expect(getFunctionalSpecs(tree)[0]!.linked_resources).toEqual([
      { text: "API", target: "docs/api.md" },
      { text: "Guide", target: "docs/start.md" },
    ]);

    writeFileSync(join(dir, "miss.plain"), "***implementation reqs***\n- R.\n\n***functional specs***\n# go\nSee [Doc](x.md).\n");
    expect(() => plainFileParser(join(dir, "miss.plain"), [dir, extra])).toThrow(PlainSyntaxError);
    expect(() => plainFileParser(join(dir, "miss.plain"), [dir, extra])).toThrow(`  1. ${resolve(dir)}\n  2. ${resolve(extra)}`);
  });
});
