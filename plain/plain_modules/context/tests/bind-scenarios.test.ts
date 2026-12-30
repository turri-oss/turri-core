// conformance tests of plain:bind-scenarios
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { expectNamedError, loadPlain, realPath, requireDefined, withTempDir, writeFixture } from "./support/plain.ts";

// conformance scenario merge-by-binding of plain:bind-scenarios
await test("merge-by-binding: merges multiple test files for one spec in sorted discovery order", async () => {
  const { CONFORMANCE_TESTS, TEST_PLAIN_FILES, getFunctionalSpecs, plainFileParser } = await loadPlain();

  await withTempDir("plain-bind-merge-", (dir) => {
    const entry = writeFixture(
      dir,
      "m.plain",
      ["***implementation reqs***", "", "- Use Node.", "", "***functional specs***", "", "# a", "", "Body."].join("\n"),
    );
    writeFixture(dir, path.join("tests", "m", "z.plain"), ["---", "module: m", "func_id: a", "---", "***conformance tests***", "# last", "Last."].join("\n"));
    writeFixture(dir, path.join("tests", "m", "a.plain"), ["---", "module: m", "func_id: a", "---", "***conformance tests***", "# first", "First."].join("\n"));

    const [, tree] = plainFileParser(entry, [dir], { testDir: path.join(dir, "tests") });
    const specA = requireDefined(getFunctionalSpecs(tree)[0], "Expected spec a");
    assert.deepStrictEqual(
      specA[CONFORMANCE_TESTS].map((s) => s.id),
      ["first", "last"],
    );
    assert.deepStrictEqual(tree[TEST_PLAIN_FILES], {
      "tests/m/a.plain": { module: "m", func_id: "a" },
      "tests/m/z.plain": { module: "m", func_id: "a" },
    });
  });
});

// conformance scenario disk-discovery of plain:bind-scenarios
await test("disk-discovery: discovers sorted files before sorted subfolders across ordered dirs", async () => {
  const { discoverTestPlainFiles } = await loadPlain();

  await withTempDir("plain-bind-discover-", (dir) => {
    const zPath = writeFixture(dir, path.join("tests", "m", "z.plain"), "");
    const aPath = writeFixture(dir, path.join("tests", "m", "a.plain"), "");
    const nestedPath = writeFixture(dir, path.join("tests", "m", "a", "first.plain"), "");
    writeFixture(dir, path.join("tests", "m", "skip.txt"), "");
    const otherPath = writeFixture(dir, path.join("other", "b.plain"), "");

    const found = discoverTestPlainFiles([path.join(dir, "tests", "m"), path.join(dir, "missing"), path.join(dir, "other")], dir);

    assert.strictEqual(found.length, 4);
    assert.deepStrictEqual(
      found.map(([, rel]) => rel),
      ["tests/m/a.plain", "tests/m/z.plain", "tests/m/a/first.plain", "other/b.plain"],
    );

    const expectedPaths = [aPath, zPath, nestedPath, otherPath];
    for (let i = 0; i < expectedPaths.length; i++) {
      const pair = requireDefined(found[i], `Expected pair ${i}`);
      const expectedPath = requireDefined(expectedPaths[i], `Expected path ${i}`);
      assert.strictEqual(path.isAbsolute(pair[0]), true);
      assert.strictEqual(realPath(pair[0]), realPath(expectedPath));
    }
  });
});

