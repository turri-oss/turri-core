// conformance tests of plain:recognise-concepts
// conformance tests of plain:order-definitions
// conformance tests of plain:import-templates
// conformance tests of plain:inherit-modules
// conformance tests of plain:parse-module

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

const plainModule = await import(plainEntryUrl);

const {
  definitionText,
  conceptBeingTyped,
  findConcepts,
  plainFileParser,
  sharedPlainFileParse,
  sectionOf,
  getFunctionalSpecs,
  getInheritedFunctionalSpecs,
  mementoForFunction,
  DEFINITIONS,
  NON_FUNCTIONAL_REQUIREMENTS,
  TEST_REQUIREMENTS,
  TEST_PLAIN_FILES,
} = plainModule;

function makeTempDir(prefix: string): string {
  return fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
}

function writeFile(filePath: string, content: string): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content, "utf8");
}

// conformance scenario definition-body of plain:recognise-concepts
test("conformance scenario definition-body of plain:recognise-concepts", () => {
  assert.strictEqual(
    definitionText("- :User: is a person who signs up."),
    "is a person who signs up.",
  );
  assert.strictEqual(
    definitionText("- :Money: is an amount in euros."),
    "is an amount in euros.",
  );
  assert.strictEqual(
    definitionText("- :Order: is what a :User: pays for."),
    "is what a :User: pays for.",
  );
  assert.strictEqual(
    definitionText(
      "- :Cart: is the :Order: a :User: is making, priced in :Money:.",
    ),
    "is the :Order: a :User: is making, priced in :Money:.",
  );
  assert.strictEqual(
    definitionText("- :Person:, :Buyer: **pays** a :User:."),
    "**pays** a :User:.",
  );
});

// conformance scenario unfinished-concept of plain:recognise-concepts
test("conformance scenario unfinished-concept of plain:recognise-concepts", () => {
  assert.deepStrictEqual(conceptBeingTyped("Then :Us"), {
    typed: ":Us",
    start: 5,
  });
  assert.deepStrictEqual(conceptBeingTyped("Then :"), {
    typed: ":",
    start: 5,
  });
  assert.strictEqual(conceptBeingTyped("Then :User:"), undefined);
  assert.strictEqual(conceptBeingTyped("Then :User: and"), undefined);
  assert.deepStrictEqual(conceptBeingTyped("use :Foo_1"), {
    typed: ":Foo_1",
    start: 4,
  });
});

// conformance scenario closing-colon of plain:recognise-concepts
test("conformance scenario closing-colon of plain:recognise-concepts", () => {
  const input = "a :x_2:";
  assert.deepStrictEqual(findConcepts(input), [
    { concept: ":x_2:", start: 2, end: 7 },
  ]);
  assert.strictEqual(conceptBeingTyped(input), undefined);
});

