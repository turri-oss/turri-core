// conformance tests of project:check-plain-source
import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { withTempDir, writeFixture } from "./support/plain.ts";
import { loadProject } from "./support/project.ts";

// conformance scenario own-counts of project:check-plain-source
void test("own-counts: passes with only own spec open bound to tests/app/open.plain with 1 conformance and 0 acceptance", async () => {
  const { checkPlainFile } = await loadProject();
  await withTempDir("project-check-own-counts-", (dir) => {
    writeFixture(dir, "core.plain", "***implementation reqs***\n- Node\n\n***functional specs***\n# start\nStart.\n");
    const app = writeFixture(dir, "app.plain", "---\nbase: core\n---\n***implementation reqs***\n- Node\n\n***functional specs***\n# open\nOpen.\n");
    writeFixture(dir, "tests/app/open.plain", "---\nmodule: app\nfunc_id: open\n---\n***conformance tests***\n# works\nWorks.\n");

    const res = checkPlainFile(app);
    assert.strictEqual(res.ok, true);
    assert.strictEqual(res.moduleName, "app");
    assert.deepStrictEqual(res.baseModules, ["core"]);
    assert.deepStrictEqual(res.functionalSpecs, [
      {
        funcId: "open",
        testPlainFiles: ["tests/app/open.plain"],
        conformance: 1,
        acceptance: 0,
      },
    ]);
  });
});

// conformance scenario repeated-link-target of project:check-plain-source
void test("repeated-link-target: repeating a link label for the same target across spec and scenarios passes", async () => {
  const { checkPlainFile } = await loadProject();
  await withTempDir("project-check-repeated-link-", (dir) => {
    writeFixture(dir, "first.txt", "first\n");
    const hello = writeFixture(dir, "hello.plain", "***implementation reqs***\n- Node\n\n***functional specs***\n# greet\nSee [the example](first.txt).\n");
    writeFixture(
      dir,
      "tests/hello/cases.plain",
      [
        "---",
        "module: hello",
        "func_id: greet",
        "---",
        "***conformance tests***",
        "# prints",
        "Uses [the example](first.txt).",
        "",
        "***acceptance tests***",
        "# missing",
        "Uses [the example](first.txt).",
        "",
      ].join("\n"),
    );

    const res = checkPlainFile(hello);
    assert.strictEqual(res.ok, true);
    assert.strictEqual(res.problems, undefined);
    assert.deepStrictEqual(res.functionalSpecs, [
      {
        funcId: "greet",
        testPlainFiles: ["tests/hello/cases.plain"],
        conformance: 1,
        acceptance: 1,
      },
    ]);
  });
});

// acceptance scenario unknown-section-spelling of project:check-plain-source
void test("unknown-section-spelling: preserves exact unknown heading spelling with or without colon and gives no nextStep", async () => {
  const { checkPlainFile } = await loadProject();
  await withTempDir("project-check-unknown-heading-", (dir) => {
    const hello = writeFixture(dir, "hello.plain", "***definitions***\r\n\r\n***NoPe:***\r\n");

    const withColon = checkPlainFile(hello);
    assert.strictEqual(withColon.ok, false);
    assert.strictEqual(withColon.errorType, "PlainSyntaxError");
    assert.strictEqual(withColon.nextStep, undefined);
    assert.strictEqual(
      withColon.error,
      "Plain syntax error: Syntax error at line 3 in module 'hello': Invalid section heading (`NoPe:`). Allowed headings: definitions, implementation reqs, test reqs, functional specs",
    );

    writeFixture(dir, "hello.plain", "***definitions***\r\n\r\n***NoPe***\r\n");
    const withoutColon = checkPlainFile(hello);
    assert.strictEqual(withoutColon.ok, false);
    assert.strictEqual(withoutColon.errorType, "PlainSyntaxError");
    assert.strictEqual(withoutColon.nextStep, undefined);
    assert.strictEqual(
      withoutColon.error,
      "Plain syntax error: Syntax error at line 3 in module 'hello': Invalid section heading (`NoPe`). Allowed headings: definitions, implementation reqs, test reqs, functional specs",
    );
  });
});

// acceptance scenario obsolete-test-section of project:check-plain-source
void test("obsolete-test-section: reports forbidden conformance tests section with conversion nextStep", async () => {
  const { checkPlainFile } = await loadProject();
  await withTempDir("project-check-obsolete-test-", (dir) => {
    const hello = writeFixture(dir, "hello.plain", "***definitions***\n\n***conformance tests***\n");

    const res = checkPlainFile(hello);
    assert.strictEqual(res.ok, false);
    assert.strictEqual(res.errorType, "PlainSyntaxError");
    assert.strictEqual(
      res.error,
      "Plain syntax error: Syntax error at line 3 in module 'hello': The `conformance tests` section is not allowed in a module file; test scenarios live in test plain files.",
    );
    assert.strictEqual(
      res.nextStep,
      "hello.plain is in the old ***plain syntax. Ask turri to convert it: it goes one module at a time, proposing func-ids and test plain files, and asks you before writing anything.",
    );
  });
});

