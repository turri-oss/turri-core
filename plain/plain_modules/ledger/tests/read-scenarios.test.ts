// conformance tests of plain:read-scenarios
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { expectNamedError, loadPlain, requireDefined, withTempDir, writeFixture } from "./support/plain.ts";

// conformance scenario source-resource-records of plain:read-scenarios
await test("source-resource-records: preserves literal links, blank lines, locations and resources", async () => {
  const { parseTestPlainFileSource } = await loadPlain();

  await withTempDir("plain-scenarios-resources-", (dir) => {
    writeFixture(dir, path.join("docs", "yes.txt"), "yes");
    writeFixture(dir, path.join("docs", "no.txt"), "no");
    const filePath = writeFixture(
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

    const text = readFileSync(filePath, "utf8");
    const parsed = parseTestPlainFileSource(text, "tests/m/examples.plain", [dir], {});

    assert.strictEqual(parsed.module, "m");
    assert.strictEqual(parsed.funcId, "go");
    assert.strictEqual(parsed.conformanceTests.length, 1);
    assert.strictEqual(parsed.acceptanceTests.length, 1);

    const ok = requireDefined(parsed.conformanceTests[0], "Expected ok");
    assert.strictEqual(ok.id, "ok");
    assert.strictEqual(ok.lineNumber, 6);
    assert.strictEqual(ok.text, "Read [Yes](docs/yes.txt).\n\n\nDone.");
    assert.deepStrictEqual(ok.linkedResources, [{ text: "Yes", target: "docs/yes.txt" }]);
    assert.deepStrictEqual(ok.codeVariables, []);

    const bad = requireDefined(parsed.acceptanceTests[0], "Expected bad");
    assert.strictEqual(bad.id, "bad");
    assert.strictEqual(bad.lineNumber, 12);
    assert.strictEqual(bad.text, "Reject [No](docs/no.txt).");
    assert.deepStrictEqual(bad.linkedResources, [{ text: "No", target: "docs/no.txt" }]);
    assert.deepStrictEqual(bad.codeVariables, []);
  });
});

// conformance scenario literal-heading of plain:read-scenarios
await test("literal-heading: keeps headings inside matching code fences literal", async () => {
  const { parseTestPlainFileSource } = await loadPlain();

  const source = ["---", "module: m", "func_id: go", "---", "***conformance tests***", "# ok", "```", "# raw", "```"].join("\n");

  const parsed = parseTestPlainFileSource(source, "tests/m/a.plain", [], {});
  assert.strictEqual(parsed.conformanceTests.length, 1);
  const ok = requireDefined(parsed.conformanceTests[0], "Expected ok");
  assert.strictEqual(ok.id, "ok");
  assert.strictEqual(ok.lineNumber, 6);
  assert.strictEqual(ok.text, "```\n# raw\n```");
});

// acceptance scenario invalid-heading of plain:read-scenarios
await test("invalid-heading: reports exact located error for invalid scenario-id", async () => {
  const { parseTestPlainFileSource } = await loadPlain();

  const source = ["---", "module: m", "func_id: go", "---", "***conformance tests***", "# Bad_ID", "Body"].join("\n");

  const error = expectNamedError(() => parseTestPlainFileSource(source, "tests/m/a.plain", [], {}), "PlainSyntaxError");
  assert.strictEqual(
    error.message,
    "Plain syntax error: Syntax error at line 6 in test plain file 'tests/m/a.plain': Invalid scenario-id (`Bad_ID`). A scenario-id is lowercase letters and digits, with single hyphens between them.",
  );
});

// acceptance scenario empty-first of plain:read-scenarios
await test("empty-first: reports empty conformance section at its heading line", async () => {
  const { parseTestPlainFileSource } = await loadPlain();

  const source = ["---", "module: m", "func_id: go", "---", "***conformance tests***", "***acceptance tests***", "# ok", "Body"].join("\n");

  const error = expectNamedError(() => parseTestPlainFileSource(source, "tests/m/a.plain", [], {}), "PlainSyntaxError");
  assert.ok(error.message.includes("line 5"), `Expected line 5 in ${error.message}`);
  assert.ok(error.message.includes("tests/m/a.plain"), `Expected file in ${error.message}`);
  assert.ok(error.message.includes("conformance tests"), `Expected conformance tests in ${error.message}`);
  assert.ok(error.message.includes("section has no scenarios. Leave out a section with none."), `Unexpected message: ${error.message}`);
});

// acceptance scenario empty-last of plain:read-scenarios
await test("empty-last: reports empty acceptance section at its heading line", async () => {
  const { parseTestPlainFileSource } = await loadPlain();

  const source = ["---", "module: m", "func_id: go", "---", "***conformance tests***", "# ok", "Body", "***acceptance tests***"].join("\n");

  const error = expectNamedError(() => parseTestPlainFileSource(source, "tests/m/a.plain", [], {}), "PlainSyntaxError");
  assert.ok(error.message.includes("line 8"), `Expected line 8 in ${error.message}`);
  assert.ok(error.message.includes("tests/m/a.plain"), `Expected file in ${error.message}`);
  assert.ok(error.message.includes("acceptance tests"), `Expected acceptance tests in ${error.message}`);
  assert.ok(error.message.includes("section has no scenarios. Leave out a section with none."), `Unexpected message: ${error.message}`);
});
