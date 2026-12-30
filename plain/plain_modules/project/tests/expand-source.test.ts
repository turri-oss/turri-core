// conformance tests of plain:expand-source
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { expectNamedError, loadPlain, plainEntryPath, requireDefined, withTempDir, writeFixture } from "./support/plain.ts";

function simpleModule(body: string, frontmatterLines: string[] = []): string {
  const fm = frontmatterLines.length > 0 ? ["---", ...frontmatterLines, "---", ""].join("\n") : "";
  return [fm + "***implementation reqs***", "", "- Use Node.", "", "***functional specs***", "", "# go", "", body].join("\n");
}

// conformance scenario filtered-argument of plain:expand-source
await test("filtered-argument: records code_variable from included argument", async () => {
  const { getFunctionalSpecs, plainFileParser } = await loadPlain();

  await withTempDir("plain-expand-filtered-", (dir) => {
    writeFixture(dir, "line.txt", "Visit {{ city | code_variable }}");
    const entry = writeFixture(dir, "m.plain", simpleModule("{% include 'line.txt', city: 'Oslo' %}"));

    const [, tree] = plainFileParser(entry, [dir]);
    const specs = getFunctionalSpecs(tree);
    assert.strictEqual(specs.length, 1);
    const go = requireDefined(specs[0], "Expected functional spec go");
    assert.strictEqual(go.markdown, "Visit {{ city }}");
    assert.deepStrictEqual(go.code_variables, [{ name: "city", value: "Oslo" }]);
  });
});

// conformance scenario first-argument-name of plain:expand-source
await test("first-argument-name: uses first named include argument as code variable name", async () => {
  const { getFunctionalSpecs, plainFileParser } = await loadPlain();

  await withTempDir("plain-expand-first-arg-", (dir) => {
    writeFixture(dir, "line.txt", "{{ city | code_variable }}");
    const entry = writeFixture(dir, "m.plain", simpleModule('{% include \'line.txt\', word: "hello", city: "Oslo" %}'));

    const [, tree] = plainFileParser(entry, [dir]);
    const go = requireDefined(getFunctionalSpecs(tree)[0], "Expected functional spec go");
    assert.strictEqual(go.markdown, "{{ word }}");
    assert.deepStrictEqual(go.code_variables, [{ name: "word", value: "Oslo" }]);
  });
});

// conformance scenario ignored-alias of plain:expand-source
await test("ignored-alias: ignores explicit code_variable filter alias", async () => {
  const { getFunctionalSpecs, plainFileParser } = await loadPlain();

  await withTempDir("plain-expand-alias-", (dir) => {
    writeFixture(dir, "line.txt", '{{ city | code_variable: "alias" }}');
    const entry = writeFixture(dir, "m.plain", simpleModule('{% include \'line.txt\', word: "hello", city: "Oslo" %}'));

    const [, tree] = plainFileParser(entry, [dir]);
    const go = requireDefined(getFunctionalSpecs(tree)[0], "Expected functional spec go");
    assert.strictEqual(go.markdown, "{{ word }}");
    assert.deepStrictEqual(go.code_variables, [{ name: "word", value: "Oslo" }]);
  });
});

// conformance scenario ignored-invalid-name of plain:expand-source
await test("ignored-invalid-name: ignores invalid explicit code_variable filter argument", async () => {
  const { getFunctionalSpecs, plainFileParser } = await loadPlain();

  await withTempDir("plain-expand-invalid-alias-", (dir) => {
    writeFixture(dir, "line.txt", '{{ city | code_variable: "123bad" }}');
    const entry = writeFixture(dir, "m.plain", simpleModule('{% include \'line.txt\', word: "hello", city: "Oslo" %}'));

    const [, tree] = plainFileParser(entry, [dir]);
    const go = requireDefined(getFunctionalSpecs(tree)[0], "Expected functional spec go");
    assert.strictEqual(go.markdown, "{{ word }}");
    assert.deepStrictEqual(go.code_variables, [{ name: "word", value: "Oslo" }]);
  });
});

// conformance scenario nested-invalid-name of plain:expand-source
await test("nested-invalid-name: restores enclosing include scope after nested include", async () => {
  const { getFunctionalSpecs, plainFileParser } = await loadPlain();

  await withTempDir("plain-expand-nested-", (dir) => {
    writeFixture(dir, "outer.txt", "{% include 'inner.txt', word: 'hello', city: 'Oslo' %} in {{ country | code_variable }}");
    writeFixture(dir, "inner.txt", "{{ city | code_variable: '123bad' }}");
    const entry = writeFixture(dir, "m.plain", simpleModule("{% include 'outer.txt', country: 'Norway' %}"));

    const [, tree] = plainFileParser(entry, [dir]);
    const go = requireDefined(getFunctionalSpecs(tree)[0], "Expected functional spec go");
    assert.strictEqual(go.markdown, "{{ word }} in {{ country }}");
    assert.deepStrictEqual(go.code_variables, [
      { name: "word", value: "Oslo" },
      { name: "country", value: "Norway" },
    ]);
  });
});