// conformance scenario bound-resource-records of plain:bind-scenarios
await test("bound-resource-records: binds scenario text and ResourceOccurrence records without lineNumber or variables", async () => {
  const { ACCEPTANCE_TESTS, CONFORMANCE_TESTS, getFunctionalSpecs, plainFileParser } = await loadPlain();

  await withTempDir("plain-bind-resources-", (dir) => {
    writeFixture(dir, path.join("docs", "yes.txt"), "yes");
    writeFixture(dir, path.join("docs", "no.txt"), "no");
    const entry = writeFixture(
      dir,
      "m.plain",
      ["***implementation reqs***", "", "- Use Node.", "", "***functional specs***", "", "# go", "", "Open."].join("\n"),
    );
    writeFixture(
      dir,
      path.join("tests", "m", "examples.plain"),
      [
        "---",
        "module: m",
        "func_id: go",
        "---",
        "***conformance tests***",
        "# ok",
        "Read [Yes](docs/yes.txt).",
        "",
        "",
        "Done.",
        "***acceptance tests***",
        "# bad",
        "Reject [No](docs/no.txt).",
      ].join("\n"),
    );

    const [, tree] = plainFileParser(entry, [dir], { testDir: path.join(dir, "tests") });
    const go = requireDefined(getFunctionalSpecs(tree)[0], "Expected go");
    assert.deepStrictEqual(go[CONFORMANCE_TESTS], [
      {
        id: "ok",
        text: "Read [Yes](docs/yes.txt).\n\n\nDone.",
        linked_resources: [{ text: "Yes", target: "docs/yes.txt" }],
      },
    ]);
    assert.deepStrictEqual(go[ACCEPTANCE_TESTS], [
      {
        id: "bad",
        text: "Reject [No](docs/no.txt).",
        linked_resources: [{ text: "No", target: "docs/no.txt" }],
      },
    ]);
    const conf = requireDefined(go[CONFORMANCE_TESTS][0], "Expected conf");
    const acc = requireDefined(go[ACCEPTANCE_TESTS][0], "Expected acc");
    assert.strictEqual("lineNumber" in conf, false);
    assert.strictEqual("code_variables" in conf, false);
    assert.strictEqual("lineNumber" in acc, false);
    assert.strictEqual("code_variables" in acc, false);
  });
});

// conformance scenario basename-outside-cwd of plain:bind-scenarios
await test("basename-outside-cwd: computes relative test file path from resolved entry folder", async () => {
  const { TEST_PLAIN_FILES, plainFileParser } = await loadPlain();

  await withTempDir("plain-bind-basename-", (dir) => {
    writeFixture(dir, "hello.plain", ["***implementation reqs***", "", "- Use Node.", "", "***functional specs***", "", "# greet", "", "Hello."].join("\n"));
    writeFixture(
      dir,
      path.join("examples", "hello", "greet.plain"),
      ["---", "module: hello", "func_id: greet", "---", "***conformance tests***", "# welcome", "Say hello."].join("\n"),
    );

    const [, tree] = plainFileParser("hello.plain", [dir], {
      testDir: path.join(dir, "examples"),
    });
    assert.deepStrictEqual(tree[TEST_PLAIN_FILES], {
      "examples/hello/greet.plain": { module: "hello", func_id: "greet" },
    });
  });
});

// conformance scenario empty-root of plain:bind-scenarios
await test("empty-root: returns an empty mapping object for an empty test root", async () => {
  const { TEST_PLAIN_FILES, plainFileParser } = await loadPlain();

  await withTempDir("plain-bind-empty-", (dir) => {
    const entry = writeFixture(
      dir,
      "m.plain",
      ["***implementation reqs***", "", "- Use Node.", "", "***functional specs***", "", "# go", "", "Hi."].join("\n"),
    );
    const testRoot = path.join(dir, "tests");
    mkdirSync(testRoot, { recursive: true });

    const [, tree] = plainFileParser(entry, [dir], { testDir: testRoot });
    assert.strictEqual(TEST_PLAIN_FILES in tree, true);
    assert.strictEqual(Array.isArray(tree[TEST_PLAIN_FILES]), false);
    assert.deepStrictEqual(tree[TEST_PLAIN_FILES], {});
  });
});

