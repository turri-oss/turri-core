// conformance tests of plain:select-context
import assert from "node:assert/strict";
import test from "node:test";
import { loadPlain, withTempDir, writeFixture } from "./support/plain.ts";

// conformance scenario prefix of plain:select-context
await test("prefix: returns functional specs through selected id and null variables", async () => {
  const { FUNCTIONAL_REQUIREMENTS, mementoForFunction, plainFileParser } = await loadPlain();

  await withTempDir("plain-select-prefix-", (dir) => {
    const entry = writeFixture(
      dir,
      "m.plain",
      ["***implementation reqs***", "", "- Use Node.", "", "***functional specs***", "", "# a", "", "One", "", "# b", "", "Two", "", "# c", "", "Three"].join(
        "\n",
      ),
    );

    const [, tree] = plainFileParser(entry, [dir]);
    const [sections, variables] = mementoForFunction(tree, "b");
    assert.deepStrictEqual(sections[FUNCTIONAL_REQUIREMENTS], ["One", "Two"]);
    assert.strictEqual(variables, null);
  });
});
