/**
 * Unit tests for syntax highlighting, diff location mapping, and stdlib catalogue
 * (`plain:highlight-source`, `plain:locate-changes`, `plain:list-stacks`).
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { describeStdlib, isStack, stdlibCatalogue, stdlibStackCount, stdlibTemplates } from "../../src/plain/catalogue.ts";
import { locateDiffLines } from "../../src/plain/diff-where.ts";
import { highlightLine, highlightLines, roleOf } from "../../src/plain/highlight.ts";

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("plain:highlight-source, locate-changes, list-stacks", () => {
  it("highlights headings and maps scopes to display roles", () => {
    const { tokens } = highlightLine("# add-task");
    expect(tokens.length).toBeGreaterThan(0);
    expect(roleOf(["entity.name.tag.id.plain"])).toBe("id");
    expect(roleOf(["variable.other.plain"])).toBe("concept");
  });

  it("locates diff lines in original files", () => {
    const diff = "+Same\n+Same";
    const where = locateDiffLines(diff, [{ name: "m.plain", text: "Same\nSame" }]);
    expect(where[0]?.line).toBe(1);
    expect(where[1]?.line).toBe(2);
  });

  it("discovers stdlib stacks and pairs conformance templates", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "plain-stdlib-"));
    tempDirs.push(dir);
    fs.mkdirSync(path.join(dir, "cli", "conformance"), { recursive: true });
    fs.writeFileSync(path.join(dir, "cli", "demo.plain"), "Demo CLI.\n");
    fs.writeFileSync(path.join(dir, "cli", "conformance", "demo.plain"), "Demo conformance.\n");

    const templates = stdlibTemplates(dir);
    const stacks = templates.filter(isStack);
    expect(stacks.map((s) => s.name)).toEqual(["stdlib/cli/demo"]);
    expect(stacks[0]?.conformance).toBe("stdlib/cli/conformance/demo");
    expect(stdlibCatalogue(templates, dir)).toContain("stdlib/cli/demo");
  });

  it("highlights headings with exact text, scopes, and multiline state", () => {
    const res = highlightLine("# add-task");
    expect(res.tokens[0]?.text).toBe("# add-task");
    expect(res.tokens[0]?.scopes).toContain("entity.name.tag.id.plain");
    expect(roleOf(res.tokens[0]!.scopes)).toBe("id");

    const multi = highlightLines(["```ts", "const x = 1;", "```"]);
    expect(multi).toHaveLength(3);
    expect(multi[0]!.map((t) => t.text).join("")).toBe("```ts");
    expect(multi[1]![0]!.text).toBe("const x = 1;");
    expect(multi[2]!.map((t) => t.text).join("")).toBe("```");
  });

  it("locates diff lines with sections, rendered links, test file headers, removals, and unmatched lines", () => {
    const diff = [
      "+++ b/app.plain",
      "***definitions***",
      "+- :A: means [Guide](docs/guide.md).",
      "-Removed line",
      "+Unmatched line",
      "+++ b/tests/app.test.plain",
      "+# s1",
    ].join("\n");
    const files = [
      { name: "app.plain", text: "***definitions***\n- :A: means [Guide](docs/guide.md).\nRemoved line" },
      { name: "tests/app.test.plain", text: "---\nmodule: app\nfunc_id: f1\n---\n# s1\nBody" },
    ];
    const where = locateDiffLines(diff, files);
    expect(where[2]).toEqual({
      file: "app.plain",
      line: 2,
      section: "***definitions***",
      written: "- :A: means [Guide](docs/guide.md).",
    });
    expect(where[3]).toEqual({ file: "app.plain", line: 3, section: "***definitions***", written: "Removed line" });
    expect(where[4]).toBeUndefined();
    expect(where[6]).toEqual({ file: "tests/app.test.plain", line: 5, written: "# s1" });
  });

  it("handles empty stdlib catalogue, describeStdlib, and isStack exclusions", () => {
    const emptyDir = fs.mkdtempSync(path.join(os.tmpdir(), "plain-empty-stdlib-"));
    try {
      expect(stdlibTemplates(emptyDir)).toEqual([]);
      expect(stdlibStackCount([])).toBe(0);
      expect(stdlibCatalogue([], emptyDir)).toBe("");
      expect(describeStdlib([], emptyDir)).toBe("No standard library stacks found.");
      expect(isStack({ name: "stdlib/backend/common" })).toBe(false);
      expect(isStack({ name: "stdlib/backend/conformance/go-gin" })).toBe(false);
      expect(isStack({ name: "stdlib/lang/go" })).toBe(false);
      expect(isStack({ name: "stdlib/backend/go-gin" })).toBe(true);
    } finally {
      fs.rmSync(emptyDir, { recursive: true, force: true });
    }
  });

  it("highlights frontmatter keys/values, section markers, concepts, and backtick literals", () => {
    const highlighted = highlightLines(["---", "module: demo", "func_id: add-task", "---", "***functional specs***", "# add-task", ":Language: uses `ok`."]);
    expect(highlighted[1]?.map((t) => ({ text: t.text, role: roleOf(t.scopes) }))).toEqual([
      { text: "module:", role: "keyword" },
      { text: " ", role: undefined },
      { text: "demo", role: "module" },
    ]);
    expect(highlighted[2]?.map((t) => ({ text: t.text, role: roleOf(t.scopes) }))).toEqual([
      { text: "func_id:", role: "keyword" },
      { text: " ", role: undefined },
      { text: "add-task", role: "id" },
    ]);
    expect(highlighted[4]?.map((t) => ({ text: t.text, role: roleOf(t.scopes) }))).toEqual([{ text: "***functional specs***", role: "section" }]);
    expect(highlighted[5]?.map((t) => ({ text: t.text, role: roleOf(t.scopes) }))).toEqual([{ text: "# add-task", role: "id" }]);
    expect(highlighted[6]?.map((t) => ({ text: t.text, role: roleOf(t.scopes) }))).toEqual([
      { text: ":Language:", role: "concept" },
      { text: " uses ", role: undefined },
      { text: "`ok`", role: "literal" },
      { text: ".", role: undefined },
    ]);
  });

  it("preserves indentation and authored Markdown links in locateDiffLines written text", () => {
    const where = locateDiffLines("+  See `[resource]Doc`.", [{ name: "m.plain", text: "***functional specs***\n# go\n  See [Doc](x.md).  " }]);
    expect(where[0]).toEqual({ file: "m.plain", line: 3, section: "***functional specs***", written: "  See [Doc](x.md)." });
  });
});
