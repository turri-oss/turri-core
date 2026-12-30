// conformance tests of plain:track-links
import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { expectNamedError, loadPlain, requireDefined, withTempDir, writeFixture } from "./support/plain.ts";

// conformance scenario keep-target of plain:track-links
await test("keep-target: keeps exact ResourceOccurrence records in parsed source and ModuleTree", async () => {
  const { NON_FUNCTIONAL_REQUIREMENTS, functionalitiesOf, getFunctionalSpecs, plainFileParser, sectionOf, sharedPlainFileParse } = await loadPlain();

  await withTempDir("plain-links-keep-", (dir) => {
    writeFixture(dir, path.join("docs", "start.md"), "# Start\n");
    writeFixture(dir, path.join("docs", "api.md"), "# API\n");
    const entry = writeFixture(
      dir,
      "m.plain",
      [
        "***implementation reqs***",
        "",
        "- Read [Guide](docs/start.md).",
        "- Use Node.",
        "",
        "***functional specs***",
        "",
        "# go",
        "",
        "See [API](docs/api.md) then [Guide](docs/start.md).",
      ].join("\n"),
    );

    const parsed = sharedPlainFileParse("m", [dir]);
    const reqSection = requireDefined(sectionOf(parsed.plainSource, NON_FUNCTIONAL_REQUIREMENTS), "Expected parsed implementation reqs section");
    assert.strictEqual(reqSection.children.length, 2);
    const parsedBullet0 = requireDefined(reqSection.children[0], "Expected bullet 0");
    const parsedBullet1 = requireDefined(reqSection.children[1], "Expected bullet 1");
    assert.deepStrictEqual(parsedBullet0.linked_resources, [{ text: "Guide", target: "docs/start.md" }]);
    assert.strictEqual("linked_resources" in parsedBullet1, false);

    const parsedFuncs = functionalitiesOf(parsed.plainSource);
    assert.strictEqual(parsedFuncs.length, 1);
    const parsedGo = requireDefined(parsedFuncs[0], "Expected parsed functional spec go");
    assert.deepStrictEqual(parsedGo.linkedResources, [
      { text: "API", target: "docs/api.md" },
      { text: "Guide", target: "docs/start.md" },
    ]);

    const [, tree] = plainFileParser(entry, [dir]);
    const reqItems = tree[NON_FUNCTIONAL_REQUIREMENTS];
    assert.ok(Array.isArray(reqItems), "Expected implementation reqs array in ModuleTree");
    assert.strictEqual(reqItems.length, 2);
    const item0 = reqItems[0] as Record<string, unknown> | undefined;
    const item1 = reqItems[1] as Record<string, unknown> | undefined;
    assert.ok(item0 !== undefined && item1 !== undefined);
    assert.deepStrictEqual(item0["linked_resources"], [{ text: "Guide", target: "docs/start.md" }]);
    assert.strictEqual("linked_resources" in item1, false);

    const specs = getFunctionalSpecs(tree);
    assert.strictEqual(specs.length, 1);
    const go = requireDefined(specs[0], "Expected functional spec go in ModuleTree");
    assert.deepStrictEqual(go.linked_resources, [
      { text: "API", target: "docs/api.md" },
      { text: "Guide", target: "docs/start.md" },
    ]);
  });
});

// acceptance scenario missing-target of plain:track-links
await test("missing-target: lists numbered search folders in precedence order when target is missing", async () => {
  const { plainFileParser } = await loadPlain();

  await withTempDir("plain-links-missing-", (dir) => {
    const entryDir = path.join(dir, "entry");
    const extraDir = path.join(dir, "extra");
    const entry = writeFixture(
      entryDir,
      "m.plain",
      ["***implementation reqs***", "", "- Use Node.", "", "***functional specs***", "", "# go", "", "See [Doc](x.md)."].join("\n"),
    );
    writeFixture(extraDir, "placeholder.txt", "ok");

    const error = expectNamedError(() => plainFileParser(entry, [entryDir, extraDir]), "PlainSyntaxError");
    const expected = [
      "Plain syntax error: Link x.md does not exist. Linked resources are looked up relative to the following directories (highest to lowest precedence):",
      `  1. ${path.resolve(entryDir)}`,
      `  2. ${path.resolve(extraDir)}`,
    ].join("\n");
    assert.strictEqual(error.message, expected);
  });
});
