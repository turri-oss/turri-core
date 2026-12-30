// conformance tests of plain:import-templates
import assert from "node:assert/strict";
import test from "node:test";
import { loadPlain, requireDefined, withTempDir, writeFixture } from "./support/plain.ts";

// conformance scenario imported-items-only of plain:import-templates
await test("imported-items-only: attributes imported items to writing module and omits local items", async () => {
  const { DEFINITIONS, NON_FUNCTIONAL_REQUIREMENTS, TEST_REQUIREMENTS, sectionOf, sharedPlainFileParse } = await loadPlain();

  await withTempDir("plain-import-origins-", (dir) => {
    writeFixture(
      dir,
      "common.plain",
      [
        "***definitions***",
        "",
        "- :Common: is common.",
        "",
        "***implementation reqs***",
        "",
        "- Common impl.",
        "",
        "***test reqs***",
        "",
        "- Common test.",
      ].join("\n"),
    );
    writeFixture(
      dir,
      "shared.plain",
      [
        "---",
        "imports: [common]",
        "---",
        "",
        "***definitions***",
        "",
        "- :Shared: is shared.",
        "",
        "***implementation reqs***",
        "",
        "- Shared impl.",
        "",
        "***test reqs***",
        "",
        "- Shared test.",
      ].join("\n"),
    );
    writeFixture(
      dir,
      "main.plain",
      [
        "---",
        "imports: [shared]",
        "---",
        "",
        "***definitions***",
        "",
        "- :Main: is main.",
        "",
        "***implementation reqs***",
        "",
        "- Main impl.",
        "",
        "***test reqs***",
        "",
        "- Main test.",
        "",
        "***functional specs***",
        "",
        "# go",
        "",
        "Use :Common:, :Shared: and :Main:.",
      ].join("\n"),
    );

    const parsed = sharedPlainFileParse("main", [dir]);
    assert.strictEqual(parsed.importedFrom.size, 6);

    for (const heading of [DEFINITIONS, NON_FUNCTIONAL_REQUIREMENTS, TEST_REQUIREMENTS]) {
      const section = requireDefined(sectionOf(parsed.plainSource, heading), `Expected section ${heading}`);
      assert.strictEqual(section.children.length, 3);
      const commonItem = requireDefined(section.children[0], `Expected common item in ${heading}`);
      const sharedItem = requireDefined(section.children[1], `Expected shared item in ${heading}`);
      const mainItem = requireDefined(section.children[2], `Expected main item in ${heading}`);

      assert.strictEqual(parsed.importedFrom.get(commonItem), "common");
      assert.strictEqual(parsed.importedFrom.get(sharedItem), "shared");
      assert.strictEqual(parsed.importedFrom.has(mainItem), false);
    }
  });
});

// conformance scenario shared-import of plain:import-templates
await test("shared-import: deduplicates diamond import depth-first in directive order", async () => {
  const { NON_FUNCTIONAL_REQUIREMENTS, plainFileParser, sectionMarkdown } = await loadPlain();

  await withTempDir("plain-import-diamond-", (dir) => {
    writeFixture(dir, "common.plain", "***implementation reqs***\n\n- Common\n");
    writeFixture(dir, "left.plain", "---\nimports: [common]\n---\n\n***implementation reqs***\n\n- Left\n");
    writeFixture(dir, "right.plain", "---\nimports: [common]\n---\n\n***implementation reqs***\n\n- Right\n");
    const entry = writeFixture(
      dir,
      "main.plain",
      ["---", "imports: [left, right]", "---", "", "***implementation reqs***", "", "- Local", "", "***functional specs***", "", "# go", "", "Hello."].join(
        "\n",
      ),
    );

    const [, tree] = plainFileParser(entry, [dir]);
    assert.deepStrictEqual(sectionMarkdown(tree, NON_FUNCTIONAL_REQUIREMENTS), ["- Common", "- Left", "- Right", "- Local"]);
  });
});
