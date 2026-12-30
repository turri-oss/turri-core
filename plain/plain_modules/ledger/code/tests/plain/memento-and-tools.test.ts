import { describe, expect, it } from "vitest";
import { DIFF_HEADER, locateDiffLines } from "../../src/plain/diff-where.ts";
import { InvalidFridArgument } from "../../src/plain/errors.ts";
import { highlightLine, highlightLines, roleOf } from "../../src/plain/highlight.ts";
import {
  ACCEPTANCE_TESTS,
  CONFORMANCE_TESTS,
  FUNCTIONAL_REQUIREMENTS,
  collectLinkedResources,
  getFirstFrid,
  getFridsBefore,
  getFridsRange,
  getHashValue,
  getNextFrid,
  getPreviousFrid,
  hashText,
  iterateFunctionalSpecs,
  mementoForFunction,
  testedFuncIds,
  type CollectedLinkedResource,
  type MarshalledPlainSource,
} from "../../src/plain/memento.ts";

describe("select-context and inspect-resources", () => {
  const tree: MarshalledPlainSource = {
    [FUNCTIONAL_REQUIREMENTS]: [
      { id: "a", markdown: "One", linked_resources: [{ text: "Z", target: "z.txt" }], [CONFORMANCE_TESTS]: [], [ACCEPTANCE_TESTS]: [] },
      {
        id: "b",
        markdown: "Two",
        linked_resources: [{ text: "A", target: "a.txt" }],
        [CONFORMANCE_TESTS]: [{ id: "ok", text: "Check", linked_resources: [] }],
        [ACCEPTANCE_TESTS]: [],
      },
      { id: "c", markdown: "Three", linked_resources: [{ text: "M", target: "m.txt" }], [CONFORMANCE_TESTS]: [], [ACCEPTANCE_TESTS]: [] },
    ],
  };

  it("selects cumulative functional context, navigates frids, hashes and collects sorted resources", () => {
    const [ctx, vars] = mementoForFunction(tree, "b");
    expect(ctx[FUNCTIONAL_REQUIREMENTS]).toEqual(["One", "Two"]);
    expect(ctx[CONFORMANCE_TESTS]).toEqual([{ id: "ok", text: "Check" }]);
    expect(vars).toBeNull();

    expect(getFirstFrid(tree)).toBe("a");
    expect(getPreviousFrid(tree, "a")).toBeNull();
    expect(getNextFrid(tree, "a")).toBe("b");
    expect(getNextFrid(tree, "c")).toBeNull();
    expect(getFridsBefore(tree, "c")).toEqual(["a", "b"]);
    expect(getFridsRange(tree, "a", "b")).toEqual(["a", "b"]);
    expect(getFridsRange(tree, "b")).toEqual(["b", "c"]);
    expect(() => getFridsRange(tree, "c", "a")).toThrow(InvalidFridArgument);

    expect(testedFuncIds(tree)).toEqual(["b"]);
    expect([...iterateFunctionalSpecs(tree)].map((x) => x.funcId)).toEqual(["a", "b", "c"]);
    expect(hashText("abc")).toHaveLength(64);
    expect(getHashValue(ctx)).toBe(hashText(JSON.stringify(ctx, null, 4)));

    const collected: CollectedLinkedResource[] = [];
    const reached = collectLinkedResources(tree, collected, null, false, "b");
    expect(reached).toBe(true);
    expect(collected.map((c) => c.text)).toEqual(["A", "Z"]);
  });
});

describe("highlight-source", () => {
  it("highlights frontmatter, section markers, headings, concepts and backtick literals with roles", () => {
    const lines = highlightLines(["---", "module: demo", "func_id: add-task", "---", "***functional specs***", "# add-task", ":Plain: uses `ok`."]);

    expect(lines[1]!.map((t) => [t.text, roleOf(t.scopes)])).toEqual([
      ["module:", "keyword"],
      [" ", undefined],
      ["demo", "module"],
    ]);
    expect(lines[2]!.map((t) => [t.text, roleOf(t.scopes)])).toEqual([
      ["func_id:", "keyword"],
      [" ", undefined],
      ["add-task", "id"],
    ]);
    expect(lines[4]!.map((t) => [t.text, roleOf(t.scopes)])).toEqual([["***functional specs***", "section"]]);
    expect(lines[5]!.map((t) => [t.text, roleOf(t.scopes)])).toEqual([["# add-task", "id"]]);
    expect(lines[6]!.map((t) => [t.text, roleOf(t.scopes)])).toEqual([
      [":Plain:", "concept"],
      [" uses ", undefined],
      ["`ok`", "literal"],
      [".", undefined],
    ]);

    const single = highlightLine("# add-task");
    expect(single.tokens).toHaveLength(1);
    expect(roleOf(single.tokens[0]!.scopes)).toBe("id");
  });
});

