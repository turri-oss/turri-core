// conformance tests of plain:read-directives
// conformance tests of plain:find-files
// conformance tests of plain:expand-source
// conformance tests of plain:render-markdown
// conformance tests of plain:read-sections
// conformance tests of plain:track-links
// conformance tests of plain:parse-module
import { spawnSync } from "node:child_process";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  mkdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { plain } from "./support.ts";

function makeTempDir(prefix: string): string {
  return realpathSync(mkdtempSync(path.join(tmpdir(), prefix)));
}

// conformance scenario single-import of plain:read-directives
test("read-directives: single-import", () => {
  const dir = makeTempDir("plain-read-directives-");
  try {
    writeFileSync(
      path.join(dir, "common.plain"),
      "***implementation reqs***\n- Common req.\n",
    );
    const entry = path.join(dir, "app.plain");
    writeFileSync(
      entry,
      "---\r\nimports: common\r\npriority: 3\r\n---\r\n\r\n***functional specs***\r\n\r\n# greet\r\n\r\nHello\r\n",
    );
    const [, plainSource] = plain.plainFileParser(
      entry,
      plain.resolveTemplateDirs(entry),
    );
    const impl = plainSource[plain.NON_FUNCTIONAL_REQUIREMENTS] as
      Array<{ markdown: string }> | undefined;
    assert.deepEqual(
      (impl ?? []).map((item) => item.markdown),
      ["- Common req."],
    );
    const specs = plain.getFunctionalSpecs(plainSource);
    assert.equal(specs.length, 1);
    assert.equal(specs[0]?.id, "greet");
    assert.equal(specs[0]?.markdown, "Hello");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// conformance scenario search-order of plain:find-files
test("find-files: search-order", () => {
  const dir = makeTempDir("plain-find-files-");
  try {
    const templateDir = path.join(dir, "template");
    const extrasDir = path.join(dir, "extras");
    mkdirSync(templateDir);
    mkdirSync(extrasDir);
    const entry = path.join(dir, "app.plain");
    writeFileSync(entry, "");
    const dirs = plain.resolveTemplateDirs(entry, [dir, extrasDir]);
    assert.equal(dirs[0], dir);
    assert.equal(dirs[1], templateDir);
    assert.equal(dirs[2], extrasDir);
    assert.equal(
      dirs.filter((d) => d === dir).length,
      1,
      `Expected entry folder once, got ${JSON.stringify(dirs)}`,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// conformance scenario extra-folder of plain:find-files
test("find-files: extra-folder", () => {
  const dir = makeTempDir("plain-find-files-extra-");
  try {
    const entryDir = path.join(dir, "entry");
    const extraDir = path.join(dir, "extra");
    mkdirSync(entryDir);
    mkdirSync(extraDir);
    writeFileSync(
      path.join(extraDir, "shared.plain"),
      "***definitions***\n- :Shared: is shared.\n",
    );
    const guidePath = path.join(extraDir, "guide.md");
    writeFileSync(guidePath, "# Guide\n");
    const entry = path.join(entryDir, "app.plain");
    writeFileSync(
      entry,
      "---\nimports: shared\n---\n***implementation reqs***\n- Use TS.\n\n***functional specs***\n\n# s\n\nUse :Shared:.\n",
    );
    const dirs = plain.resolveTemplateDirs(entry, [extraDir]);
    const [name] = plain.plainFileParser(entry, dirs);
    assert.equal(name, "app");
    assert.equal(plain.resourceFile("guide.md", dirs), guidePath);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// conformance scenario missing-resource of plain:find-files
test("find-files: missing-resource", () => {
  const dir = makeTempDir("plain-find-files-missing-");
  try {
    const entry = path.join(dir, "app.plain");
    writeFileSync(entry, "");
    const dirs = plain.resolveTemplateDirs(entry);
    assert.equal(plain.resourceFile("absent.md", dirs), null);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// acceptance scenario reserved-import of plain:find-files
test("find-files: reserved-import", () => {
  const dir = makeTempDir("plain-find-files-reserved-");
  try {
    const entryDir = path.join(dir, "entry");
    const extraDir = path.join(dir, "extra");
    mkdirSync(entryDir);
    mkdirSync(path.join(extraDir, "stdlib", "lang"), { recursive: true });
    const shadowPath = path.join(
      extraDir,
      "stdlib",
      "lang",
      "typescript.plain",
    );
    writeFileSync(shadowPath, "***implementation reqs***\n- Shadow.\n");
    const entry = path.join(entryDir, "app.plain");
    writeFileSync(
      entry,
      "---\nimports: stdlib/lang/typescript\n---\n***implementation reqs***\n- Use TS.\n\n***functional specs***\n\n# s\n\nBody.\n",
    );
    const dirs = plain.resolveTemplateDirs(entry, [extraDir]);
    assert.throws(
      () => plain.plainFileParser(entry, dirs),
      (err: unknown) => {
        assert.ok(err instanceof Error);
        assert.equal(
          err.message,
          `Plain syntax error: 'stdlib/lang/typescript' is a reserved name - modules under stdlib/ are turri's standard library - but ${shadowPath} is a module of that name. Rename it, or the folder it is in.`,
        );
        return true;
      },
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// conformance scenario include-argument of plain:expand-source
test("expand-source: include-argument", () => {
  const dir = makeTempDir("plain-expand-source-");
  try {
    writeFileSync(path.join(dir, "line.txt"), "Visit {{ city }}");
    const entry = path.join(dir, "app.plain");
    writeFileSync(
      entry,
      "***implementation reqs***\n- Use TS.\n\n***functional specs***\n\n# visit\n\n{% include 'line.txt', city: 'Oslo' %}\n",
    );
    const [, plainSource] = plain.plainFileParser(
      entry,
      plain.resolveTemplateDirs(entry),
    );
    const specs = plain.getFunctionalSpecs(plainSource);
    assert.equal(specs.length, 1);
    assert.equal(specs[0]?.markdown, "Visit Oslo");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// conformance scenario filtered-argument of plain:expand-source
test("expand-source: filtered-argument", () => {
  const dir = makeTempDir("plain-expand-source-filtered-");
  try {
    writeFileSync(
      path.join(dir, "line.txt"),
      "Visit {{ city | code_variable }}",
    );
    const entry = path.join(dir, "app.plain");
    writeFileSync(
      entry,
      "***implementation reqs***\n- Use TS.\n\n***functional specs***\n\n# visit\n\n{% include 'line.txt', city: 'Oslo' %}\n",
    );
    const [, plainSource] = plain.plainFileParser(
      entry,
      plain.resolveTemplateDirs(entry),
    );
    const specs = plain.getFunctionalSpecs(plainSource);
    assert.equal(specs.length, 1);
    assert.equal(specs[0]?.markdown, "Visit {{ city }}");
    assert.deepEqual(specs[0]?.code_variables, [
      { name: "city", value: "Oslo" },
    ]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// conformance scenario quiet-parse of plain:expand-source
test("expand-source: quiet-parse", () => {
  const dir = makeTempDir("plain-expand-source-quiet-");
  try {
    const entry = path.join(dir, "app.plain");
    writeFileSync(
      entry,
      "***implementation reqs***\n- Use TS.\n\n***functional specs***\n\n# s\n\nHello\n",
    );
    const plainEntry = pathToFileURL(
      path.resolve(process.cwd(), "src/plain/index.ts"),
    ).href;
    const script = `
      import * as plain from ${JSON.stringify(plainEntry)};
      const dirs = plain.resolveTemplateDirs(${JSON.stringify(entry)});
      plain.plainFileParser(${JSON.stringify(entry)}, dirs);
      plain.plainFileParser(${JSON.stringify(entry)}, dirs);
      process.stdout.write(JSON.stringify("done"));
    `;
    const res = spawnSync(
      process.execPath,
      ["--input-type=module", "-e", script],
      { encoding: "utf8" },
    );
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.stdout, '"done"');
    assert.equal(res.stderr, "");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// conformance scenario render-link of plain:render-markdown
test("render-markdown: render-link", () => {
  const dir = makeTempDir("plain-render-markdown-");
  try {
    writeFileSync(path.join(dir, "t"), "target");
    const entry = path.join(dir, "app.plain");
    writeFileSync(
      entry,
      "***implementation reqs***\n- [A](t)\n\n***functional specs***\n\n# s\n\nBody.\n",
    );
    const [, plainSource] = plain.plainFileParser(
      entry,
      plain.resolveTemplateDirs(entry),
    );
    const impl = plainSource[plain.NON_FUNCTIONAL_REQUIREMENTS] as
      Array<{ markdown: string }> | undefined;
    assert.equal(impl?.length, 1);
    assert.equal(impl?.[0]?.markdown, "- `[resource]A`");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// conformance scenario preserve-body of plain:read-sections
test("read-sections: preserve-body", () => {
  const dir = makeTempDir("plain-read-sections-");
  try {
    const entry = path.join(dir, "app.plain");
    writeFileSync(
      entry,
      "***implementation reqs***\n- Use TS.\n\n***functional specs***\n\n# z\n\nFirst\n\n- More\n\n# a\n\nLast\n",
    );
    const [, plainSource] = plain.plainFileParser(
      entry,
      plain.resolveTemplateDirs(entry),
    );
    const specs = plain.getFunctionalSpecs(plainSource);
    assert.deepEqual(
      specs.map((s) => ({ id: s.id, markdown: s.markdown })),
      [
        { id: "z", markdown: "First\n\n- More" },
        { id: "a", markdown: "Last" },
      ],
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// acceptance scenario original-heading-line of plain:read-sections
test("read-sections: original-heading-line", () => {
  const dir = makeTempDir("plain-read-sections-line-");
  try {
    const entry = path.join(dir, "m.plain");
    writeFileSync(
      entry,
      [
        "---",
        "priority: 1",
        "---",
        "***implementation reqs***",
        "",
        "- Use TS.",
        "",
        "***functional specs***",
        "",
        "# Bad_ID",
        "",
        "Body.",
      ].join("\n"),
    );
    assert.throws(
      () => plain.plainFileParser(entry, plain.resolveTemplateDirs(entry)),
      (err: unknown) => {
        assert.ok(err instanceof Error && err.name === "PlainSyntaxError");
        assert.equal(
          err.message,
          "Plain syntax error: Syntax error at line 10 in module 'm': Invalid func-id (`Bad_ID`). A func-id is lowercase letters and digits, with single hyphens between them.",
        );
        return true;
      },
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// acceptance scenario unknown-heading of plain:read-sections
test("read-sections: unknown-heading", () => {
  const dir = makeTempDir("plain-read-sections-unknown-");
  try {
    const entry = path.join(dir, "broken.plain");
    writeFileSync(entry, ["***definitions***", "", "***Nope:***"].join("\n"));
    assert.throws(
      () => plain.plainFileParser(entry, plain.resolveTemplateDirs(entry)),
      (err: unknown) => {
        assert.ok(err instanceof Error && err.name === "PlainSyntaxError");
        assert.equal(
          err.message,
          "Plain syntax error: Syntax error at line 3 in module 'broken': Invalid section heading (`Nope:`). Allowed headings: definitions, implementation reqs, test reqs, functional specs",
        );
        return true;
      },
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// acceptance scenario obsolete-bullet of plain:read-sections
test("read-sections: obsolete-bullet", () => {
  const dir = makeTempDir("plain-read-sections-obsolete-");
  try {
    const entry = path.join(dir, "todo.plain");
    writeFileSync(
      entry,
      [
        "***implementation reqs***",
        "",
        "- A requirement.",
        "",
        "***functional specs***",
        "",
        "- A task can be added.",
      ].join("\n"),
    );
    assert.throws(
      () => plain.plainFileParser(entry, plain.resolveTemplateDirs(entry)),
      (err: unknown) => {
        assert.ok(err instanceof Error && err.name === "PlainSyntaxError");
        assert.equal(
          err.message,
          "Plain syntax error: Syntax error at line 7 in module 'todo': Content before the first `# <func-id>` heading in the functional specs section (`A task can be added.`). A functionality is a `# <func-id>` heading followed by its body; the previous syntax is not supported.",
        );
        return true;
      },
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// conformance scenario keep-target of plain:track-links
test("track-links: keep-target", () => {
  const dir = makeTempDir("plain-track-links-");
  try {
    mkdirSync(path.join(dir, "docs"));
    writeFileSync(path.join(dir, "docs", "start.md"), "# Start\n");
    const entry = path.join(dir, "app.plain");
    writeFileSync(
      entry,
      "***implementation reqs***\n- Use TS.\n\n***functional specs***\n\n# s\n\nRead [Guide](docs/start.md).\n",
    );
    const [, plainSource] = plain.plainFileParser(
      entry,
      plain.resolveTemplateDirs(entry),
    );
    const specs = plain.getFunctionalSpecs(plainSource);
    assert.equal(specs.length, 1);
    assert.deepEqual(specs[0]?.linked_resources, [
      { text: "Guide", target: "docs/start.md" },
    ]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// acceptance scenario missing-target of plain:track-links
test("track-links: missing-target", () => {
  const dir = makeTempDir("plain-track-links-missing-");
  try {
    const entryDir = path.join(dir, "entry");
    const extraDir = path.join(dir, "extra");
    mkdirSync(entryDir);
    mkdirSync(extraDir);
    const entry = path.join(entryDir, "m.plain");
    writeFileSync(
      entry,
      "***implementation reqs***\n- Use TS.\n\n***functional specs***\n\n# s\n\nSee [Doc](x.md).\n",
    );
    assert.throws(
      () => plain.plainFileParser(entry, [entryDir, extraDir]),
      (err: unknown) => {
        assert.ok(err instanceof Error && err.name === "PlainSyntaxError");
        assert.ok(
          err.message.startsWith(
            "Plain syntax error: Link x.md does not exist.",
          ),
          err.message,
        );
        const idx1 = err.message.indexOf(`1. ${entryDir}`);
        const idx2 = err.message.indexOf(`2. ${extraDir}`);
        assert.ok(idx1 !== -1, `Expected 1. ${entryDir} in ${err.message}`);
        assert.ok(idx2 !== -1, `Expected 2. ${extraDir} in ${err.message}`);
        assert.ok(idx1 < idx2, "Expected entryDir before extraDir");
        return true;
      },
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// conformance scenario no-functionality of plain:parse-module
test("parse-module: no-functionality", () => {
  const dir = makeTempDir("plain-parse-module-");
  try {
    const entry = path.join(dir, "draft.plain");
    writeFileSync(entry, "***implementation reqs***\n- Use TypeScript.\n");
    const [name, plainSource, baseModules] = plain.plainFileParser(
      entry,
      plain.resolveTemplateDirs(entry),
      {
        allowNoFunctionalities: true,
      },
    );
    assert.equal(name, "draft");
    assert.deepEqual(plain.getFunctionalSpecs(plainSource), []);
    assert.deepEqual(baseModules, []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// conformance scenario entry-contract of plain:parse-module
test("parse-module: entry-contract", () => {
  const expectedRuntimeExports = [
    "ACCEPTANCE_TESTS",
    "ACCEPTANCE_TEST_HEADING",
    "ALLOWED_SECTION_HEADINGS",
    "BASE_DIRECTIVE",
    "BASE_FUNCTIONAL_SPECS",
    "CONFORMANCE_TESTS",
    "CONFORMANCE_TEST_HEADING",
    "DEFAULT_CONCEPTS",
    "DEFAULT_CONCEPT_DEFINITIONS",
    "DEFINITIONS",
    "DIFF_HEADER",
    "FUNCTIONAL_REQUIREMENTS",
    "FUNC_ID_KEY",
    "IMPORTS_DIRECTIVE",
    "MODULE_KEY",
    "NON_FUNCTIONAL_REQUIREMENTS",
    "OUTDATED_FUNCTIONALITY_SYNTAX_HINT",
    "PLAIN_SOURCE_FILE_EXTENSION",
    "RESOURCE_MARKER",
    "STDLIB_DIR",
    "STDLIB_KINDS",
    "TEST_PLAIN_FILES",
    "TEST_REQUIREMENTS",
    "attempt",
    "collectLinkedResources",
    "conceptBeingTyped",
    "conceptsOf",
    "definitionText",
    "describeStdlib",
    "discoverTestPlainFiles",
    "extractConceptsFromDefinition",
    "extractConceptsFromText",
    "findConcepts",
    "functionalitiesOf",
    "getFrids",
    "getFunctionalSpecs",
    "getInheritedFunctionalSpecs",
    "hasScenarios",
    "hasScheme",
    "highlightLine",
    "highlightLines",
    "isStack",
    "isStdlibModule",
    "iterateFunctionalSpecs",
    "keptForParse",
    "lineNumber",
    "linksIn",
    "loadFrontmatter",
    "locateDiffLines",
    "mementoForFunction",
    "modulePlainFile",
    "namesIn",
    "parseMarkdown",
    "parseTestPlainFileSource",
    "plainFileParser",
    "readModule",
    "readPlainSourceMetadata",
    "readTestPlainFileText",
    "renderToMarkdown",
    "renderTokens",
    "resolveTemplateDirs",
    "resourceFile",
    "roleOf",
    "sectionMarkdown",
    "sectionOf",
    "sharedPlainFileParse",
    "stdlibCatalogue",
    "stdlibTemplates",
    "testedFuncIds",
    "validateConcepts",
    "withParseCache",
  ].sort();
  const actual = new Set(Object.keys(plain));
  for (const name of expectedRuntimeExports) {
    assert.ok(actual.has(name), `Missing declared export: ${name}`);
  }
});

// conformance scenario ordinary-inheritance of plain:parse-module
test("parse-module: ordinary-inheritance", () => {
  const dir = makeTempDir("plain-parse-module-inherit-");
  try {
    writeFileSync(
      path.join(dir, "bottom.plain"),
      "***implementation reqs***\n- Use TS.\n\n***functional specs***\n\n# go\n\nbottom\n",
    );
    writeFileSync(
      path.join(dir, "middle.plain"),
      "---\nbase: bottom\n---\n***implementation reqs***\n- Use TS.\n\n***functional specs***\n\n# go\n\nmiddle\n",
    );
    const top = path.join(dir, "top.plain");
    writeFileSync(
      top,
      "---\nbase: middle\n---\n***implementation reqs***\n- Use TS.\n\n***functional specs***\n\n# go\n\ntop\n",
    );
    const [name, plainSource, baseModules] = plain.plainFileParser(
      top,
      plain.resolveTemplateDirs(top),
    );
    assert.equal(name, "top");
    assert.deepEqual(baseModules, ["middle"]);
    const local = plain.getFunctionalSpecs(plainSource);
    assert.deepEqual(
      local.map((s) => ({ id: s.id, markdown: s.markdown })),
      [{ id: "go", markdown: "top" }],
    );
    const inherited = plain.getInheritedFunctionalSpecs(plainSource);
    assert.deepEqual(
      inherited.map((s) => ({
        module: s.module,
        funcId: s.funcId,
        spec: s.spec,
      })),
      [
        { module: "bottom", funcId: "go", spec: "bottom" },
        { module: "middle", funcId: "go", spec: "middle" },
      ],
    );
    assert.equal(plainSource[plain.TEST_PLAIN_FILES], undefined);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