// conformance scenario nested-reference of plain:order-definitions
test("conformance scenario nested-reference of plain:order-definitions", () => {
  const tmpDir = makeTempDir("turri-order-nested-");
  try {
    const entryFile = path.join(tmpDir, "app.plain");
    writeFile(
      entryFile,
      [
        "***definitions***",
        "",
        "- :B: is outer.",
        "  - uses :A: inside.",
        "- :A: is inner.",
        "",
        "***implementation reqs***",
        "",
        "- Use TypeScript.",
        "",
        "***functional specs***",
        "",
        "# go",
        "",
        "Use :B:.",
        "",
      ].join("\n"),
    );

    const [, tree] = plainFileParser(entryFile, [tmpDir]);
    const defs = tree[DEFINITIONS] as Array<{ markdown: string }>;

    assert.deepStrictEqual(
      defs.map((d) => d.markdown),
      ["- :A: is inner.", "- :B: is outer.\n  - uses :A: inside."],
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// acceptance scenario closed-cycle of plain:order-definitions
test("acceptance scenario closed-cycle of plain:order-definitions", () => {
  const tmpDir = makeTempDir("turri-order-cycle-");
  try {
    const entryFile = path.join(tmpDir, "app.plain");
    writeFile(
      entryFile,
      [
        "***definitions***",
        "",
        "- :Plain: uses :Directives:.",
        "- :Directives: uses :Plain:.",
        "",
        "***implementation reqs***",
        "",
        "- Use TypeScript.",
        "",
        "***functional specs***",
        "",
        "# go",
        "",
        "Use :Plain:.",
        "",
      ].join("\n"),
    );

    const expected = [
      "Plain syntax error: Found 1 cycle(s) in concept definitions. Cycles are not allowed.",
      "",
      "Cycle 1: :Plain: -> :Directives: -> :Plain:",
      "- :Plain: uses :Directives:.",
      "- :Directives: uses :Plain:.",
    ].join("\n");

    assert.throws(
      () => plainFileParser(entryFile, [tmpDir]),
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

// conformance scenario imported-items-only of plain:import-templates
test("conformance scenario imported-items-only of plain:import-templates", () => {
  const tmpDir = makeTempDir("turri-import-origins-");
  try {
    writeFile(
      path.join(tmpDir, "common.plain"),
      [
        "***definitions***",
        "",
        "- :Common: is common.",
        "",
        "***implementation reqs***",
        "",
        "- Common impl.",
        "",
        "***test reqs***",
        "",
        "- Common test.",
        "",
      ].join("\n"),
    );
    writeFile(
      path.join(tmpDir, "shared.plain"),
      [
        "---",
        "imports: [common]",
        "---",
        "",
        "***definitions***",
        "",
        "- :Shared: is shared.",
        "",
        "***implementation reqs***",
        "",
        "- Shared impl.",
        "",
        "***test reqs***",
        "",
        "- Shared test.",
        "",
      ].join("\n"),
    );
    writeFile(
      path.join(tmpDir, "main.plain"),
      [
        "---",
        "imports: [shared]",
        "---",
        "",
        "***definitions***",
        "",
        "- :Main: is main.",
        "",
        "***implementation reqs***",
        "",
        "- Main impl.",
        "",
        "***test reqs***",
        "",
        "- Main test.",
        "",
        "***functional specs***",
        "",
        "# run",
        "",
        "Use :Common:, :Shared:, :Main:.",
        "",
      ].join("\n"),
    );

    const parsed = sharedPlainFileParse("main", [tmpDir]);
    const origins = parsed.importedFrom as Map<unknown, string>;

    for (const heading of [
      DEFINITIONS,
      NON_FUNCTIONAL_REQUIREMENTS,
      TEST_REQUIREMENTS,
    ]) {
      const section = sectionOf(parsed.plainSource, heading);
      assert.ok(section, `expected section ${heading}`);
      assert.strictEqual(section.children.length, 3);
      const [commonItem, sharedItem, mainItem] = section.children;
      assert.strictEqual(origins.get(commonItem), "common");
      assert.strictEqual(origins.get(sharedItem), "shared");
      assert.strictEqual(origins.has(mainItem), false);
    }

    assert.strictEqual(origins.size, 6);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// conformance scenario shared-import of plain:import-templates
test("conformance scenario shared-import of plain:import-templates", () => {
  const tmpDir = makeTempDir("turri-import-shared-");
  try {
    writeFile(
      path.join(tmpDir, "common.plain"),
      "***implementation reqs***\n\n- Common\n",
    );
    writeFile(
      path.join(tmpDir, "left.plain"),
      "---\nimports: [common]\n---\n\n***implementation reqs***\n\n- Left\n",
    );
    writeFile(
      path.join(tmpDir, "right.plain"),
      "---\nimports: [common]\n---\n\n***implementation reqs***\n\n- Right\n",
    );
    const entryFile = path.join(tmpDir, "app.plain");
    writeFile(
      entryFile,
      [
        "---",
        "imports: [left, right]",
        "---",
        "",
        "***implementation reqs***",
        "",
        "- Local",
        "",
        "***functional specs***",
        "",
        "# go",
        "",
        "Run.",
        "",
      ].join("\n"),
    );

    const [, tree] = plainFileParser(entryFile, [tmpDir]);
    const reqs = tree[NON_FUNCTIONAL_REQUIREMENTS] as Array<{
      markdown: string;
    }>;

    assert.deepStrictEqual(
      reqs.map((r) => r.markdown),
      ["- Common", "- Left", "- Right", "- Local"],
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// conformance scenario exported-dependency of plain:inherit-modules
test("conformance scenario exported-dependency of plain:inherit-modules", () => {
  const tmpDir = makeTempDir("turri-inherit-exported-");
  try {
    writeFile(
      path.join(tmpDir, "common.plain"),
      "***definitions***\n\n- :Seed: is origin.\n",
    );
    writeFile(
      path.join(tmpDir, "b.plain"),
      [
        "---",
        "imports: [common]",
        "exported_concepts: [':Fruit:']",
        "---",
        "",
        "***definitions***",
        "",
        "- :Fruit: grows from :Seed:.",
        "- :Hidden: is private.",
        "",
        "***implementation reqs***",
        "",
        "- Base impl.",
        "",
        "***functional specs***",
        "",
        "# grow",
        "",
        "Grow :Fruit: and :Hidden:.",
        "",
      ].join("\n"),
    );
    const entryFile = path.join(tmpDir, "child.plain");
    writeFile(
      entryFile,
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
        "# eat",
        "",
        "Eat :Fruit:.",
        "",
      ].join("\n"),
    );

    const [, tree] = plainFileParser(entryFile, [tmpDir]);
    const defs = tree[DEFINITIONS] as Array<{ markdown: string }>;

    assert.deepStrictEqual(
      defs.map((d) => d.markdown),
      ["- :Seed: is origin.", "- :Fruit: grows from :Seed:."],
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// conformance scenario unlisted-grandparent of plain:inherit-modules
test("conformance scenario unlisted-grandparent of plain:inherit-modules", () => {
  const tmpDir = makeTempDir("turri-inherit-grandparent-");
  try {
    writeFile(
      path.join(tmpDir, "bottom.plain"),
      [
        "---",
        "exported_concepts: [':Tally:']",
        "---",
        "",
        "***definitions***",
        "",
        "- :Tally: is a running count.",
        "",
        "***implementation reqs***",
        "",
        "- Bottom impl.",
        "",
        "***functional specs***",
        "",
        "# count",
        "",
        "Track :Tally:.",
        "",
      ].join("\n"),
    );
    writeFile(
      path.join(tmpDir, "middle.plain"),
      [
        "---",
        "base: [bottom]",
        "---",
        "",
        "***implementation reqs***",
        "",
        "- Middle impl.",
        "",
        "***functional specs***",
        "",
        "# sum",
        "",
        "Sum :Tally:.",
        "",
      ].join("\n"),
    );
    writeFile(
      path.join(tmpDir, "labels.plain"),
      "***definitions***\n\n- :Label: is a text tag.\n",
    );
    const topFile = path.join(tmpDir, "top.plain");
    writeFile(
      topFile,
      [
        "---",
        "base: [middle]",
        "imports: [labels]",
        "---",
        "",
        "***implementation reqs***",
        "",
        "- Top impl.",
        "",
        "***functional specs***",
        "",
        "# show",
        "",
        "Show :Label:.",
        "",
      ].join("\n"),
    );

    const [, tree] = plainFileParser(topFile, [tmpDir]);
    const inherited = getInheritedFunctionalSpecs(tree);
    assert.deepStrictEqual(
      inherited.map((item: { module: string; funcId: string }) => [
        item.module,
        item.funcId,
      ]),
      [
        ["bottom", "count"],
        ["middle", "sum"],
      ],
    );

    const treeDefs = tree[DEFINITIONS] as Array<{ markdown: string }>;
    assert.deepStrictEqual(
      treeDefs.map((d) => d.markdown),
      ["- :Label: is a text tag."],
    );

    const [context] = mementoForFunction(tree, "show");
    assert.deepStrictEqual(context[DEFINITIONS], ["- :Label: is a text tag."]);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// conformance scenario repeat-ancestor of plain:inherit-modules
test("conformance scenario repeat-ancestor of plain:inherit-modules", () => {
  const tmpDir = makeTempDir("turri-inherit-repeat-");
  try {
    writeFile(
      path.join(tmpDir, "bottom.plain"),
      [
        "***implementation reqs***",
        "",
        "- Bottom impl.",
        "",
        "***functional specs***",
        "",
        "# a",
        "",
        "Bottom a.",
        "",
      ].join("\n"),
    );
    writeFile(
      path.join(tmpDir, "middle.plain"),
      [
        "---",
        "base: [bottom]",
        "---",
        "",
        "***implementation reqs***",
        "",
        "- Middle impl.",
        "",
        "***functional specs***",
        "",
        "# a",
        "",
        "Middle a.",
        "",
      ].join("\n"),
    );
    const topFile = path.join(tmpDir, "top.plain");
    writeFile(
      topFile,
      [
        "---",
        "base: [bottom, middle]",
        "---",
        "",
        "***implementation reqs***",
        "",
        "- Top impl.",
        "",
        "***functional specs***",
        "",
        "# a",
        "",
        "Top a.",
        "",
      ].join("\n"),
    );

    const [, tree] = plainFileParser(topFile, [tmpDir]);
    const inherited = getInheritedFunctionalSpecs(tree);
    assert.deepStrictEqual(
      inherited.map(
        (item: { module: string; funcId: string; spec: string }) => ({
          module: item.module,
          funcId: item.funcId,
          spec: item.spec,
        }),
      ),
      [
        { module: "bottom", funcId: "a", spec: "Bottom a." },
        { module: "middle", funcId: "a", spec: "Middle a." },
      ],
    );

    const local = getFunctionalSpecs(tree);
    assert.deepStrictEqual(
      local.map((item: { id: string; markdown: string }) => ({
        id: item.id,
        markdown: item.markdown,
      })),
      [{ id: "a", markdown: "Top a." }],
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// acceptance scenario missing-base of plain:inherit-modules
test("acceptance scenario missing-base of plain:inherit-modules", () => {
  const tmpDir = makeTempDir("turri-inherit-missing-base-");
  try {
    const orphanFile = path.join(tmpDir, "orphan.plain");
    writeFile(
      orphanFile,
      [
        "---",
        "base: missing",
        "---",
        "",
        "***implementation reqs***",
        "",
        "- Impl.",
        "",
        "***functional specs***",
        "",
        "# go",
        "",
        "Go.",
        "",
      ].join("\n"),
    );

    assert.throws(
      () => plainFileParser(orphanFile, [tmpDir]),
      (err: unknown) => {
        assert.ok(err instanceof Error);
        assert.strictEqual(err.name, "ModuleDoesNotExistError");
        assert.strictEqual(err.message, "Module does not exist (missing).");
        return true;
      },
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// acceptance scenario indirect-loop of plain:inherit-modules
test("acceptance scenario indirect-loop of plain:inherit-modules", () => {
  const tmpDir = makeTempDir("turri-inherit-loop-");
  try {
    const mFile = path.join(tmpDir, "m.plain");
    writeFile(
      mFile,
      [
        "---",
        "base: [n]",
        "---",
        "",
        "***implementation reqs***",
        "",
        "- M impl.",
        "",
        "***functional specs***",
        "",
        "# a",
        "",
        "A.",
        "",
      ].join("\n"),
    );
    writeFile(
      path.join(tmpDir, "n.plain"),
      [
        "---",
        "base: [m]",
        "---",
        "",
        "***implementation reqs***",
        "",
        "- N impl.",
        "",
        "***functional specs***",
        "",
        "# b",
        "",
        "B.",
        "",
      ].join("\n"),
    );

    assert.throws(
      () => plainFileParser(mFile, [tmpDir]),
      (err: unknown) => {
        assert.ok(err instanceof Error);
        assert.strictEqual(err.name, "PlainSyntaxError");
        assert.strictEqual(
          err.message,
          "Plain syntax error: Circular base module detected: n.",
        );
        return true;
      },
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// conformance scenario entry-contract of plain:parse-module
test("conformance scenario entry-contract of plain:parse-module", () => {
  const expectedExports = [
    "ACCEPTANCE_TEST_HEADING",
    "ACCEPTANCE_TESTS",
    "ALLOWED_SECTION_HEADINGS",
    "BASE_DIRECTIVE",
    "BASE_FUNCTIONAL_SPECS",
    "CONFORMANCE_TEST_HEADING",
    "CONFORMANCE_TESTS",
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

  assert.deepStrictEqual(Object.keys(plainModule).sort(), expectedExports);

  // Verify declared constants and values
  assert.strictEqual(plainModule.ACCEPTANCE_TEST_HEADING, "acceptance tests");
  assert.strictEqual(plainModule.ACCEPTANCE_TESTS, "acceptance_tests");
  assert.deepStrictEqual(plainModule.ALLOWED_SECTION_HEADINGS, [
    "definitions",
    "implementation reqs",
    "test reqs",
    "functional specs",
  ]);
  assert.strictEqual(plainModule.BASE_DIRECTIVE, "base");
  assert.strictEqual(
    plainModule.BASE_FUNCTIONAL_SPECS,
    "base functional specs",
  );
  assert.strictEqual(plainModule.CONFORMANCE_TEST_HEADING, "conformance tests");
  assert.strictEqual(plainModule.CONFORMANCE_TESTS, "conformance_tests");
  assert.ok(plainModule.DEFAULT_CONCEPTS instanceof Set);
  assert.strictEqual(typeof plainModule.DEFAULT_CONCEPT_DEFINITIONS, "object");
  assert.strictEqual(plainModule.DEFINITIONS, "definitions");
  assert.ok(plainModule.DIFF_HEADER instanceof RegExp);
  assert.strictEqual(plainModule.FUNCTIONAL_REQUIREMENTS, "functional specs");
  assert.strictEqual(plainModule.FUNC_ID_KEY, "func_id");
  assert.strictEqual(plainModule.IMPORTS_DIRECTIVE, "imports");
  assert.strictEqual(plainModule.MODULE_KEY, "module");
  assert.strictEqual(
    plainModule.NON_FUNCTIONAL_REQUIREMENTS,
    "implementation reqs",
  );
  assert.strictEqual(
    plainModule.OUTDATED_FUNCTIONALITY_SYNTAX_HINT,
    "A functionality is a `# <func-id>` heading followed by its body; the previous syntax is not supported.",
  );
  assert.strictEqual(plainModule.PLAIN_SOURCE_FILE_EXTENSION, ".plain");
  assert.strictEqual(plainModule.RESOURCE_MARKER, "[resource]");
  assert.strictEqual(typeof plainModule.STDLIB_DIR, "string");
  assert.ok(Array.isArray(plainModule.STDLIB_KINDS));
  assert.strictEqual(plainModule.TEST_PLAIN_FILES, "test plain files");
  assert.strictEqual(plainModule.TEST_REQUIREMENTS, "test reqs");

  // Verify declared functions and sample return shapes
  const fnNames = [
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
  ];
  for (const name of fnNames) {
    assert.strictEqual(
      typeof plainModule[name],
      "function",
      `expected ${name} to be a function`,
    );
  }

  assert.strictEqual(
    plainModule.attempt(() => 42),
    42,
  );
  assert.strictEqual(
    plainModule.attempt(() => {
      throw new Error("boom");
    }),
    undefined,
  );
  assert.deepStrictEqual(plainModule.namesIn(["a", "b"]), ["a", "b"]);
  assert.strictEqual(plainModule.hasScheme("https://example.com"), true);
  assert.strictEqual(plainModule.hasScheme("docs/a.md"), false);
  assert.strictEqual(
    plainModule.isStdlibModule("stdlib/lang/typescript"),
    true,
  );
  assert.strictEqual(plainModule.isStdlibModule("app"), false);
  assert.strictEqual(plainModule.isStack({ name: "stdlib/cli/go-flag" }), true);
  assert.strictEqual(plainModule.isStack({ name: "stdlib/lang/go" }), false);
  assert.deepStrictEqual(plainModule.extractConceptsFromText("Use :User:."), [
    ":User:",
  ]);
  assert.deepStrictEqual(
    plainModule.extractConceptsFromDefinition("- :User: uses :Role:."),
    [[":User:"], []],
  );
  const md = plainModule.parseMarkdown("- [Doc](doc.md)");
  assert.strictEqual(plainModule.lineNumber(md), 1);
  assert.strictEqual(plainModule.linksIn(md).length, 1);
  assert.strictEqual(
    plainModule.renderTokens(md.children ?? []),
    "- `[resource]Doc`",
  );
  const hl = plainModule.highlightLine("# add-task");
  assert.strictEqual(hl.tokens.length, 1);
  assert.strictEqual(plainModule.roleOf(hl.tokens[0].scopes), "id");
  assert.deepStrictEqual(plainModule.testedFuncIds({}), []);
  assert.strictEqual(plainModule.hasScenarios({}), false);
  assert.deepStrictEqual(plainModule.sectionMarkdown({}, DEFINITIONS), []);
  assert.deepStrictEqual(
    plainModule.loadFrontmatter("---\nmodule: m\n---\nBody"),
    { metadata: { module: "m" }, content: "Body" },
  );
  assert.deepStrictEqual(
    plainModule.validateConcepts({ [DEFINITIONS]: [] }),
    [],
  );

  // Verify all 17 declared TypeScript types and all 71 declared value/function signatures
  // against the captured entry declarations using tsc --noEmit on a consumer file.
  const tmpDir = makeTempDir("turri-entry-contract-tsc-");
  try {
    const entryPath = path.resolve(process.cwd(), "src/plain/index.ts");
    let importSpec = path.relative(tmpDir, entryPath).split(path.sep).join("/");
    if (!importSpec.startsWith(".")) {
      importSpec = "./" + importSpec;
    }

    const consumerTs = [
      `import {
  describeStdlib,
  isStack,
  STDLIB_KINDS,
  stdlibCatalogue,
  stdlibTemplates,
  type StdlibKind,
  type StdlibTemplate,
  conceptBeingTyped,
  DEFAULT_CONCEPT_DEFINITIONS,
  DEFAULT_CONCEPTS,
  definitionText,
  extractConceptsFromDefinition,
  extractConceptsFromText,
  findConcepts,
  validateConcepts,
  DIFF_HEADER,
  locateDiffLines,
  type DiffWhere,
  resolveTemplateDirs,
  resourceFile,
  highlightLine,
  highlightLines,
  roleOf,
  type HighlightState,
  type PlainRole,
  type Token,
  lineNumber,
  parseMarkdown,
  renderTokens,
  renderToMarkdown,
  RESOURCE_MARKER,
  type AnyNode,
  type LinkedResource,
  attempt,
  conceptsOf,
  namesIn,
  readModule,
  type ModuleConcept,
  BASE_DIRECTIVE,
  IMPORTS_DIRECTIVE,
  OUTDATED_FUNCTIONALITY_SYNTAX_HINT,
  PLAIN_SOURCE_FILE_EXTENSION,
  readPlainSourceMetadata,
  functionalitiesOf,
  sectionOf,
  hasScheme,
  linksIn,
  keptForParse,
  withParseCache,
  modulePlainFile,
  plainFileParser,
  sharedPlainFileParse,
  type ParseOptions,
  discoverTestPlainFiles,
  readTestPlainFileText,
  ACCEPTANCE_TEST_HEADING,
  ACCEPTANCE_TESTS,
  ALLOWED_SECTION_HEADINGS,
  BASE_FUNCTIONAL_SPECS,
  collectLinkedResources,
  CONFORMANCE_TEST_HEADING,
  CONFORMANCE_TESTS,
  DEFINITIONS,
  FUNCTIONAL_REQUIREMENTS,
  getFrids,
  getFunctionalSpecs,
  getInheritedFunctionalSpecs,
  mementoForFunction,
  hasScenarios,
  iterateFunctionalSpecs,
  NON_FUNCTIONAL_REQUIREMENTS,
  TEST_PLAIN_FILES,
  TEST_REQUIREMENTS,
  sectionMarkdown,
  testedFuncIds,
  type FunctionalSpecItem,
  type MarshalledPlainSource,
  type ScenarioText,
  type MementoItem,
  type MementoSections,
  type TestPlainFileBinding,
  isStdlibModule,
  STDLIB_DIR,
  FUNC_ID_KEY,
  loadFrontmatter,
  MODULE_KEY,
  parseTestPlainFileSource,
  type Scenario,
} from ${JSON.stringify(importSpec)};`,
      "",
      "type Exact<A, B> = [A] extends [B] ? ([B] extends [A] ? true : never) : never;",
      "type CodeVar = { name: string; value: string };",
      "type ScenItem = { id: string; text: string; linked_resources: LinkedResource[]; code_variables?: CodeVar[] };",
      "type CollectedLink = LinkedResource & { sections: string[] };",
      "type SectionNode = { children: AnyNode[] };",
      "type FuncNode = { id: string; lineNumber: number; body: AnyNode[]; linkedResources: LinkedResource[] };",
      "type ParsedSource = Record<string, SectionNode | FuncNode[] | null | undefined>;",
      "type FrontmatterResult = { metadata: Record<string, unknown>; content: string };",
      "type ParseResult = { plainSource: ParsedSource; plainSourceObj: FrontmatterResult; baseModules: string[]; requiredConcepts: string[]; importedFrom: Map<AnyNode, string> };",
      "type ReadMod = { parsed?: ParseResult; definitions: Array<{ node: AnyNode; module: string }> };",
      "type TestFile = { name: string; module: string; funcId: string; conformanceTests: Scenario[]; acceptanceTests: Scenario[] };",
      "",
      "// 17 declared type exports",
      "export const _t1: Exact<StdlibKind, 'backend' | 'frontend' | 'cli' | 'library' | 'lang'> = true;",
      "export const _t2: Exact<StdlibTemplate, { name: string; file: string; kind: StdlibKind; description: string; text: string; imports: string[]; conformance?: string; tests?: string }> = true;",
      "export const _t3: Exact<DiffWhere, Record<number, { file: string; line: number; section?: string; written?: string }>> = true;",
      "export const _t4: Exact<HighlightState, { readonly __highlightState: true }> = true;",
      "export const _t5: Exact<PlainRole, 'section' | 'concept' | 'link' | 'literal' | 'keyword' | 'module' | 'comment' | 'bullet' | 'id'> = true;",
      "export const _t6: Exact<Token, { text: string; scopes: string[] }> = true;",
      "export const _t7: Exact<LinkedResource, { text: string; target: string }> = true;",
      "export const _t8: Exact<AnyNode['type'], string> = true;",
      "export const _t9: Exact<ModuleConcept, { concept: string; definition: string; module: string | null }> = true;",
      "export const _t10: Exact<ParseOptions, { allowNoFunctionalities?: boolean; testDir?: string; requireTestPlainFiles?: boolean }> = true;",
      "export const _t11: Exact<ScenarioText, { id: string; text: string }> = true;",
      "export const _t12: Exact<MementoItem, { markdown: string; linked_resources?: LinkedResource[]; code_variables?: CodeVar[] }> = true;",
      "export const _t13: Exact<FunctionalSpecItem, { id: string; markdown: string; linked_resources: LinkedResource[]; conformance_tests: ScenItem[]; acceptance_tests: ScenItem[]; code_variables?: CodeVar[] }> = true;",
      "export const _t14: Exact<MarshalledPlainSource, { [heading: string]: unknown }> = true;",
      "export const _t15: Exact<MementoSections, { definitions: string[]; 'implementation reqs': string[]; 'test reqs': string[]; 'functional specs': string[]; conformance_tests: ScenarioText[]; acceptance_tests: ScenarioText[] }> = true;",
      "export const _t16: Exact<TestPlainFileBinding, { module: string; func_id: string }> = true;",
      "export const _t17: Exact<Scenario, { id: string; lineNumber: number; text: string; linkedResources: LinkedResource[]; codeVariables: CodeVar[] }> = true;",
      "",
      "// 71 declared runtime value and function signatures",
      "export const _v1: (templates?: StdlibTemplate[], dir?: string) => string = describeStdlib;",
      "export const _v2: (template: Pick<StdlibTemplate, 'name'>) => boolean = isStack;",
      "export const _v3: ReadonlyArray<{ kind: StdlibKind; title: string }> = STDLIB_KINDS;",
      "export const _v4: (templates?: StdlibTemplate[], dir?: string) => string = stdlibCatalogue;",
      "export const _v5: (dir?: string) => StdlibTemplate[] = stdlibTemplates;",
      "export const _v6: (text: string) => { typed: string; start: number } | undefined = conceptBeingTyped;",
      "export const _v7: Readonly<Record<string, string>> = DEFAULT_CONCEPT_DEFINITIONS;",
      "export const _v8: Set<string> = DEFAULT_CONCEPTS;",
      "export const _v9: (text: string) => string = definitionText;",
      "export const _v10: (text: string) => [string[], string[]] = extractConceptsFromDefinition;",
      "export const _v11: (text: string) => string[] = extractConceptsFromText;",
      "export const _v12: (text: string) => Array<{ concept: string; start: number; end: number }> = findConcepts;",
      "export const _v13: (marshalled: MarshalledPlainSource) => string[] = validateConcepts;",
      "export const _v14: RegExp = DIFF_HEADER;",
      "export const _v15: (diff: string, files: Array<{ name: string; text: string }>) => DiffWhere = locateDiffLines;",
      "export const _v16: (plainFile: string, extra?: string[]) => string[] = resolveTemplateDirs;",
      "export const _v17: (target: string, templateDirs: string[]) => string | null = resourceFile;",
      "export const _v18: (line: string, state?: HighlightState) => { tokens: Token[]; state: HighlightState } = highlightLine;",
      "export const _v19: (lines: string[]) => Token[][] = highlightLines;",
      "export const _v20: (scopes: string[]) => PlainRole | undefined = roleOf;",
      "export const _v21: (node: AnyNode) => number = lineNumber;",
      "export const _v22: (text: string) => AnyNode = parseMarkdown;",
      "export const _v23: (nodes: AnyNode[]) => string = renderTokens;",
      "export const _v24: (node: AnyNode) => string = renderToMarkdown;",
      "export const _v25: '[resource]' = RESOURCE_MARKER;",
      "export const _v26: <T>(run: () => T) => T | undefined = attempt;",
      "export const _v27: (plainFile: string, templateDirs?: string[]) => ModuleConcept[] = conceptsOf;",
      "export const _v28: (value: unknown) => string[] = namesIn;",
      "export const _v29: (moduleName: string, plainFile: string, templateDirs: string[]) => ReadMod = readModule;",
      "export const _v30: 'base' = BASE_DIRECTIVE;",
      "export const _v31: 'imports' = IMPORTS_DIRECTIVE;",
      "export const _v32: string = OUTDATED_FUNCTIONALITY_SYNTAX_HINT;",
      "export const _v33: '.plain' = PLAIN_SOURCE_FILE_EXTENSION;",
      "export const _v34: (plainSourceText: string, moduleName?: string | null) => FrontmatterResult = readPlainSourceMetadata;",
      "export const _v35: (plainSource: ParsedSource) => FuncNode[] = functionalitiesOf;",
      "export const _v36: (plainSource: ParsedSource, heading: string) => SectionNode | null | undefined = sectionOf;",
      "export const _v37: (target: string) => boolean = hasScheme;",
      "export const _v38: (section: AnyNode) => Array<{ text: string; target: string; node: AnyNode }> = linksIn;",
      "export const _v39: <T>(key: string, compute: () => T) => T = keptForParse;",
      "export const _v40: <T>(run: () => T) => T = withParseCache;",
      "export const _v41: (moduleName: string, templateDirs: string[]) => string | null = modulePlainFile;",
      "export const _v42: (plainSourceFileName: string, templateDirs: string[], options?: ParseOptions) => [string, MarshalledPlainSource, string[]] = plainFileParser;",
      "export const _v43: (moduleName: string, templateDirs: string[]) => ParseResult = sharedPlainFileParse;",
      "export const _v44: (testDirs: string[], entryDir: string) => Array<[string, string]> = discoverTestPlainFiles;",
      "export const _v45: (path: string, name: string) => string = readTestPlainFileText;",
      "export const _v46: 'acceptance tests' = ACCEPTANCE_TEST_HEADING;",
      "export const _v47: 'acceptance_tests' = ACCEPTANCE_TESTS;",
      "export const _v48: string[] = ALLOWED_SECTION_HEADINGS;",
      "export const _v49: 'base functional specs' = BASE_FUNCTIONAL_SPECS;",
      "export const _v50: (tree: MarshalledPlainSource, linkedResourcesList: CollectedLink[], sectionItems: string[] | null, includeTestScenarios: boolean, frid?: string | null) => boolean = collectLinkedResources;",
      "export const _v51: 'conformance tests' = CONFORMANCE_TEST_HEADING;",
      "export const _v52: 'conformance_tests' = CONFORMANCE_TESTS;",
      "export const _v53: 'definitions' = DEFINITIONS;",
      "export const _v54: 'functional specs' = FUNCTIONAL_REQUIREMENTS;",
      "export const _v55: (tree: MarshalledPlainSource) => Generator<string> = getFrids;",
      "export const _v56: (tree: MarshalledPlainSource) => FunctionalSpecItem[] = getFunctionalSpecs;",
      "export const _v57: (tree: MarshalledPlainSource, replaceCodeVariables?: boolean) => Array<{ module: string; funcId: string; spec: string; conformanceTests: ScenarioText[]; acceptanceTests: ScenarioText[] }> = getInheritedFunctionalSpecs;",
      "export const _v58: (tree: MarshalledPlainSource, frid: string, replaceCodeVariables?: boolean) => [MementoSections, Record<string, string> | null] = mementoForFunction;",
      "export const _v59: (item: unknown) => boolean = hasScenarios;",
      "export const _v60: (tree: MarshalledPlainSource, replaceCodeVariables?: boolean) => Generator<{ funcId: string; mementoSections: MementoSections; codeVariables: Record<string, string> | null }> = iterateFunctionalSpecs;",
      "export const _v61: 'implementation reqs' = NON_FUNCTIONAL_REQUIREMENTS;",
      "export const _v62: 'test plain files' = TEST_PLAIN_FILES;",
      "export const _v63: 'test reqs' = TEST_REQUIREMENTS;",
      "export const _v64: (tree: MarshalledPlainSource, heading: string) => string[] = sectionMarkdown;",
      "export const _v65: (tree: MarshalledPlainSource | null | undefined) => string[] = testedFuncIds;",
      "export const _v66: (moduleName: string) => boolean = isStdlibModule;",
      "export const _v67: string = STDLIB_DIR;",
      "export const _v68: 'func_id' = FUNC_ID_KEY;",
      "export const _v69: (text: string) => FrontmatterResult = loadFrontmatter;",
      "export const _v70: 'module' = MODULE_KEY;",
      "export const _v71: (plainSourceText: string, name: string, templateDirs: string[], codeVariables: Record<string, Record<string, string>>) => TestFile = parseTestPlainFileSource;",
      "",
    ].join("\n");

    writeFile(path.join(tmpDir, "consumer.ts"), consumerTs);
    writeFile(
      path.join(tmpDir, "tsconfig.json"),
      JSON.stringify(
        {
          compilerOptions: {
            target: "ES2023",
            module: "nodenext",
            moduleResolution: "nodenext",
            allowImportingTsExtensions: true,
            strict: true,
            noUncheckedIndexedAccess: true,
            erasableSyntaxOnly: true,
            noEmit: true,
            skipLibCheck: true,
            typeRoots: [path.resolve(process.cwd(), "node_modules/@types")],
            types: ["node"],
          },
          files: ["consumer.ts"],
        },
        null,
        2,
      ),
    );

    const tscBin = path.resolve(
      process.cwd(),
      "node_modules/typescript/bin/tsc",
    );
    const run = spawnSync(
      process.execPath,
      [tscBin, "-p", path.join(tmpDir, "tsconfig.json")],
      { cwd: process.cwd(), encoding: "utf8" },
    );
    assert.strictEqual(
      run.status,
      0,
      `TypeScript consumer contract check failed:\n${run.stdout}\n${run.stderr}`,
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// conformance scenario ordinary-inheritance of plain:parse-module
test("conformance scenario ordinary-inheritance of plain:parse-module", () => {
  const tmpDir = makeTempDir("turri-parse-ordinary-inherit-");
  try {
    writeFile(
      path.join(tmpDir, "bottom.plain"),
      [
        "***implementation reqs***",
        "",
        "- Bottom impl.",
        "",
        "***functional specs***",
        "",
        "# go",
        "",
        "bottom",
        "",
      ].join("\n"),
    );
    writeFile(
      path.join(tmpDir, "middle.plain"),
      [
        "---",
        "base: [bottom]",
        "---",
        "",
        "***implementation reqs***",
        "",
        "- Middle impl.",
        "",
        "***functional specs***",
        "",
        "# go",
        "",
        "middle",
        "",
      ].join("\n"),
    );
    const topFile = path.join(tmpDir, "top.plain");
    writeFile(
      topFile,
      [
        "---",
        "base: [middle]",
        "---",
        "",
        "***implementation reqs***",
        "",
        "- Top impl.",
        "",
        "***functional specs***",
        "",
        "# go",
        "",
        "top",
        "",
      ].join("\n"),
    );

    const [name, tree, bases] = plainFileParser(topFile, [tmpDir]);

    assert.strictEqual(name, "top");
    assert.deepStrictEqual(bases, ["middle"]);
    assert.deepStrictEqual(getFunctionalSpecs(tree), [
      {
        id: "go",
        markdown: "top",
        linked_resources: [],
        conformance_tests: [],
        acceptance_tests: [],
      },
    ]);
    assert.deepStrictEqual(getInheritedFunctionalSpecs(tree), [
      {
        module: "bottom",
        funcId: "go",
        spec: "bottom",
        conformanceTests: [],
        acceptanceTests: [],
      },
      {
        module: "middle",
        funcId: "go",
        spec: "middle",
        conformanceTests: [],
        acceptanceTests: [],
      },
    ]);
    assert.strictEqual(TEST_PLAIN_FILES in tree, false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// conformance scenario no-functionality of plain:parse-module
test("conformance scenario no-functionality of plain:parse-module", () => {
  const tmpDir = makeTempDir("turri-parse-no-func-");
  try {
    const draftFile = path.join(tmpDir, "draft.plain");
    writeFile(draftFile, "***implementation reqs***\n\n- Use TypeScript.\n");

    const [name, tree, bases] = plainFileParser(draftFile, [tmpDir], {
      allowNoFunctionalities: true,
    });

    assert.strictEqual(name, "draft");
    assert.deepStrictEqual(bases, []);
    assert.deepStrictEqual(getFunctionalSpecs(tree), []);
    assert.deepStrictEqual(tree[NON_FUNCTIONAL_REQUIREMENTS], [
      { markdown: "- Use TypeScript." },
    ]);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
