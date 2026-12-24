// conformance tests of plain:read-scenarios
// conformance tests of plain:bind-scenarios

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";

const plainEntryUrl = pathToFileURL(
  path.resolve(process.cwd(), "src/plain/index.ts"),
).href;

const {
  parseTestPlainFileSource,
  plainFileParser,
  getFunctionalSpecs,
  getInheritedFunctionalSpecs,
  TEST_PLAIN_FILES,
} = await import(plainEntryUrl);

function makeTempDir(prefix: string): string {
  return fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
}

function writeFile(filePath: string, content: string): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content, "utf8");
}

// conformance scenario literal-heading of plain:read-scenarios
test("conformance scenario literal-heading of plain:read-scenarios", () => {
  const source = [
    "---",
    "module: m",
    "func_id: go",
    "---",
    "***conformance tests***",
    "# ok",
    "```",
    "# raw",
    "```",
    "",
  ].join("\n");

  const parsed = parseTestPlainFileSource(source, "tests/m/a.plain", [], {});

  assert.strictEqual(parsed.module, "m");
  assert.strictEqual(parsed.funcId, "go");
  assert.deepStrictEqual(parsed.acceptanceTests, []);
  assert.strictEqual(parsed.conformanceTests.length, 1);
  assert.deepStrictEqual(parsed.conformanceTests[0], {
    id: "ok",
    lineNumber: 6,
    text: "```\n# raw\n```",
    linkedResources: [],
    codeVariables: [],
  });
});

// acceptance scenario invalid-heading of plain:read-scenarios
test("acceptance scenario invalid-heading of plain:read-scenarios", () => {
  const source = [
    "---",
    "module: m",
    "func_id: go",
    "---",
    "***conformance tests***",
    "# Bad_ID",
    "Body",
    "",
  ].join("\n");

  assert.throws(
    () => parseTestPlainFileSource(source, "tests/m/a.plain", [], {}),
    (err: unknown) => {
      assert.ok(err instanceof Error);
      assert.strictEqual(err.name, "PlainSyntaxError");
      assert.strictEqual(
        err.message,
        "Plain syntax error: Syntax error at line 6 in test plain file 'tests/m/a.plain': Invalid scenario-id (`Bad_ID`). A scenario-id is lowercase letters and digits, with single hyphens between them.",
      );
      return true;
    },
  );
});

// acceptance scenario empty-first of plain:read-scenarios
test("acceptance scenario empty-first of plain:read-scenarios", () => {
  const source = [
    "---",
    "module: m",
    "func_id: go",
    "---",
    "***conformance tests***",
    "***acceptance tests***",
    "# ok",
    "Body",
    "",
  ].join("\n");

  assert.throws(
    () => parseTestPlainFileSource(source, "tests/m/a.plain", [], {}),
    (err: unknown) => {
      assert.ok(err instanceof Error);
      assert.strictEqual(err.name, "PlainSyntaxError");
      assert.strictEqual(
        err.message,
        "Plain syntax error: Syntax error at line 5 in test plain file 'tests/m/a.plain': The `***conformance tests***` section has no scenarios. Leave out a section with none.",
      );
      return true;
    },
  );
});

// acceptance scenario empty-last of plain:read-scenarios
test("acceptance scenario empty-last of plain:read-scenarios", () => {
  const source = [
    "---",
    "module: m",
    "func_id: go",
    "---",
    "***conformance tests***",
    "# ok",
    "Body",
    "***acceptance tests***",
    "",
  ].join("\n");

  assert.throws(
    () => parseTestPlainFileSource(source, "tests/m/a.plain", [], {}),
    (err: unknown) => {
      assert.ok(err instanceof Error);
      assert.strictEqual(err.name, "PlainSyntaxError");
      assert.strictEqual(
        err.message,
        "Plain syntax error: Syntax error at line 8 in test plain file 'tests/m/a.plain': The `***acceptance tests***` section has no scenarios. Leave out a section with none.",
      );
      return true;
    },
  );
});

