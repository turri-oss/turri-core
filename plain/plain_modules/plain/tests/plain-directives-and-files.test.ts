// conformance tests of plain:read-directives
// conformance tests of plain:find-files
// conformance tests of plain:expand-source
// conformance tests of plain:render-markdown
// conformance tests of plain:read-sections
// conformance tests of plain:track-links

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";

const plainEntryUrl = pathToFileURL(
  path.resolve(process.cwd(), "src/plain/index.ts"),
).href;

const {
  readPlainSourceMetadata,
  plainFileParser,
  resolveTemplateDirs,
  resourceFile,
  parseMarkdown,
  renderToMarkdown,
  getFunctionalSpecs,
  DEFINITIONS,
} = await import(plainEntryUrl);

function makeTempDir(prefix: string): string {
  return fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
}

function writeFile(filePath: string, content: string): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content, "utf8");
}

// conformance scenario single-import of plain:read-directives
test("conformance scenario single-import of plain:read-directives", () => {
  const source =
    "---\r\nimports: common\r\npriority: 3\r\n---\r\n\r\nHello\r\n";
  const result = readPlainSourceMetadata(source);

  assert.deepStrictEqual(result.metadata.imports, ["common"]);
  assert.strictEqual(result.metadata.priority, 3);
  assert.strictEqual(result.content, "Hello");
});

