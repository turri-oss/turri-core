// conformance tests of plain:inherit-modules
import assert from "node:assert/strict";
import test from "node:test";
import { expectNamedError, loadPlain, requireDefined, withTempDir, writeFixture } from "./support/plain.ts";

// conformance scenario exported-dependency of plain:inherit-modules
await test("exported-dependency: brings exported concept and its imported dependency without Hidden", async () => {
  const { DEFINITIONS, plainFileParser, sectionMarkdown } = await loadPlain();

  await withTempDir("plain-inherit-exported-dep-", (dir) => {
    writeFixture(dir, "common.plain", ["***definitions***", "", "- :Seed: is the starting grain."].join("\n"));
    const baseFile = writeFixture(
      dir,
      "b.plain",
      [
        "---",
        "imports: [common]",
        'exported_concepts: [":Fruit:"]',
        "---",
        "",
        "***definitions***",
        "",
        "- :Fruit: grows from :Seed:.",
        "- :Hidden: stays private.",
        "",
        "***implementation reqs***",
        "",
        "- Use Node.",
        "",
        "***functional specs***",
        "",
        "# grow",
        "",
        "Grow :Fruit: and :Hidden:.",
      ].join("\n"),
    );
    const childFile = writeFixture(
      dir,
      "child.plain",
      ["---", "base: b", "---", "", "***implementation reqs***", "", "- Use Node.", "", "***functional specs***", "", "# eat", "", "Eat :Fruit:."].join("\n"),
    );

    const [baseName] = plainFileParser(baseFile, [dir]);
    assert.strictEqual(baseName, "b");

    const [, childTree] = plainFileParser(childFile, [dir]);
    assert.deepStrictEqual(sectionMarkdown(childTree, DEFINITIONS), ["- :Seed: is the starting grain.", "- :Fruit: grows from :Seed:."]);
  });
});

// conformance scenario unlisted-grandparent of plain:inherit-modules
await test("unlisted-grandparent: inherits ancestor specs but omits unlisted grandparent exports", async () => {
  const { DEFINITIONS, getInheritedFunctionalSpecs, mementoForFunction, plainFileParser, sectionMarkdown } = await loadPlain();

  await withTempDir("plain-inherit-grandparent-", (dir) => {
    writeFixture(dir, "tpl.plain", "***definitions***\n\n- :Label: is a tag.\n");
    writeFixture(
      dir,
      "bottom.plain",
      [
        "---",
        'exported_concepts: [":Tally:"]',
        "---",
        "",
        "***definitions***",
        "",
        "- :Tally: is a running count.",
        "",
        "***implementation reqs***",
        "",
        "- Bottom req.",
        "",
        "***functional specs***",
        "",
        "# count",
        "",
        "Count :Tally:.",
      ].join("\n"),
    );
    writeFixture(
      dir,
      "middle.plain",
      ["---", "base: bottom", "---", "", "***implementation reqs***", "", "- Middle req.", "", "***functional specs***", "", "# sum", "", "Sum :Tally:."].join(
        "\n",
      ),
    );
    const topFile = writeFixture(
      dir,
      "top.plain",
      [
        "---",
        "base: middle",
        "imports: [tpl]",
        "---",
        "",
        "***implementation reqs***",
        "",
        "- Top req.",
        "",
        "***functional specs***",
        "",
        "# show",
        "",
        "Show :Label:.",
      ].join("\n"),
    );

    const [, tree] = plainFileParser(topFile, [dir]);
    const inherited = getInheritedFunctionalSpecs(tree);
    assert.deepStrictEqual(
      inherited.map((item) => [item.module, item.funcId]),
      [
        ["bottom", "count"],
        ["middle", "sum"],
      ],
    );
    assert.deepStrictEqual(sectionMarkdown(tree, DEFINITIONS), ["- :Label: is a tag."]);

    const [sections] = mementoForFunction(tree, "show");
    assert.deepStrictEqual(sections[DEFINITIONS], ["- :Label: is a tag."]);
  });
});

