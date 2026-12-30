// conformance tests of plain:locate-changes
import assert from "node:assert/strict";
import test from "node:test";
import { loadPlain } from "./support/plain.ts";

// conformance scenario authored-link of plain:locate-changes
await test("authored-link: maps rendered resource marker diff line to written link text and exact section marker", async () => {
  const { locateDiffLines } = await loadPlain();

  const files = [
    {
      name: "m.plain",
      text: ["***functional specs***", "# go", "  See [Doc](x.md).  "].join("\n"),
    },
  ];
  const where = locateDiffLines("+  See `[resource]Doc`.", files);

  assert.deepStrictEqual(where, {
    0: {
      file: "m.plain",
      line: 3,
      section: "***functional specs***",
      written: "  See [Doc](x.md).",
    },
  });
});

// conformance scenario multi-file-markers of plain:locate-changes
await test("multi-file-markers: tracks file, line, complete section marker and written text across files", async () => {
  const { locateDiffLines } = await loadPlain();

  const appLines = ["***definitions***", "", "- :User: is a person.", "- :Board: is a grid.", "", "***functional specs***", "", "- A :User: sees the :Board:."];
  const engineLines = ["***definitions***", "", "- :Engine: draws the :Board:.", "", "***implementation reqs***", "", "- Use the engine."];
  const diff = ["+- :User: is a person.", "+- A :User: sees the :Board:.", "+- :Engine: draws the :Board:.", "+- Use the engine."].join("\n");

  const where = locateDiffLines(diff, [
    { name: "app.plain", text: appLines.join("\n") },
    { name: "template/engine.plain", text: engineLines.join("\n") },
  ]);

  assert.deepStrictEqual(where, {
    0: {
      file: "app.plain",
      line: 3,
      section: "***definitions***",
      written: "- :User: is a person.",
    },
    1: {
      file: "app.plain",
      line: 8,
      section: "***functional specs***",
      written: "- A :User: sees the :Board:.",
    },
    2: {
      file: "template/engine.plain",
      line: 3,
      section: "***definitions***",
      written: "- :Engine: draws the :Board:.",
    },
    3: {
      file: "template/engine.plain",
      line: 7,
      section: "***implementation reqs***",
      written: "- Use the engine.",
    },
  });
});

// conformance scenario public-headers of plain:locate-changes
await test("public-headers: DIFF_HEADER recognises all Git metadata prefixes and rejects ordinary lines", async () => {
  const { DIFF_HEADER } = await loadPlain();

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
    assert.strictEqual(DIFF_HEADER.test(line), true, `First check should accept: ${line}`);
    assert.strictEqual(DIFF_HEADER.test(line), true, `Second check should accept: ${line}`);
  }
  for (const line of rejected) {
    assert.strictEqual(DIFF_HEADER.test(line), false, `First check should reject: ${line}`);
    assert.strictEqual(DIFF_HEADER.test(line), false, `Second check should reject: ${line}`);
  }
});

// conformance scenario header-locations of plain:locate-changes
await test("header-locations: skips raw diff headers while locating ordinary lines with metadata-like content", async () => {
  const { locateDiffLines } = await loadPlain();

  const files = [
    {
      name: "m.plain",
      text: ["@@ -1,2 +1,2 @@", "index cards", "---", "Done"].join("\n"),
    },
  ];
  const diff = [
    "diff --git a/m.plain b/m.plain",
    "--- a/m.plain",
    "+++ b/m.plain",
    "@@ -1,2 +1,2 @@",
    "+@@ -1,2 +1,2 @@",
    " index cards",
    "+---",
    "+Done",
  ].join("\n");

  const where = locateDiffLines(diff, files);
  assert.deepStrictEqual(where, {
    4: { file: "m.plain", line: 1, written: "@@ -1,2 +1,2 @@" },
    5: { file: "m.plain", line: 2, written: "index cards" },
    6: { file: "m.plain", line: 3, written: "---" },
    7: { file: "m.plain", line: 4, written: "Done" },
  });
});

// conformance scenario duplicate-lines of plain:locate-changes
await test("duplicate-lines: consumes duplicate added lines sequentially", async () => {
  const { locateDiffLines } = await loadPlain();

  const files = [{ name: "m.plain", text: "Same\nSame" }];
  const where = locateDiffLines("+Same\n+Same", files);

  assert.deepStrictEqual(where, {
    0: { file: "m.plain", line: 1, written: "Same" },
    1: { file: "m.plain", line: 2, written: "Same" },
  });
});