// conformance scenario inherited-tests of plain:bind-scenarios
await test("inherited-tests: binds base test scenarios to inherited spec only", async () => {
  const { ACCEPTANCE_TESTS, CONFORMANCE_TESTS, TEST_PLAIN_FILES, getFunctionalSpecs, getInheritedFunctionalSpecs, plainFileParser } = await loadPlain();

  await withTempDir("plain-bind-inherited-", (dir) => {
    writeFixture(dir, "b.plain", ["***implementation reqs***", "", "- Base req.", "", "***functional specs***", "", "# go", "", "Base go."].join("\n"));
    const entry = writeFixture(
      dir,
      "m.plain",
      ["---", "base: b", "---", "", "***implementation reqs***", "", "- Child req.", "", "***functional specs***", "", "# go", "", "Child go."].join("\n"),
    );
    writeFixture(
      dir,
      path.join("tests", "b", "other.plain"),
      ["---", "module: b", "func_id: go", "---", "***conformance tests***", "# ok", "Base ok.", "***acceptance tests***", "# bad", "Base bad."].join("\n"),
    );

    const [, tree] = plainFileParser(entry, [dir], { testDir: path.join(dir, "tests") });
    const localGo = requireDefined(getFunctionalSpecs(tree)[0], "Expected local go");
    assert.deepStrictEqual(localGo[CONFORMANCE_TESTS], []);
    assert.deepStrictEqual(localGo[ACCEPTANCE_TESTS], []);

    const inherited = getInheritedFunctionalSpecs(tree);
    assert.strictEqual(inherited.length, 1);
    const baseGo = requireDefined(inherited[0], "Expected inherited b:go");
    assert.strictEqual(baseGo.module, "b");
    assert.strictEqual(baseGo.funcId, "go");
    assert.deepStrictEqual(baseGo.conformanceTests, [{ id: "ok", text: "Base ok." }]);
    assert.deepStrictEqual(baseGo.acceptanceTests, [{ id: "bad", text: "Base bad." }]);

    assert.deepStrictEqual(tree[TEST_PLAIN_FILES], {
      "tests/b/other.plain": { module: "b", func_id: "go" },
    });
  });
});

// acceptance scenario duplicate-files of plain:bind-scenarios
await test("duplicate-files: reports duplicate scenario-id across files with both names and heading lines", async () => {
  const { plainFileParser } = await loadPlain();

  await withTempDir("plain-bind-dup-", (dir) => {
    const entry = writeFixture(
      dir,
      "m.plain",
      ["***implementation reqs***", "", "- Use Node.", "", "***functional specs***", "", "# go", "", "Hi."].join("\n"),
    );
    writeFixture(dir, path.join("tests", "m", "a.plain"), ["---", "module: m", "func_id: go", "---", "***conformance tests***", "# ok", "A."].join("\n"));
    writeFixture(dir, path.join("tests", "m", "z.plain"), ["---", "module: m", "func_id: go", "---", "", "***acceptance tests***", "# ok", "Z."].join("\n"));

    const error = expectNamedError(() => plainFileParser(entry, [dir], { testDir: path.join(dir, "tests") }), "PlainSyntaxError");
    assert.ok(error.message.includes("ok"), `Expected scenario id ok in ${error.message}`);
    assert.ok(error.message.includes("m:go"), `Expected m:go in ${error.message}`);
    assert.ok(error.message.includes("tests/m/z.plain"), `Expected z file in ${error.message}`);
    assert.ok(error.message.includes("line 7"), `Expected line 7 in ${error.message}`);
    assert.ok(error.message.includes("tests/m/a.plain"), `Expected a file in ${error.message}`);
    assert.ok(error.message.includes("line 6"), `Expected line 6 in ${error.message}`);
  });
});

// acceptance scenario stray-file of plain:bind-scenarios
await test("stray-file: rejects .plain file under test root missing module and func_id keys", async () => {
  const { plainFileParser } = await loadPlain();

  await withTempDir("plain-bind-stray-", (dir) => {
    const entry = writeFixture(
      dir,
      "m.plain",
      ["***implementation reqs***", "", "- Use Node.", "", "***functional specs***", "", "# go", "", "Hi."].join("\n"),
    );
    writeFixture(dir, path.join("tests", "m", "extra.plain"), "Notes\n");

    const error = expectNamedError(() => plainFileParser(entry, [dir], { testDir: path.join(dir, "tests") }), "PlainSyntaxError");
    assert.ok(error.message.includes("tests/m/extra.plain"), `Expected file name in ${error.message}`);
    assert.ok(error.message.includes("not a test plain file"), `Expected non-test diagnostic in ${error.message}`);
    assert.ok(error.message.includes("module:"), `Expected module: in ${error.message}`);
    assert.ok(error.message.includes("func_id:"), `Expected func_id: in ${error.message}`);
  });
});
