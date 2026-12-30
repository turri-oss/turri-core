// conformance tests of plain:highlight-source
import assert from "node:assert/strict";
import test from "node:test";
import { loadPlain, requireDefined } from "./support/plain.ts";

// conformance scenario semantic-spans of plain:highlight-source
await test("semantic-spans: assigns exact roles across frontmatter, section markers, headings, concepts and literals", async () => {
  const { highlightLines, roleOf } = await loadPlain();

  const lines = ["---", "module: demo", "func_id: add-task", "---", "***functional specs***", "# add-task", ":Plain: uses `ok`."];

  const highlighted = highlightLines(lines);
  assert.strictEqual(highlighted.length, lines.length);

  const pairs = (index: number): Array<[string, string | undefined]> =>
    requireDefined(highlighted[index], `Expected line ${index}`).map((token) => [token.text, roleOf(token.scopes)]);

  assert.deepStrictEqual(pairs(1), [
    ["module:", "keyword"],
    [" ", undefined],
    ["demo", "module"],
  ]);
  assert.deepStrictEqual(pairs(2), [
    ["func_id:", "keyword"],
    [" ", undefined],
    ["add-task", "id"],
  ]);
  assert.deepStrictEqual(pairs(4), [["***functional specs***", "section"]]);
  assert.deepStrictEqual(pairs(5), [["# add-task", "id"]]);
  assert.deepStrictEqual(pairs(6), [
    [":Plain:", "concept"],
    [" uses ", undefined],
    ["`ok`", "literal"],
    [".", undefined],
  ]);
});

// conformance scenario heading-role of plain:highlight-source
await test("heading-role: highlights valid id heading as one span with id role", async () => {
  const { highlightLine, roleOf } = await loadPlain();

  const { tokens } = highlightLine("# add-task");
  assert.strictEqual(tokens.length, 1);
  const only = requireDefined(tokens[0], "Expected single token");
  assert.strictEqual(only.text, "# add-task");
  assert.strictEqual(roleOf(only.scopes), "id");
});