// acceptance scenario obsolete-functional-bullet of project:check-plain-source
void test("obsolete-functional-bullet: reports bullet before first func-id with basename in conversion nextStep", async () => {
  const { checkPlainFile } = await loadProject();
  await withTempDir("project-check-obsolete-bullet-", (dir) => {
    const hello = writeFixture(
      dir,
      "hello.plain",
      ["***implementation reqs***", "", "- Node.", "", "***functional specs***", "", "- A task can be added.", ""].join("\n"),
    );

    const absPath = path.resolve(hello);
    const res = checkPlainFile(absPath);
    assert.strictEqual(res.ok, false);
    assert.strictEqual(res.file, absPath);
    assert.strictEqual(res.errorType, "PlainSyntaxError");
    assert.strictEqual(
      res.error,
      "Plain syntax error: Syntax error at line 7 in module 'hello': Content before the first `# <func-id>` heading in the functional specs section (`A task can be added.`). A functionality is a `# <func-id>` heading followed by its body; the previous syntax is not supported.",
    );
    assert.strictEqual(
      res.nextStep,
      "hello.plain is in the old ***plain syntax. Ask turri to convert it: it goes one module at a time, proposing func-ids and test plain files, and asks you before writing anything.",
    );
  });
});

// acceptance scenario spec-and-acceptance-clash of project:check-plain-source
void test("spec-and-acceptance-clash: detects link label clash between functional spec and acceptance scenario", async () => {
  const { checkPlainFile } = await loadProject();
  await withTempDir("project-check-link-clash-", (dir) => {
    writeFixture(dir, "first.txt", "first\n");
    writeFixture(dir, "second.txt", "second\n");
    const hello = writeFixture(dir, "hello.plain", "***implementation reqs***\n- Node\n\n***functional specs***\n# greet\nSee [the example](first.txt).\n");
    writeFixture(
      dir,
      "tests/hello/cases.plain",
      ["---", "module: hello", "func_id: greet", "---", "***acceptance tests***", "# output", "See [the example](second.txt).", ""].join("\n"),
    );

    const res = checkPlainFile(hello);
    assert.strictEqual(res.ok, false);
    assert.strictEqual(res.errorType, "1 link text naming more than one file");
    assert.deepStrictEqual(res.problems, [
      "[the example] links first.txt and second.txt - one link text names one file in a module, its scenarios included: give each file a text of its own",
    ]);
  });
});

// acceptance scenario all-link-clashes of project:check-plain-source
void test("all-link-clashes: reports all three sorted link label clashes across sections and both scenario kinds", async () => {
  const { checkPlainFile } = await loadProject();
  await withTempDir("project-check-all-clashes-", (dir) => {
    writeFixture(dir, "a.txt", "a\n");
    writeFixture(dir, "b.txt", "b\n");
    writeFixture(dir, "c.txt", "c\n");
    const hello = writeFixture(
      dir,
      "hello.plain",
      [
        "***definitions***",
        "- :Thing: uses [zulu](c.txt).",
        "",
        "***implementation reqs***",
        "- Uses [beta](b.txt).",
        "",
        "***test reqs***",
        "- Uses [alpha](c.txt).",
        "",
        "***functional specs***",
        "# greet",
        "Greet :Thing: with [beta](a.txt).",
        "",
        "# wave",
        "Wave with [alpha](b.txt).",
        "",
      ].join("\n"),
    );
    writeFixture(
      dir,
      "tests/hello/cases.plain",
      [
        "---",
        "module: hello",
        "func_id: greet",
        "---",
        "***conformance tests***",
        "# prints",
        "Uses [zulu](a.txt) and [alpha](b.txt).",
        "",
        "***acceptance tests***",
        "# missing",
        "Uses [alpha](a.txt).",
        "",
      ].join("\n"),
    );

    const res = checkPlainFile(hello);
    assert.strictEqual(res.ok, false);
    assert.strictEqual(res.errorType, "3 link texts naming more than one file");
    const suffix = " - one link text names one file in a module, its scenarios included: give each file a text of its own";
    assert.deepStrictEqual(res.problems, [
      `[alpha] links a.txt and b.txt and c.txt${suffix}`,
      `[beta] links a.txt and b.txt${suffix}`,
      `[zulu] links a.txt and c.txt${suffix}`,
    ]);
  });
});