describe("locate-changes", () => {
  it("matches Git headers independently and locates authored links and multi-file sections", () => {
    const accepted = [
      "diff --git a/m b/m",
      "index 123..456 100644",
      "--- a/m",
      "+++ b/m",
      "@@ -1,2 +1,2 @@",
      "\\ No newline at end of file",
      "new file mode 100644",
      "deleted file mode 100644",
      "old mode 100644",
      "new mode 100755",
      "rename from m",
      "rename to n",
      "similarity index 100%",
    ];
    const rejected = [
      "---",
      "+++",
      "***functional specs***",
      "# go",
      "- index cards",
      "+@@ -1,2 +1,2 @@",
      " index cards",
      "indexing",
      "Index 1",
      "name: rename from here",
      "\\ ordinary text",
    ];
    for (const line of accepted) {
      expect(DIFF_HEADER.test(line)).toBe(true);
      expect(DIFF_HEADER.test(line)).toBe(true);
    }
    for (const line of rejected) {
      expect(DIFF_HEADER.test(line)).toBe(false);
      expect(DIFF_HEADER.test(line)).toBe(false);
    }

    const located = locateDiffLines("+  See `[resource]Doc`.", [{ name: "m.plain", text: "***functional specs***\n# go\n  See [Doc](x.md).  \n" }]);
    expect(located).toEqual({
      0: { file: "m.plain", line: 3, section: "***functional specs***", written: "  See [Doc](x.md)." },
    });

    const headerDiff = [
      "diff --git a/m.plain b/m.plain",
      "--- a/m.plain",
      "+++ b/m.plain",
      "@@ -1,2 +1,2 @@",
      "+@@ -1,2 +1,2 @@",
      " index cards",
      "+---",
      "+Done",
    ].join("\n");
    const headerLoc = locateDiffLines(headerDiff, [{ name: "m.plain", text: "@@ -1,2 +1,2 @@\nindex cards\n---\nDone\n" }]);
    expect(Object.keys(headerLoc)).toEqual(["4", "5", "6", "7"]);
    expect(headerLoc[4]!.line).toBe(1);
    expect(headerLoc[5]!.line).toBe(2);
    expect(headerLoc[6]!.line).toBe(3);
    expect(headerLoc[7]!.line).toBe(4);
  });

  it("preserves trailing blank lines, normalizes CRLF, and maps blank context lines only to adjacent unused blanks", () => {
    const finalNewline = locateDiffLines([" ***definitions***", " ", "-- :User: is someone.", "+- :User: is a person.", " "].join("\n"), [
      { name: "template/common.plain", text: "***definitions***\n\n- :User: is a person.\n" },
    ]);
    expect(finalNewline[4]).toEqual({
      file: "template/common.plain",
      line: 4,
      section: "***definitions***",
      written: "",
    });

    const trailingBlanks = locateDiffLines(["+- Item.", " ", " ", " ", " "].join("\n"), [{ name: "m.plain", text: "***definitions***\n- Item.\n\n\n" }]);
    expect(trailingBlanks[1]).toEqual({ file: "m.plain", line: 3, section: "***definitions***", written: "" });
    expect(trailingBlanks[2]).toEqual({ file: "m.plain", line: 4, section: "***definitions***", written: "" });
    expect(trailingBlanks[3]).toEqual({ file: "m.plain", line: 5, section: "***definitions***", written: "" });
    expect(trailingBlanks[4]).toBeUndefined();

    const crlf = locateDiffLines(["+- Item.", " ", " "].join("\n"), [{ name: "m.plain", text: "***definitions***\r\n- Item.\r\n" }]);
    expect(crlf[1]).toEqual({ file: "m.plain", line: 3, section: "***definitions***", written: "" });
    expect(crlf[2]).toBeUndefined();

    const noFinalNewline = locateDiffLines(["+- Item.", " "].join("\n"), [{ name: "m.plain", text: "***definitions***\n\n- Item." }]);
    expect(noFinalNewline[0]).toEqual({ file: "m.plain", line: 3, section: "***definitions***", written: "- Item." });
    expect(noFinalNewline[1]).toBeUndefined();

    const leadingBlank = locateDiffLines(" ", [{ name: "m.plain", text: "\n***definitions***\n" }]);
    expect(leadingBlank).toEqual({});

    const nextNotBlank = locateDiffLines(["+- First.", " "].join("\n"), [{ name: "m.plain", text: "***definitions***\n- First.\n- Second.\n" }]);
    expect(nextNotBlank[0]!.line).toBe(2);
    expect(nextNotBlank[1]).toBeUndefined();
  });
});
