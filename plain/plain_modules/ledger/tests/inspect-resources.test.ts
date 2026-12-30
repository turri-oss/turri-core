// conformance tests of plain:inspect-resources
import assert from "node:assert/strict";
import test from "node:test";
import { loadPlain, withTempDir, writeFixture } from "./support/plain.ts";

// conformance scenario inclusive-limit of plain:inspect-resources
await test("inclusive-limit: collects links through target frid sorted by label and reports reached", async () => {
  const { collectLinkedResources, plainFileParser } = await loadPlain();

  await withTempDir("plain-resources-limit-", (dir) => {
    writeFixture(dir, "z.txt", "z");
    writeFixture(dir, "a.txt", "a");
    writeFixture(dir, "m.txt", "m");
    const entry = writeFixture(
      dir,
      "m.plain",
      [
        "***implementation reqs***",
        "",
        "- Use Node.",
        "",
        "***functional specs***",
        "",
        "# a",
        "",
        "Use [Z](z.txt).",
        "",
        "# b",
        "",
        "Use [A](a.txt).",
        "",
        "# c",
        "",
        "Use [M](m.txt).",
      ].join("\n"),
    );

    const [, tree] = plainFileParser(entry, [dir]);
    const collected: Array<{ text: string; target: string; sections: string[] }> = [];
    const reached = collectLinkedResources(tree, collected, null, false, "b");

    assert.strictEqual(reached, true);
    assert.deepStrictEqual(
      collected.map((item) => [item.text, item.target]),
      [
        ["A", "a.txt"],
        ["Z", "z.txt"],
      ],
    );
  });
});