// conformance scenario merge-by-binding of plain:bind-scenarios
test("conformance scenario merge-by-binding of plain:bind-scenarios", () => {
  const tmpDir = makeTempDir("turri-bind-merge-");
  try {
    const mFile = path.join(tmpDir, "m.plain");
    const testRoot = path.join(tmpDir, "tests");
    writeFile(
      mFile,
      [
        "***implementation reqs***",
        "",
        "- Use TypeScript.",
        "",
        "***functional specs***",
        "",
        "# a",
        "",
        "Do a.",
        "",
      ].join("\n"),
    );
    writeFile(
      path.join(testRoot, "m", "z.plain"),
      [
        "---",
        "module: m",
        "func_id: a",
        "---",
        "***conformance tests***",
        "# last",
        "Last body.",
        "",
      ].join("\n"),
    );
    writeFile(
      path.join(testRoot, "m", "a.plain"),
      [
        "---",
        "module: m",
        "func_id: a",
        "---",
        "***conformance tests***",
        "# first",
        "First body.",
        "",
      ].join("\n"),
    );

    const [, tree] = plainFileParser(mFile, [tmpDir], { testDir: testRoot });
    const specs = getFunctionalSpecs(tree);

    assert.strictEqual(specs.length, 1);
    assert.deepStrictEqual(
      specs[0].conformance_tests.map((s: { id: string; text: string }) => ({
        id: s.id,
        text: s.text,
      })),
      [
        { id: "first", text: "First body." },
        { id: "last", text: "Last body." },
      ],
    );
    assert.deepStrictEqual(tree[TEST_PLAIN_FILES], {
      "tests/m/a.plain": { module: "m", func_id: "a" },
      "tests/m/z.plain": { module: "m", func_id: "a" },
    });
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// conformance scenario basename-outside-cwd of plain:bind-scenarios
test("conformance scenario basename-outside-cwd of plain:bind-scenarios", () => {
  const tmpDir = makeTempDir("turri-bind-basename-");
  try {
    const examplesDir = path.join(tmpDir, "examples");
    writeFile(
      path.join(tmpDir, "hello.plain"),
      [
        "***implementation reqs***",
        "",
        "- Use TypeScript.",
        "",
        "***functional specs***",
        "",
        "# greet",
        "",
        "Say hello.",
        "",
      ].join("\n"),
    );
    writeFile(
      path.join(examplesDir, "hello", "greet.plain"),
      [
        "---",
        "module: hello",
        "func_id: greet",
        "---",
        "***conformance tests***",
        "# welcome",
        "Welcome.",
        "",
      ].join("\n"),
    );

    const [, tree] = plainFileParser("hello.plain", [tmpDir], {
      testDir: examplesDir,
    });

    assert.deepStrictEqual(tree[TEST_PLAIN_FILES], {
      "examples/hello/greet.plain": { module: "hello", func_id: "greet" },
    });
    const specs = getFunctionalSpecs(tree);
    assert.deepStrictEqual(
      specs[0].conformance_tests.map((s: { id: string; text: string }) => ({
        id: s.id,
        text: s.text,
      })),
      [{ id: "welcome", text: "Welcome." }],
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// conformance scenario empty-root of plain:bind-scenarios
test("conformance scenario empty-root of plain:bind-scenarios", () => {
  const tmpDir = makeTempDir("turri-bind-empty-");
  try {
    const mFile = path.join(tmpDir, "m.plain");
    const testRoot = path.join(tmpDir, "tests");
    fs.mkdirSync(testRoot, { recursive: true });
    writeFile(
      mFile,
      [
        "***implementation reqs***",
        "",
        "- Use TypeScript.",
        "",
        "***functional specs***",
        "",
        "# go",
        "",
        "Go.",
        "",
      ].join("\n"),
    );

    const [, tree] = plainFileParser(mFile, [tmpDir], { testDir: testRoot });

    assert.strictEqual(TEST_PLAIN_FILES in tree, true);
    assert.strictEqual(Array.isArray(tree[TEST_PLAIN_FILES]), false);
    assert.deepStrictEqual(tree[TEST_PLAIN_FILES], {});
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// conformance scenario inherited-tests of plain:bind-scenarios
test("conformance scenario inherited-tests of plain:bind-scenarios", () => {
  const tmpDir = makeTempDir("turri-bind-inherited-");
  try {
    const testRoot = path.join(tmpDir, "tests");
    writeFile(
      path.join(tmpDir, "b.plain"),
      [
        "***implementation reqs***",
        "",
        "- Base impl.",
        "",
        "***functional specs***",
        "",
        "# go",
        "",
        "Base go.",
        "",
      ].join("\n"),
    );
    const mFile = path.join(tmpDir, "m.plain");
    writeFile(
      mFile,
      [
        "---",
        "base: [b]",
        "---",
        "",
        "***implementation reqs***",
        "",
        "- Child impl.",
        "",
        "***functional specs***",
        "",
        "# go",
        "",
        "Child go.",
        "",
      ].join("\n"),
    );
    writeFile(
      path.join(testRoot, "b", "other.plain"),
      [
        "---",
        "module: b",
        "func_id: go",
        "---",
        "***conformance tests***",
        "# ok",
        "Ok body.",
        "",
        "***acceptance tests***",
        "# bad",
        "Bad body.",
        "",
      ].join("\n"),
    );

    const [, tree] = plainFileParser(mFile, [tmpDir], { testDir: testRoot });
    const local = getFunctionalSpecs(tree);
    assert.strictEqual(local.length, 1);
    assert.deepStrictEqual(local[0].conformance_tests, []);
    assert.deepStrictEqual(local[0].acceptance_tests, []);

    const inherited = getInheritedFunctionalSpecs(tree);
    assert.deepStrictEqual(inherited, [
      {
        module: "b",
        funcId: "go",
        spec: "Base go.",
        conformanceTests: [{ id: "ok", text: "Ok body." }],
        acceptanceTests: [{ id: "bad", text: "Bad body." }],
      },
    ]);
    assert.deepStrictEqual(tree[TEST_PLAIN_FILES], {
      "tests/b/other.plain": { module: "b", func_id: "go" },
    });
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// acceptance scenario duplicate-files of plain:bind-scenarios
test("acceptance scenario duplicate-files of plain:bind-scenarios", () => {
  const tmpDir = makeTempDir("turri-bind-dup-");
  try {
    const mFile = path.join(tmpDir, "m.plain");
    const testRoot = path.join(tmpDir, "tests");
    writeFile(
      mFile,
      [
        "***implementation reqs***",
        "",
        "- Use TypeScript.",
        "",
        "***functional specs***",
        "",
        "# go",
        "",
        "Go.",
        "",
      ].join("\n"),
    );
    writeFile(
      path.join(testRoot, "m", "a.plain"),
      [
        "---",
        "module: m",
        "func_id: go",
        "---",
        "***conformance tests***",
        "# ok",
        "First.",
        "",
      ].join("\n"),
    );
    writeFile(
      path.join(testRoot, "m", "z.plain"),
      [
        "---",
        "module: m",
        "func_id: go",
        "---",
        "***acceptance tests***",
        "",
        "# ok",
        "Second.",
        "",
      ].join("\n"),
    );

    assert.throws(
      () => plainFileParser(mFile, [tmpDir], { testDir: testRoot }),
      (err: unknown) => {
        assert.ok(err instanceof Error);
        assert.strictEqual(err.name, "PlainSyntaxError");
        assert.strictEqual(
          err.message,
          "Plain syntax error: Syntax error at line 7 in test plain file 'tests/m/z.plain': Duplicate scenario-id `ok` for functionality 'm:go'; it is first used at line 6 in test plain file 'tests/m/a.plain'.",
        );
        return true;
      },
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// acceptance scenario stray-file of plain:bind-scenarios
test("acceptance scenario stray-file of plain:bind-scenarios", () => {
  const tmpDir = makeTempDir("turri-bind-stray-");
  try {
    const mFile = path.join(tmpDir, "m.plain");
    const testRoot = path.join(tmpDir, "tests");
    writeFile(
      mFile,
      [
        "***implementation reqs***",
        "",
        "- Use TypeScript.",
        "",
        "***functional specs***",
        "",
        "# go",
        "",
        "Go.",
        "",
      ].join("\n"),
    );
    writeFile(path.join(testRoot, "m", "extra.plain"), "Notes\n");

    assert.throws(
      () => plainFileParser(mFile, [tmpDir], { testDir: testRoot }),
      (err: unknown) => {
        assert.ok(err instanceof Error);
        assert.strictEqual(err.name, "PlainSyntaxError");
        assert.strictEqual(
          err.message,
          "Plain syntax error: File 'tests/m/extra.plain' is under a test folder but is not a test plain file: its frontmatter needs the keys `module:` and `func_id:`.",
        );
        return true;
      },
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