// conformance scenario discovery-without-placeholder of plain:expand-source
await test("discovery-without-placeholder: template discovery returns filtered value without placeholder", async () => {
  const { getFunctionalSpecs, plainFileParser } = await loadPlain();

  const variants = ["{{ city | code_variable }}", '{{ city | code_variable: "alias" }}', '{{ city | code_variable: "123bad" }}'];

  await withTempDir("plain-expand-discovery-", (dir) => {
    writeFixture(dir, "outer.txt", '{% include \'line.txt\', word: "hello", city: "Oslo" %}');
    const entry = writeFixture(
      dir,
      "m.plain",
      simpleModule("{% include 'outer.txt', country: 'Norway' %}", [
        `description: "{% capture check %}{% include 'outer.txt', country: 'Norway' %}{% endcapture %}{% unless check == 'Oslo' %}{% include 'missing.txt' %}{% endunless %}"`,
      ]),
    );

    for (const content of variants) {
      writeFixture(dir, "line.txt", content);
      const [, tree] = plainFileParser(entry, [dir]);
      const go = requireDefined(getFunctionalSpecs(tree)[0], "Expected functional spec go");
      assert.strictEqual(go.markdown, "{{ word }}");
      assert.deepStrictEqual(go.code_variables, [{ name: "word", value: "Oslo" }]);
    }
  });
});