// conformance scenario repeat-ancestor of plain:inherit-modules
await test("repeat-ancestor: lists each ancestor spec once in ancestor-first order", async () => {
  const { getFunctionalSpecs, getInheritedFunctionalSpecs, plainFileParser } = await loadPlain();

  await withTempDir("plain-inherit-repeat-", (dir) => {
    writeFixture(
      dir,
      "bottom.plain",
      ["***implementation reqs***", "", "- Bottom req.", "", "***functional specs***", "", "# a", "", "Bottom body."].join("\n"),
    );
    writeFixture(
      dir,
      "middle.plain",
      ["---", "base: bottom", "---", "", "***implementation reqs***", "", "- Middle req.", "", "***functional specs***", "", "# a", "", "Middle body."].join(
        "\n",
      ),
    );
    const topFile = writeFixture(
      dir,
      "top.plain",
      [
        "---",
        "base: [bottom, middle]",
        "---",
        "",
        "***implementation reqs***",
        "",
        "- Top req.",
        "",
        "***functional specs***",
        "",
        "# a",
        "",
        "Top body.",
      ].join("\n"),
    );

    const [, tree] = plainFileParser(topFile, [dir]);
    const inherited = getInheritedFunctionalSpecs(tree);
    assert.deepStrictEqual(
      inherited.map((item) => [item.module, item.funcId, item.spec]),
      [
        ["bottom", "a", "Bottom body."],
        ["middle", "a", "Middle body."],
      ],
    );
    const local = getFunctionalSpecs(tree);
    assert.strictEqual(local.length, 1);
    const topA = requireDefined(local[0], "Expected local spec a");
    assert.strictEqual(topA.id, "a");
    assert.strictEqual(topA.markdown, "Top body.");
  });
});

// acceptance scenario forbidden-base-export of plain:inherit-modules
await test("forbidden-base-export: validates base exports even when child uses none", async () => {
  const { plainFileParser } = await loadPlain();

  await withTempDir("plain-inherit-forbidden-export-", (dir) => {
    writeFixture(
      dir,
      "parent.plain",
      [
        "---",
        'exported_concepts: [":Implementation:"]',
        "---",
        "",
        "***implementation reqs***",
        "",
        "- Parent req.",
        "",
        "***functional specs***",
        "",
        "# p",
        "",
        "Parent body.",
      ].join("\n"),
    );
    const childFile = writeFixture(
      dir,
      "child.plain",
      ["---", "base: parent", "---", "", "***implementation reqs***", "", "- Child req.", "", "***functional specs***", "", "# c", "", "Child body."].join(
        "\n",
      ),
    );

    const error = expectNamedError(() => plainFileParser(childFile, [dir]), "PlainSyntaxError");
    assert.strictEqual(
      error.message,
      "Plain syntax error: Module 'parent' cannot export default concept :Implementation:. Only user-defined concepts can be exported.",
    );
  });
});

// acceptance scenario missing-base of plain:inherit-modules
await test("missing-base: propagates exact ModuleDoesNotExistError for missing base", async () => {
  const { plainFileParser } = await loadPlain();

  await withTempDir("plain-inherit-missing-base-", (dir) => {
    const orphanFile = writeFixture(
      dir,
      "orphan.plain",
      ["---", "base: missing", "---", "", "***implementation reqs***", "", "- Use Node.", "", "***functional specs***", "", "# go", "", "Hello."].join("\n"),
    );

    const error = expectNamedError(() => plainFileParser(orphanFile, [dir]), "ModuleDoesNotExistError");
    assert.strictEqual(error.message, "Module does not exist (missing).");
  });
});

// acceptance scenario indirect-loop of plain:inherit-modules
await test("indirect-loop: reports circular base module for indirect cycle", async () => {
  const { plainFileParser } = await loadPlain();

  await withTempDir("plain-inherit-loop-", (dir) => {
    const mFile = writeFixture(
      dir,
      "m.plain",
      ["---", "base: n", "---", "", "***implementation reqs***", "", "- Use Node.", "", "***functional specs***", "", "# go", "", "M."].join("\n"),
    );
    writeFixture(
      dir,
      "n.plain",
      ["---", "base: m", "---", "", "***implementation reqs***", "", "- Use Node.", "", "***functional specs***", "", "# go", "", "N."].join("\n"),
    );

    const error = expectNamedError(() => plainFileParser(mFile, [dir]), "PlainSyntaxError");
    assert.strictEqual(error.message, "Plain syntax error: Circular base module detected: n.");
  });
});