// conformance scenario extra-folder of plain:find-files
test("conformance scenario extra-folder of plain:find-files", () => {
  const tmpDir = makeTempDir("turri-find-files-extra-");
  try {
    const entryDir = path.join(tmpDir, "entry");
    const extraDir = path.join(tmpDir, "extra");
    const entryFile = path.join(entryDir, "app.plain");
    const guideFile = path.join(extraDir, "guide.md");

    writeFile(
      path.join(extraDir, "shared.plain"),
      "***definitions***\n\n- :Shared: is a shared concept.\n",
    );
    writeFile(guideFile, "# Guide\n");
    writeFile(
      entryFile,
      [
        "---",
        "imports: [shared]",
        "---",
        "",
        "***implementation reqs***",
        "",
        "- Use TypeScript.",
        "",
        "***functional specs***",
        "",
        "# use-shared",
        "",
        "Use :Shared:.",
        "",
      ].join("\n"),
    );

    const templateDirs = resolveTemplateDirs(entryFile, [extraDir]);
    const [name, tree, bases] = plainFileParser(entryFile, templateDirs);

    assert.strictEqual(name, "app");
    assert.deepStrictEqual(bases, []);
    assert.deepStrictEqual(tree[DEFINITIONS], [
      { markdown: "- :Shared: is a shared concept." },
    ]);
    assert.deepStrictEqual(getFunctionalSpecs(tree), [
      {
        id: "use-shared",
        markdown: "Use :Shared:.",
        linked_resources: [],
        conformance_tests: [],
        acceptance_tests: [],
      },
    ]);
    assert.strictEqual(resourceFile("guide.md", templateDirs), guideFile);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// conformance scenario missing-resource of plain:find-files
test("conformance scenario missing-resource of plain:find-files", () => {
  const tmpDir = makeTempDir("turri-find-files-missing-");
  try {
    assert.strictEqual(resourceFile("absent.md", [tmpDir]), null);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// conformance scenario search-order of plain:find-files
test("conformance scenario search-order of plain:find-files", () => {
  const tmpDir = makeTempDir("turri-find-files-order-");
  try {
    const entryDir = path.join(tmpDir, "entry");
    const templateDir = path.join(entryDir, "template");
    const extrasDir = path.join(tmpDir, "extras");
    const entryFile = path.join(entryDir, "app.plain");

    fs.mkdirSync(templateDir, { recursive: true });
    fs.mkdirSync(extrasDir, { recursive: true });
    writeFile(entryFile, "");

    const dirs = resolveTemplateDirs(entryFile, [entryDir, extrasDir]);

    assert.deepStrictEqual(dirs.slice(0, 3), [
      entryDir,
      templateDir,
      extrasDir,
    ]);
    assert.strictEqual(dirs.filter((d: string) => d === entryDir).length, 1);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// acceptance scenario reserved-import of plain:find-files
test("acceptance scenario reserved-import of plain:find-files", () => {
  const tmpDir = makeTempDir("turri-find-files-reserved-");
  try {
    const entryDir = path.join(tmpDir, "entry");
    const extraDir = path.join(tmpDir, "extra");
    const entryFile = path.join(entryDir, "app.plain");
    const shadowFile = path.join(
      extraDir,
      "stdlib",
      "lang",
      "typescript.plain",
    );

    writeFile(
      shadowFile,
      "***implementation reqs***\n\n- Shadowed implementation.\n",
    );
    writeFile(
      entryFile,
      [
        "---",
        "imports: [stdlib/lang/typescript]",
        "---",
        "",
        "***functional specs***",
        "",
        "# go",
        "",
        "Do it.",
        "",
      ].join("\n"),
    );

    const templateDirs = resolveTemplateDirs(entryFile, [extraDir]);
    const expected = `Plain syntax error: 'stdlib/lang/typescript' is a reserved name - modules under stdlib/ are turri's standard library - but ${shadowFile} is a module of that name. Rename it, or the folder it is in.`;

    assert.throws(
      () => plainFileParser(entryFile, templateDirs),
      (err: unknown) => {
        assert.ok(err instanceof Error);
        assert.strictEqual(err.name, "PlainSyntaxError");
        assert.strictEqual(err.message, expected);
        return true;
      },
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// conformance scenario filtered-argument of plain:expand-source
test("conformance scenario filtered-argument of plain:expand-source", () => {
  const tmpDir = makeTempDir("turri-expand-filtered-");
  try {
    const entryFile = path.join(tmpDir, "app.plain");
    writeFile(
      path.join(tmpDir, "line.txt"),
      "Visit {{ city | code_variable }}",
    );
    writeFile(
      entryFile,
      [
        "***implementation reqs***",
        "",
        "- Use TypeScript.",
        "",
        "***functional specs***",
        "",
        "# visit",
        "",
        "{% include 'line.txt', city: 'Oslo' %}",
        "",
      ].join("\n"),
    );

    const [, tree] = plainFileParser(entryFile, [tmpDir]);
    const specs = getFunctionalSpecs(tree);

    assert.strictEqual(specs.length, 1);
    assert.strictEqual(specs[0].id, "visit");
    assert.strictEqual(specs[0].markdown, "Visit {{ city }}");
    assert.deepStrictEqual(specs[0].code_variables, [
      { name: "city", value: "Oslo" },
    ]);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// conformance scenario quiet-parse of plain:expand-source
test("conformance scenario quiet-parse of plain:expand-source", () => {
  const tmpDir = makeTempDir("turri-expand-quiet-");
  try {
    const entryFile = path.join(tmpDir, "app.plain");
    writeFile(
      entryFile,
      [
        "***implementation reqs***",
        "",
        "- Use TypeScript.",
        "",
        "***functional specs***",
        "",
        "# greet",
        "",
        "Hello",
        "",
      ].join("\n"),
    );

    const script = [
      `const { plainFileParser } = await import(${JSON.stringify(plainEntryUrl)});`,
      `plainFileParser(${JSON.stringify(entryFile)}, [${JSON.stringify(tmpDir)}]);`,
      `plainFileParser(${JSON.stringify(entryFile)}, [${JSON.stringify(tmpDir)}]);`,
      `process.stdout.write(JSON.stringify("done"));`,
    ].join("\n");

    const run = spawnSync(
      process.execPath,
      ["--input-type=module", "-e", script],
      {
        cwd: process.cwd(),
        encoding: "utf8",
      },
    );

    assert.strictEqual(run.status, 0);
    assert.strictEqual(run.stdout, '"done"');
    assert.strictEqual(run.stderr, "");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// conformance scenario include-argument of plain:expand-source
test("conformance scenario include-argument of plain:expand-source", () => {
  const tmpDir = makeTempDir("turri-expand-include-");
  try {
    const entryFile = path.join(tmpDir, "app.plain");
    writeFile(path.join(tmpDir, "line.txt"), "Visit {{ city }}");
    writeFile(
      entryFile,
      [
        "***implementation reqs***",
        "",
        "- Use TypeScript.",
        "",
        "***functional specs***",
        "",
        "# visit",
        "",
        "{% include 'line.txt', city: 'Oslo' %}",
        "",
      ].join("\n"),
    );

    const [, tree] = plainFileParser(entryFile, [tmpDir]);
    const specs = getFunctionalSpecs(tree);

    assert.strictEqual(specs.length, 1);
    assert.strictEqual(specs[0].id, "visit");
    assert.strictEqual(specs[0].markdown, "Visit Oslo");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// conformance scenario render-link of plain:render-markdown
test("conformance scenario render-link of plain:render-markdown", () => {
  const doc = parseMarkdown("- [A](t)");
  const rendered = renderToMarkdown(doc);
  assert.strictEqual(rendered, "- `[resource]A`");
});

// conformance scenario preserve-body of plain:read-sections
test("conformance scenario preserve-body of plain:read-sections", () => {
  const tmpDir = makeTempDir("turri-read-sections-preserve-");
  try {
    const entryFile = path.join(tmpDir, "app.plain");
    writeFile(
      entryFile,
      [
        "***implementation reqs***",
        "",
        "- Use TypeScript.",
        "",
        "***functional specs***",
        "",
        "# z",
        "",
        "First",
        "",
        "- More",
        "",
        "# a",
        "",
        "Last",
        "",
      ].join("\n"),
    );

    const [, tree] = plainFileParser(entryFile, [tmpDir]);
    const specs = getFunctionalSpecs(tree);

    assert.deepStrictEqual(
      specs.map((s: { id: string; markdown: string }) => ({
        id: s.id,
        markdown: s.markdown,
      })),
      [
        { id: "z", markdown: "First\n\n- More" },
        { id: "a", markdown: "Last" },
      ],
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// acceptance scenario unknown-heading of plain:read-sections
test("acceptance scenario unknown-heading of plain:read-sections", () => {
  const tmpDir = makeTempDir("turri-read-sections-unknown-");
  try {
    const entryFile = path.join(tmpDir, "broken.plain");
    writeFile(entryFile, "***definitions***\n\n***Nope:***\n");

    assert.throws(
      () => plainFileParser(entryFile, [tmpDir]),
      (err: unknown) => {
        assert.ok(err instanceof Error);
        assert.strictEqual(err.name, "PlainSyntaxError");
        assert.strictEqual(
          err.message,
          "Plain syntax error: Syntax error at line 3 in module 'broken': Invalid section heading (`Nope:`). Allowed headings: definitions, implementation reqs, test reqs, functional specs",
        );
        return true;
      },
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// acceptance scenario obsolete-bullet of plain:read-sections
test("acceptance scenario obsolete-bullet of plain:read-sections", () => {
  const tmpDir = makeTempDir("turri-read-sections-obsolete-");
  try {
    const entryFile = path.join(tmpDir, "todo.plain");
    writeFile(
      entryFile,
      [
        "***implementation reqs***",
        "",
        "- A requirement.",
        "",
        "***functional specs***",
        "",
        "- A task can be added.",
        "",
      ].join("\n"),
    );

    assert.throws(
      () => plainFileParser(entryFile, [tmpDir]),
      (err: unknown) => {
        assert.ok(err instanceof Error);
        assert.strictEqual(err.name, "PlainSyntaxError");
        assert.strictEqual(
          err.message,
          "Plain syntax error: Syntax error at line 7 in module 'todo': Content before the first `# <func-id>` heading in the functional specs section (`A task can be added.`). A functionality is a `# <func-id>` heading followed by its body; the previous syntax is not supported.",
        );
        return true;
      },
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// acceptance scenario original-heading-line of plain:read-sections
test("acceptance scenario original-heading-line of plain:read-sections", () => {
  const tmpDir = makeTempDir("turri-read-sections-line-");
  try {
    const entryFile = path.join(tmpDir, "m.plain");
    writeFile(
      entryFile,
      [
        "---",
        "imports: []",
        "---",
        "***implementation reqs***",
        "",
        "- Use TypeScript.",
        "",
        "***functional specs***",
        "",
        "# Bad_ID",
        "",
        "Body.",
        "",
      ].join("\n"),
    );

    assert.throws(
      () => plainFileParser(entryFile, [tmpDir]),
      (err: unknown) => {
        assert.ok(err instanceof Error);
        assert.strictEqual(err.name, "PlainSyntaxError");
        assert.strictEqual(
          err.message,
          "Plain syntax error: Syntax error at line 10 in module 'm': Invalid func-id (`Bad_ID`). A func-id is lowercase letters and digits, with single hyphens between them.",
        );
        return true;
      },
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// conformance scenario keep-target of plain:track-links
test("conformance scenario keep-target of plain:track-links", () => {
  const tmpDir = makeTempDir("turri-track-links-keep-");
  try {
    const entryFile = path.join(tmpDir, "app.plain");
    writeFile(path.join(tmpDir, "docs", "start.md"), "# Start\n");
    writeFile(
      entryFile,
      [
        "***implementation reqs***",
        "",
        "- Use TypeScript.",
        "",
        "***functional specs***",
        "",
        "# docs",
        "",
        "Read [Guide](docs/start.md).",
        "",
      ].join("\n"),
    );

    const [, tree] = plainFileParser(entryFile, [tmpDir]);
    const specs = getFunctionalSpecs(tree);

    assert.strictEqual(specs.length, 1);
    assert.deepStrictEqual(specs[0].linked_resources, [
      { text: "Guide", target: "docs/start.md" },
    ]);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// acceptance scenario missing-target of plain:track-links
test("acceptance scenario missing-target of plain:track-links", () => {
  const tmpDir = makeTempDir("turri-track-links-missing-");
  try {
    const entryDir = path.join(tmpDir, "entry");
    const extraDir = path.join(tmpDir, "extra");
    const entryFile = path.join(entryDir, "app.plain");

    fs.mkdirSync(extraDir, { recursive: true });
    writeFile(
      entryFile,
      [
        "***implementation reqs***",
        "",
        "- Use TypeScript.",
        "",
        "***functional specs***",
        "",
        "# docs",
        "",
        "See [Doc](x.md).",
        "",
      ].join("\n"),
    );

    const expected = [
      "Plain syntax error: Link x.md does not exist. Linked resources are looked up relative to the following directories (highest to lowest precedence):",
      `  1. ${entryDir}`,
      `  2. ${extraDir}`,
    ].join("\n");

    assert.throws(
      () => plainFileParser(entryFile, [entryDir, extraDir]),
      (err: unknown) => {
        assert.ok(err instanceof Error);
        assert.strictEqual(err.name, "PlainSyntaxError");
        assert.strictEqual(err.message, expected);
        return true;
      },
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
