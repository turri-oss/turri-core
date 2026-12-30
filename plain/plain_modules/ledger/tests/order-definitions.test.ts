// conformance tests of plain:order-definitions
import assert from "node:assert/strict";
import test from "node:test";
import { expectNamedError, loadPlain, withTempDir, writeFixture } from "./support/plain.ts";

// conformance scenario nested-reference of plain:order-definitions
await test("nested-reference: orders referenced definition before dependant even from nested bullet", async () => {
  const { DEFINITIONS, plainFileParser, sectionMarkdown } = await loadPlain();

  await withTempDir("plain-order-nested-", (dir) => {
    const entry = writeFixture(
      dir,
      "m.plain",
      [
        "***definitions***",
        "",
        "- :B: is a container.",
        "  - Holds :A:.",
        "- :A: is an item.",
        "",
        "***implementation reqs***",
        "",
        "- Use Node.",
        "",
        "***functional specs***",
        "",
        "# go",
        "",
        "Use :B:.",
      ].join("\n"),
    );

    const [, tree] = plainFileParser(entry, [dir]);
    const defs = sectionMarkdown(tree, DEFINITIONS);
    assert.strictEqual(defs.length, 2);
    assert.ok((defs[0] ?? "").startsWith("- :A:"), `Expected :A: first, got ${defs[0]}`);
    assert.ok((defs[1] ?? "").startsWith("- :B:"), `Expected :B: second, got ${defs[1]}`);
  });
});

// acceptance scenario closed-cycle of plain:order-definitions
await test("closed-cycle: reports exact cycle count, path and original bullets", async () => {
  const { plainFileParser } = await loadPlain();

  await withTempDir("plain-order-cycle-", (dir) => {
    const entry = writeFixture(
      dir,
      "m.plain",
      [
        "***definitions***",
        "",
        "- :Plain: uses :Directives:.",
        "- :Directives: uses :Plain:.",
        "",
        "***implementation reqs***",
        "",
        "- Use Node.",
        "",
        "***functional specs***",
        "",
        "# go",
        "",
        "Use :Plain:.",
      ].join("\n"),
    );

    const error = expectNamedError(() => plainFileParser(entry, [dir]), "PlainSyntaxError");
    const expected = [
      "Plain syntax error: Found 1 cycle(s) in concept definitions. Cycles are not allowed.",
      "",
      "Cycle 1: :Plain: -> :Directives: -> :Plain:",
      "- :Plain: uses :Directives:.",
      "- :Directives: uses :Plain:.",
    ].join("\n");
    assert.strictEqual(error.message, expected);
  });
});
