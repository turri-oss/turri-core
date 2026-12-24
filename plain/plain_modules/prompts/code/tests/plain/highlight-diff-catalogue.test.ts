import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { conformanceOf, describeStdlib, isStack, stdlibCatalogue, stdlibStackCount, stdlibTemplates } from "../../src/plain/catalogue.ts";
import { DIFF_HEADER, locateDiffLines, SECTION } from "../../src/plain/diff-where.ts";
import { highlightLine, highlightLines, roleOf } from "../../src/plain/highlight.ts";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("plain:highlight-source", () => {
  it("highlights frontmatter, sections, headings, concepts, and literals with semantic roles", () => {
    const lines = ["---", "module: demo", "func_id: add-task", "---", "***functional specs***", "# add-task", ":Plain: uses `ok`."];
    const tokenized = highlightLines(lines);

    expect(tokenized[1]!.map((t) => [t.text, roleOf(t.scopes)])).toEqual([
      ["module:", "keyword"],
      [" ", undefined],
      ["demo", "module"],
    ]);
    expect(tokenized[2]!.map((t) => [t.text, roleOf(t.scopes)])).toEqual([
      ["func_id:", "keyword"],
      [" ", undefined],
      ["add-task", "id"],
    ]);
    expect(tokenized[4]!.map((t) => [t.text, roleOf(t.scopes)])).toEqual([["***functional specs***", "section"]]);
    expect(highlightLine("# add-task").tokens.map((t) => [t.text, roleOf(t.scopes)])).toEqual([["# add-task", "id"]]);
    expect(tokenized[6]!.map((t) => [t.text, roleOf(t.scopes)])).toEqual([
      [":Plain:", "concept"],
      [" uses ", undefined],
      ["`ok`", "literal"],
      [".", undefined],
    ]);
  });
});

describe("plain:locate-changes", () => {
  it("maps authored links, multi-file sections, duplicate lines, test-file restrictions, and non-consuming removals", () => {
    expect(SECTION.test("***functional specs***")).toBe(true);
    expect(DIFF_HEADER.test("@@ -1,2 +1,2 @@")).toBe(true);

    const files = [{ name: "m.plain", text: "***functional specs***\n# go\n  See [Doc](x.md).  \nSame\nSame" }];
    const diff = ["+  See `[resource]Doc`.", "+Same", "+Same", "-Same"].join("\n");
    const where = locateDiffLines(diff, files);

    expect(where[0]).toEqual({ file: "m.plain", line: 3, section: "***functional specs***", written: "  See [Doc](x.md)." });
    expect(where[1]).toEqual({ file: "m.plain", line: 4, section: "***functional specs***", written: "Same" });
    expect(where[2]).toEqual({ file: "m.plain", line: 5, section: "***functional specs***", written: "Same" });
    expect(where[3]).toEqual({ file: "m.plain", line: 4, section: "***functional specs***", written: "Same" });

    const testFiles = [
      { name: "m.plain", text: "***functional specs***\n# go\nShared line" },
      { name: "tests/m/go.plain", text: "---\nmodule: m\nfunc_id: go\n---\n***conformance tests***\n# ok\nShared line" },
    ];
    const restricted = locateDiffLines("+++ b/tests/m/go.plain\n+Shared line", testFiles);
    expect(restricted[1]?.file).toBe("tests/m/go.plain");
  });
});

describe("plain:list-stacks", () => {
  it("reads stdlib templates, pairs stack and conformance partners, and renders Markdown and text catalogues", () => {
    const dir = makeTempDir("plain-stdlib-");
    mkdirSync(join(dir, "cli", "conformance"), { recursive: true });
    writeFileSync(join(dir, "cli", "demo.plain"), "---\ndescription: A demo CLI.\n---\n***implementation reqs***\n- Node.");
    writeFileSync(join(dir, "cli", "conformance", "demo.plain"), "---\ndescription: Demo CLI tests.\n---\n***test reqs***\n- Vitest.");

    const templates = stdlibTemplates(dir);
    expect(templates.map((t) => t.name)).toEqual(["stdlib/cli/conformance/demo", "stdlib/cli/demo"]);
    expect(stdlibStackCount(templates)).toBe(1);
    expect(isStack(templates[1]!)).toBe(true);
    expect(isStack(templates[0]!)).toBe(false);
    expect(conformanceOf("stdlib/cli/demo")).toBe("stdlib/cli/conformance/demo");
    expect(templates[1]!.conformance).toBe("stdlib/cli/conformance/demo");
    expect(templates[0]!.tests).toBe("stdlib/cli/demo");

    expect(stdlibCatalogue(templates, dir)).toContain("| `stdlib/cli/demo` | `stdlib/cli/conformance/demo` | A demo CLI. |");
    expect(describeStdlib(templates, dir)).toContain("1 stacks");
    expect(stdlibCatalogue([], dir)).toBe("");
    expect(describeStdlib([], dir)).toContain("empty");
  });
});
