// conformance tests of plain:read-sections
import assert from "node:assert/strict";
import test from "node:test";
import { expectNamedError, loadPlain, requireDefined, withTempDir, writeFixture } from "./support/plain.ts";

// conformance scenario preserve-body of plain:read-sections
await test("preserve-body: keeps paragraph and bullet together under z and only Last under a", async () => {
  const { getFunctionalSpecs, plainFileParser } = await loadPlain();

  await withTempDir("plain-sections-preserve-", (dir) => {
    const entry = writeFixture(
      dir,
      "m.plain",
      ["***implementation reqs***", "", "- Use Node.", "", "***functional specs***", "", "# z", "", "First", "", "- More", "", "# a", "", "Last"].join("\n"),
    );

    const [, tree] = plainFileParser(entry, [dir]);
    const specs = getFunctionalSpecs(tree);
    assert.strictEqual(specs.length, 2);
    const z = requireDefined(specs[0], "Expected z");
    const a = requireDefined(specs[1], "Expected a");
    assert.strictEqual(z.id, "z");
    assert.strictEqual(z.markdown, "First\n\n- More");
    assert.strictEqual(a.id, "a");
    assert.strictEqual(a.markdown, "Last");
  });
});

// acceptance scenario unknown-heading of plain:read-sections
await test("unknown-heading: reports exact located error for invalid section heading", async () => {
  const { plainFileParser } = await loadPlain();

  await withTempDir("plain-sections-unknown-", (dir) => {
    const entry = writeFixture(dir, "broken.plain", "***definitions***\n\n***Nope:***\n");
    const error = expectNamedError(() => plainFileParser(entry, [dir]), "PlainSyntaxError");
    assert.strictEqual(
      error.message,
      "Plain syntax error: Syntax error at line 3 in module 'broken': Invalid section heading (`Nope:`). Allowed headings: definitions, implementation reqs, test reqs, functional specs",
    );
  });
});

// acceptance scenario obsolete-bullet of plain:read-sections
await test("obsolete-bullet: reports exact located error for bullet before first func-id", async () => {
  const { plainFileParser } = await loadPlain();

  await withTempDir("plain-sections-obsolete-", (dir) => {
    const entry = writeFixture(
      dir,
      "todo.plain",
      ["***implementation reqs***", "", "- A requirement.", "", "***functional specs***", "", "- A task can be added."].join("\n"),
    );

    const error = expectNamedError(() => plainFileParser(entry, [dir]), "PlainSyntaxError");
    assert.strictEqual(
      error.message,
      "Plain syntax error: Syntax error at line 7 in module 'todo': Content before the first `# <func-id>` heading in the functional specs section (`A task can be added.`). A functionality is a `# <func-id>` heading followed by its body; the previous syntax is not supported.",
    );
  });
});

// acceptance scenario original-heading-line of plain:read-sections
await test("original-heading-line: reports original one-based line number across frontmatter", async () => {
  const { plainFileParser } = await loadPlain();

  await withTempDir("plain-sections-line-", (dir) => {
    const entry = writeFixture(
      dir,
      "m.plain",
      ["---", "title: demo", "---", "***implementation reqs***", "", "- Use Node.", "", "***functional specs***", "", "# Bad_ID", "", "Body."].join("\n"),
    );

    const error = expectNamedError(() => plainFileParser(entry, [dir]), "PlainSyntaxError");
    assert.strictEqual(
      error.message,
      "Plain syntax error: Syntax error at line 10 in module 'm': Invalid func-id (`Bad_ID`). A func-id is lowercase letters and digits, with single hyphens between them.",
    );
  });
});