// conformance scenario quiet-parse of plain:expand-source
await test("quiet-parse: parsing twice writes nothing to stdout or stderr", async () => {
  await withTempDir("plain-expand-quiet-", (dir) => {
    const entry = writeFixture(dir, "m.plain", simpleModule("Hello"));
    const script = writeFixture(
      dir,
      "run.mjs",
      [
        `import { plainFileParser } from ${JSON.stringify(pathToFileURL(plainEntryPath()).href)};`,
        `plainFileParser(${JSON.stringify(entry)}, [${JSON.stringify(dir)}]);`,
        `plainFileParser(${JSON.stringify(entry)}, [${JSON.stringify(dir)}]);`,
        `process.stdout.write(JSON.stringify("done"));`,
      ].join("\n"),
    );

    const run = spawnSync(process.execPath, [script], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    assert.strictEqual(run.status, 0, run.stderr);
    assert.strictEqual(run.stdout, '"done"');
    assert.strictEqual(run.stderr, "");
  });
});

// conformance scenario include-argument of plain:expand-source
await test("include-argument: renders included template with quoted string argument", async () => {
  const { getFunctionalSpecs, plainFileParser } = await loadPlain();

  await withTempDir("plain-expand-include-arg-", (dir) => {
    writeFixture(dir, "line.txt", "Visit {{ city }}");
    const entry = writeFixture(dir, "m.plain", simpleModule("{% include 'line.txt', city: 'Oslo' %}"));

    const [, tree] = plainFileParser(entry, [dir]);
    const go = requireDefined(getFunctionalSpecs(tree)[0], "Expected functional spec go");
    assert.strictEqual(go.markdown, "Visit Oslo");
  });
});

// conformance scenario permitted-character of plain:expand-source
await test("permitted-character: renders allowed value through prohibited_chars without code variables", async () => {
  const { getFunctionalSpecs, plainFileParser } = await loadPlain();

  await withTempDir("plain-expand-permitted-", (dir) => {
    writeFixture(dir, "bad.txt", "{{ x | prohibited_chars: '!' }}");
    const entry = writeFixture(dir, "m.plain", simpleModule("{% include 'bad.txt', x: 'ok' %}"));

    const [, tree] = plainFileParser(entry, [dir]);
    const go = requireDefined(getFunctionalSpecs(tree)[0], "Expected functional spec go");
    assert.strictEqual(go.markdown, "ok");
    assert.strictEqual(go.code_variables, undefined);
  });
});

// acceptance scenario prohibited-include-error of plain:expand-source
await test("prohibited-include-error: throws InvalidLiquidVariableName with exact message", async () => {
  const { plainFileParser } = await loadPlain();

  await withTempDir("plain-expand-prohibited-inc-", (dir) => {
    writeFixture(dir, "bad.txt", "{{ x | prohibited_chars: '!' }}");
    const entry = writeFixture(dir, "m.plain", simpleModule("{% include 'bad.txt', x: 'hi!' %}"));

    const error = expectNamedError(() => plainFileParser(entry, [dir]), "InvalidLiquidVariableName");
    assert.strictEqual(error.message, "'!' is not a valid character for variable 'x' (value: 'hi!').");
  });
});

// acceptance scenario include-errors of plain:expand-source
await test("include-errors: throws PlainSyntaxError for missing template, invalid args and undefined var", async () => {
  const { plainFileParser } = await loadPlain();

  await withTempDir("plain-expand-include-errors-", (dir) => {
    writeFixture(dir, "line.txt", "Hi {{ x }}");

    const missingEntry = writeFixture(dir, "missing.plain", simpleModule("{% include 'absent.txt' %}"));
    const missingErr = expectNamedError(() => plainFileParser(missingEntry, [dir]), "PlainSyntaxError");
    assert.strictEqual(missingErr.message, "Template not found: absent.txt");

    const badArgsEntry = writeFixture(dir, "badargs.plain", simpleModule("{% include 'line.txt', x: 12 %}"));
    const badArgsErr = expectNamedError(() => plainFileParser(badArgsEntry, [dir]), "PlainSyntaxError");
    assert.strictEqual(badArgsErr.message, "Invalid include tag arguments: 'line.txt', x: 12");

    const undefEntry = writeFixture(dir, "undef.plain", simpleModule("{{ missing_var }}"));
    const undefErr = expectNamedError(() => plainFileParser(undefEntry, [dir]), "PlainSyntaxError");
    assert.ok(undefErr.message.startsWith("Undefined liquid variable:"), `Unexpected prefix: ${undefErr.message}`);
    assert.ok(undefErr.message.includes("missing_var"), `Expected missing_var in ${undefErr.message}`);
  });
});

// acceptance scenario empty-filter-scope of plain:expand-source
await test("empty-filter-scope: rejects prohibited_chars and code_variable in include with no named args", async () => {
  const { plainFileParser } = await loadPlain();

  await withTempDir("plain-expand-empty-scope-", (dir) => {
    writeFixture(dir, "line.txt", "{{ 'ok' | prohibited_chars: '!' }}");
    const entry = writeFixture(dir, "m.plain", simpleModule("{% include 'line.txt' %}"));

    const prohibitedErr = expectNamedError(() => plainFileParser(entry, [dir]), "PlainSyntaxError");
    assert.strictEqual(prohibitedErr.message, "Invalid use of prohibited_chars filter!");

    writeFixture(dir, "line.txt", "{{ 'ok' | code_variable }}");
    const codeVarErr = expectNamedError(() => plainFileParser(entry, [dir]), "PlainSyntaxError");
    assert.strictEqual(codeVarErr.message, "Invalid use of code_variable filter!");
  });
});

// acceptance scenario prohibited-character of plain:expand-source
await test("prohibited-character: reports prohibited character, variable name and value", async () => {
  const { plainFileParser } = await loadPlain();

  await withTempDir("plain-expand-prohibited-char-", (dir) => {
    writeFixture(dir, "line.txt", '{{ city | prohibited_chars: "s" }}');
    const entry = writeFixture(dir, "m.plain", simpleModule("{% include 'line.txt', city: \"Oslo\" %}"));

    const error = expectNamedError(() => plainFileParser(entry, [dir]), "InvalidLiquidVariableName");
    assert.strictEqual(error.message, "'s' is not a valid character for variable 'city' (value: 'Oslo').");
  });
});

// acceptance scenario undefined-variable of plain:expand-source
await test("undefined-variable: reports undefined variable inside included template as PlainSyntaxError", async () => {
  const { plainFileParser } = await loadPlain();

  await withTempDir("plain-expand-undef-var-", (dir) => {
    writeFixture(dir, "line.txt", "{{ city | code_variable }}");
    const entry = writeFixture(dir, "m.plain", simpleModule("{% include 'line.txt', word: \"hello\" %}"));

    const error = expectNamedError(() => plainFileParser(entry, [dir]), "PlainSyntaxError");
    assert.ok(error.message.startsWith("Undefined liquid variable:"), `Unexpected message: ${error.message}`);
    assert.ok(error.message.includes("city"), `Expected city in ${error.message}`);
  });
});

// acceptance scenario filters-outside-include of plain:expand-source
await test("filters-outside-include: rejects code_variable and prohibited_chars outside include", async () => {
  const { plainFileParser } = await loadPlain();

  await withTempDir("plain-expand-outside-", (dir) => {
    const codeVarEntry = writeFixture(dir, "cv.plain", simpleModule('{{ "Oslo" | code_variable }}'));
    const cvErr = expectNamedError(() => plainFileParser(codeVarEntry, [dir]), "PlainSyntaxError");
    assert.strictEqual(cvErr.message, "Invalid use of code_variable filter!");

    const prohibitedEntry = writeFixture(dir, "pc.plain", simpleModule('{{ "Oslo" | prohibited_chars: "x" }}'));
    const pcErr = expectNamedError(() => plainFileParser(prohibitedEntry, [dir]), "PlainSyntaxError");
    assert.strictEqual(pcErr.message, "Invalid use of prohibited_chars filter!");
  });
});
