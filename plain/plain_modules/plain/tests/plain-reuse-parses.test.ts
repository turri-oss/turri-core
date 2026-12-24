// conformance tests of plain:reuse-parses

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
  withParseCache,
  keptForParse,
  plainFileParser,
  resolveTemplateDirs,
  resourceFile,
  getFunctionalSpecs,
  getInheritedFunctionalSpecs,
  DEFINITIONS,
  NON_FUNCTIONAL_REQUIREMENTS,
  FUNCTIONAL_REQUIREMENTS,
  TEST_PLAIN_FILES,
} = await import(plainEntryUrl);

function makeTempDir(prefix: string): string {
  return fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
}

function writeFile(filePath: string, content: string): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content, "utf8");
}

function makeSimpleModule(
  defBody: string,
  req: string,
  specs: Array<{ id: string; body: string }>,
): string {
  const lines = [
    "***definitions***",
    "",
    `- :Tone: ${defBody}`,
    "",
    "***implementation reqs***",
    "",
    `- ${req}`,
    "",
    "***functional specs***",
  ];
  for (const spec of specs) {
    lines.push("", `# ${spec.id}`, "", spec.body);
  }
  lines.push("");
  return lines.join("\n");
}

function expectedSimpleTuple(
  defBody: string,
  req: string,
  specs: Array<{ id: string; body: string }>,
): [string, Record<string, unknown>, string[]] {
  return [
    "app",
    {
      [DEFINITIONS]: [{ markdown: `- :Tone: ${defBody}` }],
      [NON_FUNCTIONAL_REQUIREMENTS]: [{ markdown: `- ${req}` }],
      [FUNCTIONAL_REQUIREMENTS]: specs.map((s) => ({
        id: s.id,
        markdown: s.body,
        linked_resources: [],
        conformance_tests: [],
        acceptance_tests: [],
      })),
    },
    [],
  ];
}

// conformance scenario scope-boundary of plain:reuse-parses
test("conformance scenario scope-boundary of plain:reuse-parses", () => {
  let evaluations = 0;

  const [outerFirst, nestedSecond] = withParseCache(() => {
    const first = keptForParse("k", () => {
      evaluations += 1;
      return 1;
    });
    const second = withParseCache(() =>
      keptForParse("k", () => {
        evaluations += 1;
        return 2;
      }),
    );
    return [first, second];
  });

  const freshThird = withParseCache(() =>
    keptForParse("k", () => {
      evaluations += 1;
      return 3;
    }),
  );

  assert.strictEqual(outerFirst, 1);
  assert.strictEqual(nestedSecond, 1);
  assert.strictEqual(freshThird, 3);
  assert.strictEqual(evaluations, 2);
});

// conformance scenario entry-lifecycle of plain:reuse-parses
test("conformance scenario entry-lifecycle of plain:reuse-parses", () => {
  function runLifecycle(
    filePath: string,
    entryArg: string,
    templateDirs: string[],
  ): void {
    const steps: Array<{
      defBody: string;
      req: string;
      specs: Array<{ id: string; body: string }>;
    }> = [
      {
        defBody: "is soft.",
        req: "Use ink.",
        specs: [{ id: "greet", body: "Say hello." }],
      },
      {
        defBody: "is soft.",
        req: "Use ink.",
        specs: [{ id: "greet", body: "Say goodbye." }],
      },
      {
        defBody: "is soft.",
        req: "Use ink.",
        specs: [
          { id: "greet", body: "Say goodbye." },
          { id: "wave", body: "Wave twice." },
        ],
      },
      {
        defBody: "is soft.",
        req: "Use ink.",
        specs: [{ id: "wave", body: "Wave twice." }],
      },
      {
        defBody: "is soft.",
        req: "Use ink.",
        specs: [{ id: "signal", body: "Wave twice." }],
      },
      {
        defBody: "is loud.",
        req: "Use ink.",
        specs: [{ id: "signal", body: "Wave twice." }],
      },
      {
        defBody: "is loud.",
        req: "Use chalk.",
        specs: [{ id: "signal", body: "Wave twice." }],
      },
    ];

    for (const step of steps) {
      writeFile(filePath, makeSimpleModule(step.defBody, step.req, step.specs));
      const actual = plainFileParser(entryArg, templateDirs);
      assert.deepStrictEqual(
        actual,
        expectedSimpleTuple(step.defBody, step.req, step.specs),
      );
    }
  }

  // 1. Absolute entry outside cwd
  const absDir = makeTempDir("turri-reuse-entry-abs-");
  try {
    const absFile = path.join(absDir, "app.plain");
    runLifecycle(absFile, absFile, [absDir]);
  } finally {
    fs.rmSync(absDir, { recursive: true, force: true });
  }

  // 2. Relative app.plain in cwd
  const relDir = makeTempDir("turri-reuse-entry-rel-");
  const savedCwd = process.cwd();
  try {
    process.chdir(relDir);
    runLifecycle(
      path.join(relDir, "app.plain"),
      "app.plain",
      resolveTemplateDirs("app.plain"),
    );
  } finally {
    process.chdir(savedCwd);
    fs.rmSync(relDir, { recursive: true, force: true });
  }

  // 3. Basename app.plain found only through a supplied template folder
  const tplDir = makeTempDir("turri-reuse-entry-tpl-");
  try {
    runLifecycle(path.join(tplDir, "app.plain"), "app.plain", [tplDir]);
  } finally {
    fs.rmSync(tplDir, { recursive: true, force: true });
  }
});

// conformance scenario immediate-equal-length of plain:reuse-parses
test("conformance scenario immediate-equal-length of plain:reuse-parses", () => {
  const tmpDir = makeTempDir("turri-reuse-equal-len-");
  try {
    const appFile = path.join(tmpDir, "app.plain");
    const makeContent = (word: string) =>
      [
        "***implementation reqs***",
        "",
        "- Use ink.",
        "",
        "***functional specs***",
        "",
        "# paint",
        "",
        `Print ${word}.`,
        "",
      ].join("\n");

    writeFile(appFile, makeContent("red"));
    const first = plainFileParser(appFile, [tmpDir]);
    assert.deepStrictEqual(first, [
      "app",
      {
        [NON_FUNCTIONAL_REQUIREMENTS]: [{ markdown: "- Use ink." }],
        [FUNCTIONAL_REQUIREMENTS]: [
          {
            id: "paint",
            markdown: "Print red.",
            linked_resources: [],
            conformance_tests: [],
            acceptance_tests: [],
          },
        ],
      },
      [],
    ]);

    writeFile(appFile, makeContent("sky"));
    const second = plainFileParser(appFile, [tmpDir]);
    assert.deepStrictEqual(second, [
      "app",
      {
        [NON_FUNCTIONAL_REQUIREMENTS]: [{ markdown: "- Use ink." }],
        [FUNCTIONAL_REQUIREMENTS]: [
          {
            id: "paint",
            markdown: "Print sky.",
            linked_resources: [],
            conformance_tests: [],
            acceptance_tests: [],
          },
        ],
      },
      [],
    ]);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// conformance scenario recursive-import-edits of plain:reuse-parses
test("conformance scenario recursive-import-edits of plain:reuse-parses", () => {
  const tmpDir = makeTempDir("turri-reuse-recursive-imports-");
  try {
    const styleFile = path.join(tmpDir, "style.plain");
    const sharedFile = path.join(tmpDir, "shared.plain");
    const appFile = path.join(tmpDir, "app.plain");

    writeFile(styleFile, "***implementation reqs***\n\n- Use ink.\n");
    writeFile(
      sharedFile,
      "---\nimports: [style]\n---\n\n***definitions***\n\n- :Tone: is soft.\n",
    );
    writeFile(
      appFile,
      [
        "---",
        "imports: [shared]",
        "---",
        "",
        "***functional specs***",
        "",
        "# greet",
        "",
        "Say hello.",
        "",
      ].join("\n"),
    );

    const checkState = (expectedDef: string, expectedReq: string) => {
      const [, tree] = plainFileParser(appFile, [tmpDir]);
      assert.deepStrictEqual(tree[DEFINITIONS], [
        { markdown: `- :Tone: ${expectedDef}` },
      ]);
      assert.deepStrictEqual(tree[NON_FUNCTIONAL_REQUIREMENTS], [
        { markdown: `- ${expectedReq}` },
      ]);
      assert.deepStrictEqual(getFunctionalSpecs(tree), [
        {
          id: "greet",
          markdown: "Say hello.",
          linked_resources: [],
          conformance_tests: [],
          acceptance_tests: [],
        },
      ]);
    };

    checkState("is soft.", "Use ink.");

    writeFile(
      sharedFile,
      "---\nimports: [style]\n---\n\n***definitions***\n\n- :Tone: is loud.\n",
    );
    checkState("is loud.", "Use ink.");

    writeFile(styleFile, "***implementation reqs***\n\n- Use dye.\n");
    checkState("is loud.", "Use dye.");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// conformance scenario ancestor-edits of plain:reuse-parses
test("conformance scenario ancestor-edits of plain:reuse-parses", () => {
  const tmpDir = makeTempDir("turri-reuse-ancestor-edits-");
  try {
    const rootFile = path.join(tmpDir, "root.plain");
    const baseFile = path.join(tmpDir, "base.plain");
    const appFile = path.join(tmpDir, "app.plain");

    const writeRoot = (body: string) =>
      writeFile(
        rootFile,
        [
          "***implementation reqs***",
          "",
          "- Root impl.",
          "",
          "***functional specs***",
          "",
          "# start",
          "",
          body,
          "",
        ].join("\n"),
      );

    const writeBase = (toneBody: string, waveBody: string) =>
      writeFile(
        baseFile,
        [
          "---",
          "base: [root]",
          "exported_concepts: [':Tone:']",
          "---",
          "",
          "***definitions***",
          "",
          `- :Tone: ${toneBody}`,
          "",
          "***implementation reqs***",
          "",
          "- Base impl.",
          "",
          "***functional specs***",
          "",
          "# wave",
          "",
          waveBody,
          "",
        ].join("\n"),
      );

    writeRoot("Open.");
    writeBase("is soft.", "Wave once.");
    writeFile(
      appFile,
      [
        "---",
        "base: [base]",
        "---",
        "",
        "***implementation reqs***",
        "",
        "- App impl.",
        "",
        "***functional specs***",
        "",
        "# greet",
        "",
        "Say hello.",
        "",
      ].join("\n"),
    );

    const checkState = (
      rootBody: string,
      baseBody: string,
      toneBody: string,
    ) => {
      const [name, tree, bases] = plainFileParser(appFile, [tmpDir]);
      assert.strictEqual(name, "app");
      assert.deepStrictEqual(bases, ["base"]);
      assert.deepStrictEqual(tree[DEFINITIONS], [
        { markdown: `- :Tone: ${toneBody}` },
      ]);
      assert.deepStrictEqual(getFunctionalSpecs(tree), [
        {
          id: "greet",
          markdown: "Say hello.",
          linked_resources: [],
          conformance_tests: [],
          acceptance_tests: [],
        },
      ]);
      assert.deepStrictEqual(getInheritedFunctionalSpecs(tree), [
        {
          module: "root",
          funcId: "start",
          spec: rootBody,
          conformanceTests: [],
          acceptanceTests: [],
        },
        {
          module: "base",
          funcId: "wave",
          spec: baseBody,
          conformanceTests: [],
          acceptanceTests: [],
        },
      ]);
    };

    checkState("Open.", "Wave once.", "is soft.");

    writeRoot("Begin.");
    checkState("Begin.", "Wave once.", "is soft.");

    writeBase("is soft.", "Wave twice.");
    checkState("Begin.", "Wave twice.", "is soft.");

    writeBase("is loud.", "Wave twice.");
    checkState("Begin.", "Wave twice.", "is loud.");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// conformance scenario binding-lifecycle of plain:reuse-parses
test("conformance scenario binding-lifecycle of plain:reuse-parses", () => {
  const tmpDir = makeTempDir("turri-reuse-binding-lifecycle-");
  try {
    const appFile = path.join(tmpDir, "app.plain");
    const testRoot = path.join(tmpDir, "tests");
    writeFile(
      appFile,
      [
        "***implementation reqs***",
        "",
        "- Use ink.",
        "",
        "***functional specs***",
        "",
        "# greet",
        "",
        "Say hello.",
        "",
      ].join("\n"),
    );

    const makeTestFile = (
      conformance: Array<{ id: string; text: string }>,
      acceptance: Array<{ id: string; text: string }>,
    ): string => {
      const lines = ["---", "module: app", "func_id: greet", "---"];
      if (conformance.length > 0) {
        lines.push("***conformance tests***");
        for (const s of conformance) {
          lines.push(`# ${s.id}`, s.text);
        }
      }
      if (acceptance.length > 0) {
        lines.push("***acceptance tests***");
        for (const s of acceptance) {
          lines.push(`# ${s.id}`, s.text);
        }
      }
      lines.push("");
      return lines.join("\n");
    };

    const checkState = (
      conformance: Array<{ id: string; text: string }>,
      acceptance: Array<{ id: string; text: string }>,
      relPath: string | null,
    ) => {
      const [, tree] = plainFileParser(appFile, [tmpDir], {
        testDir: testRoot,
      });
      const specs = getFunctionalSpecs(tree);
      assert.deepStrictEqual(specs, [
        {
          id: "greet",
          markdown: "Say hello.",
          linked_resources: [],
          conformance_tests: conformance.map((s) => ({
            id: s.id,
            text: s.text,
            linked_resources: [],
          })),
          acceptance_tests: acceptance.map((s) => ({
            id: s.id,
            text: s.text,
            linked_resources: [],
          })),
        },
      ]);
      const expectedFiles = relPath
        ? { [relPath]: { module: "app", func_id: "greet" } }
        : {};
      assert.deepStrictEqual(tree[TEST_PLAIN_FILES], expectedFiles);
    };

    // Start without tests
    checkState([], [], null);

    // Create tests/app/greet.plain binding only acceptance quiet
    const greetTest = path.join(testRoot, "app", "greet.plain");
    writeFile(
      greetTest,
      makeTestFile([], [{ id: "quiet", text: "No sound." }]),
    );
    checkState(
      [],
      [{ id: "quiet", text: "No sound." }],
      "tests/app/greet.plain",
    );

    // Prepend conformance hi
    writeFile(
      greetTest,
      makeTestFile(
        [{ id: "hi", text: "Say hi." }],
        [{ id: "quiet", text: "No sound." }],
      ),
    );
    checkState(
      [{ id: "hi", text: "Say hi." }],
      [{ id: "quiet", text: "No sound." }],
      "tests/app/greet.plain",
    );

    // Append conformance bye
    writeFile(
      greetTest,
      makeTestFile(
        [
          { id: "hi", text: "Say hi." },
          { id: "bye", text: "Say bye." },
        ],
        [{ id: "quiet", text: "No sound." }],
      ),
    );
    checkState(
      [
        { id: "hi", text: "Say hi." },
        { id: "bye", text: "Say bye." },
      ],
      [{ id: "quiet", text: "No sound." }],
      "tests/app/greet.plain",
    );

    // Change hi text to Say ho.
    writeFile(
      greetTest,
      makeTestFile(
        [
          { id: "hi", text: "Say ho." },
          { id: "bye", text: "Say bye." },
        ],
        [{ id: "quiet", text: "No sound." }],
      ),
    );
    checkState(
      [
        { id: "hi", text: "Say ho." },
        { id: "bye", text: "Say bye." },
      ],
      [{ id: "quiet", text: "No sound." }],
      "tests/app/greet.plain",
    );

    // Rename hi to ho
    writeFile(
      greetTest,
      makeTestFile(
        [
          { id: "ho", text: "Say ho." },
          { id: "bye", text: "Say bye." },
        ],
        [{ id: "quiet", text: "No sound." }],
      ),
    );
    checkState(
      [
        { id: "ho", text: "Say ho." },
        { id: "bye", text: "Say bye." },
      ],
      [{ id: "quiet", text: "No sound." }],
      "tests/app/greet.plain",
    );

    // Remove bye
    writeFile(
      greetTest,
      makeTestFile(
        [{ id: "ho", text: "Say ho." }],
        [{ id: "quiet", text: "No sound." }],
      ),
    );
    checkState(
      [{ id: "ho", text: "Say ho." }],
      [{ id: "quiet", text: "No sound." }],
      "tests/app/greet.plain",
    );

    // Rename file to tests/app/other.plain
    const otherTest = path.join(testRoot, "app", "other.plain");
    fs.renameSync(greetTest, otherTest);
    checkState(
      [{ id: "ho", text: "Say ho." }],
      [{ id: "quiet", text: "No sound." }],
      "tests/app/other.plain",
    );

    // Move to tests/app/nested/other.plain
    const nestedTest = path.join(testRoot, "app", "nested", "other.plain");
    fs.mkdirSync(path.dirname(nestedTest), { recursive: true });
    fs.renameSync(otherTest, nestedTest);
    checkState(
      [{ id: "ho", text: "Say ho." }],
      [{ id: "quiet", text: "No sound." }],
      "tests/app/nested/other.plain",
    );

    // Delete it
    fs.rmSync(nestedTest);
    checkState([], [], null);

    // Create tests/app/new.plain with only conformance one
    const newTest = path.join(testRoot, "app", "new.plain");
    writeFile(newTest, makeTestFile([{ id: "one", text: "First." }], []));
    checkState([{ id: "one", text: "First." }], [], "tests/app/new.plain");

    // Append acceptance two
    writeFile(
      newTest,
      makeTestFile(
        [{ id: "one", text: "First." }],
        [{ id: "two", text: "Second." }],
      ),
    );
    checkState(
      [{ id: "one", text: "First." }],
      [{ id: "two", text: "Second." }],
      "tests/app/new.plain",
    );

    // Remove tests recursively while populated
    fs.rmSync(testRoot, { recursive: true, force: true });
    checkState([], [], null);

    // Recreate tests/app empty
    fs.mkdirSync(path.join(testRoot, "app"), { recursive: true });
    checkState([], [], null);

    // Restore new.plain with only acceptance three
    writeFile(newTest, makeTestFile([], [{ id: "three", text: "Third." }]));
    checkState([], [{ id: "three", text: "Third." }], "tests/app/new.plain");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// conformance scenario coordinated-rename of plain:reuse-parses
test("conformance scenario coordinated-rename of plain:reuse-parses", () => {
  const tmpDir = makeTempDir("turri-reuse-coordinated-rename-");
  try {
    const appFile = path.join(tmpDir, "app.plain");
    const testRoot = path.join(tmpDir, "tests");
    const testFile = path.join(testRoot, "app", "example.plain");

    writeFile(
      appFile,
      [
        "***implementation reqs***",
        "",
        "- Use ink.",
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
      testFile,
      [
        "---",
        "module: app",
        "func_id: greet",
        "---",
        "***conformance tests***",
        "# hello",
        "Hello.",
        "",
      ].join("\n"),
    );

    const [, firstTree] = plainFileParser(appFile, [tmpDir], {
      testDir: testRoot,
    });
    assert.deepStrictEqual(getFunctionalSpecs(firstTree), [
      {
        id: "greet",
        markdown: "Say hello.",
        linked_resources: [],
        conformance_tests: [
          { id: "hello", text: "Hello.", linked_resources: [] },
        ],
        acceptance_tests: [],
      },
    ]);
    assert.deepStrictEqual(firstTree[TEST_PLAIN_FILES], {
      "tests/app/example.plain": { module: "app", func_id: "greet" },
    });

    writeFile(
      appFile,
      [
        "***implementation reqs***",
        "",
        "- Use ink.",
        "",
        "***functional specs***",
        "",
        "# farewell",
        "",
        "Say goodbye.",
        "",
      ].join("\n"),
    );
    writeFile(
      testFile,
      [
        "---",
        "module: app",
        "func_id: farewell",
        "---",
        "***conformance tests***",
        "# bye",
        "Goodbye.",
        "",
      ].join("\n"),
    );

    const [, secondTree] = plainFileParser(appFile, [tmpDir], {
      testDir: testRoot,
    });
    assert.deepStrictEqual(getFunctionalSpecs(secondTree), [
      {
        id: "farewell",
        markdown: "Say goodbye.",
        linked_resources: [],
        conformance_tests: [
          { id: "bye", text: "Goodbye.", linked_resources: [] },
        ],
        acceptance_tests: [],
      },
    ]);
    assert.deepStrictEqual(secondTree[TEST_PLAIN_FILES], {
      "tests/app/example.plain": { module: "app", func_id: "farewell" },
    });
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// conformance scenario search-order of plain:reuse-parses
test("conformance scenario search-order of plain:reuse-parses", () => {
  const tmpDir = makeTempDir("turri-reuse-search-order-");
  try {
    const appDir = path.join(tmpDir, "app");
    const redDir = path.join(tmpDir, "red");
    const skyDir = path.join(tmpDir, "sky");
    const appFile = path.join(appDir, "app.plain");
    const redStyle = path.join(redDir, "style.plain");
    const skyStyle = path.join(skyDir, "style.plain");

    writeFile(
      appFile,
      [
        "---",
        "imports: [style]",
        "---",
        "",
        "***functional specs***",
        "",
        "# go",
        "",
        "Go.",
        "",
      ].join("\n"),
    );
    writeFile(redStyle, "***implementation reqs***\n\n- Use red.\n");
    writeFile(skyStyle, "***implementation reqs***\n\n- Use sky.\n");

    const check = (dirs: string[], expectedReq: string) => {
      const [, tree] = plainFileParser(appFile, dirs);
      assert.deepStrictEqual(tree[NON_FUNCTIONAL_REQUIREMENTS], [
        { markdown: `- ${expectedReq}` },
      ]);
    };

    check([redDir, skyDir], "Use red.");
    check([skyDir, redDir], "Use sky.");
    check([redDir, skyDir], "Use red.");
    check([skyDir, redDir], "Use sky.");

    fs.rmSync(redStyle);
    check([redDir, skyDir], "Use sky.");

    writeFile(redStyle, "***implementation reqs***\n\n- Use ink.\n");
    check([redDir, skyDir], "Use ink.");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// conformance scenario independent-trees of plain:reuse-parses
test("conformance scenario independent-trees of plain:reuse-parses", () => {
  const tmpDir = makeTempDir("turri-reuse-independent-trees-");
  try {
    const appFile = path.join(tmpDir, "app.plain");
    const redRoot = path.join(tmpDir, "red");
    const skyRoot = path.join(tmpDir, "sky");

    writeFile(
      path.join(tmpDir, "core.plain"),
      [
        "***implementation reqs***",
        "",
        "- Core impl.",
        "",
        "***functional specs***",
        "",
        "# start",
        "",
        "Begin.",
        "",
      ].join("\n"),
    );
    writeFile(
      appFile,
      [
        "---",
        "base: [core]",
        "---",
        "",
        "***implementation reqs***",
        "",
        "- App impl.",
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
      path.join(redRoot, "app", "greet.plain"),
      [
        "---",
        "module: app",
        "func_id: greet",
        "---",
        "***conformance tests***",
        "# red",
        "Red.",
        "",
      ].join("\n"),
    );
    writeFile(
      path.join(skyRoot, "app", "greet.plain"),
      [
        "---",
        "module: app",
        "func_id: greet",
        "---",
        "***conformance tests***",
        "# sky",
        "Sky.",
        "",
      ].join("\n"),
    );

    // Parse with red and mutate everything returned
    const [, redTree, redBases] = plainFileParser(appFile, [tmpDir], {
      testDir: redRoot,
    });
    const redSpecs = getFunctionalSpecs(redTree);
    redSpecs[0].markdown = "CORRUPTED";
    redSpecs[0].conformance_tests[0].text = "CORRUPTED";
    const redInherited = redTree["base functional specs"] as Array<{
      markdown: string;
    }>;
    assert.ok(redInherited[0]);
    redInherited[0].markdown = "CORRUPTED";
    (redTree[TEST_PLAIN_FILES] as Record<string, unknown>)["corrupted"] = {
      module: "x",
      func_id: "y",
    };
    redBases.push("corrupted");

    const verify = (
      root: string | undefined,
      expectedScenario: { id: string; text: string; relPath: string } | null,
    ) => {
      const [name, tree, bases] = root
        ? plainFileParser(appFile, [tmpDir], { testDir: root })
        : plainFileParser(appFile, [tmpDir]);
      assert.strictEqual(name, "app");
      assert.deepStrictEqual(bases, ["core"]);
      assert.deepStrictEqual(getFunctionalSpecs(tree), [
        {
          id: "greet",
          markdown: "Say hello.",
          linked_resources: [],
          conformance_tests: expectedScenario
            ? [
                {
                  id: expectedScenario.id,
                  text: expectedScenario.text,
                  linked_resources: [],
                },
              ]
            : [],
          acceptance_tests: [],
        },
      ]);
      assert.deepStrictEqual(getInheritedFunctionalSpecs(tree), [
        {
          module: "core",
          funcId: "start",
          spec: "Begin.",
          conformanceTests: [],
          acceptanceTests: [],
        },
      ]);
      if (expectedScenario) {
        assert.deepStrictEqual(tree[TEST_PLAIN_FILES], {
          [expectedScenario.relPath]: { module: "app", func_id: "greet" },
        });
      } else {
        assert.strictEqual(TEST_PLAIN_FILES in tree, false);
      }
    };

    verify(skyRoot, {
      id: "sky",
      text: "Sky.",
      relPath: "sky/app/greet.plain",
    });
    verify(undefined, null);
    verify(redRoot, {
      id: "red",
      text: "Red.",
      relPath: "red/app/greet.plain",
    });
    verify(skyRoot, {
      id: "sky",
      text: "Sky.",
      relPath: "sky/app/greet.plain",
    });
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// acceptance scenario scenario-repair of plain:reuse-parses
test("acceptance scenario scenario-repair of plain:reuse-parses", () => {
  const tmpDir = makeTempDir("turri-reuse-scenario-repair-");
  try {
    const appFile = path.join(tmpDir, "app.plain");
    const testRoot = path.join(tmpDir, "tests");
    const fileA = path.join(testRoot, "app", "a.plain");
    const fileB = path.join(testRoot, "app", "b.plain");

    writeFile(
      appFile,
      [
        "***implementation reqs***",
        "",
        "- Use ink.",
        "",
        "***functional specs***",
        "",
        "# greet",
        "",
        "Say hello.",
        "",
      ].join("\n"),
    );

    const parseRequired = () =>
      plainFileParser(appFile, [tmpDir], {
        testDir: testRoot,
        requireTestPlainFiles: true,
      });

    // 1. Initially absent tests
    assert.throws(parseRequired, (err: unknown) => {
      assert.ok(err instanceof Error);
      assert.match(
        err.message,
        /Functionality app:greet has no test plain file/,
      );
      return true;
    });

    // 2. Create tests/app/a.plain
    writeFile(
      fileA,
      [
        "---",
        "module: app",
        "func_id: greet",
        "---",
        "***conformance tests***",
        "# first",
        "Say hi.",
        "",
      ].join("\n"),
    );
    const [, tree2] = parseRequired();
    assert.deepStrictEqual(getFunctionalSpecs(tree2), [
      {
        id: "greet",
        markdown: "Say hello.",
        linked_resources: [],
        conformance_tests: [
          { id: "first", text: "Say hi.", linked_resources: [] },
        ],
        acceptance_tests: [],
      },
    ]);
    assert.deepStrictEqual(tree2[TEST_PLAIN_FILES], {
      "tests/app/a.plain": { module: "app", func_id: "greet" },
    });

    // 3. Change binding to app:lost
    writeFile(
      fileA,
      [
        "---",
        "module: app",
        "func_id: lost",
        "---",
        "***conformance tests***",
        "# first",
        "Say hi.",
        "",
      ].join("\n"),
    );
    assert.throws(parseRequired, (err: unknown) => {
      assert.ok(err instanceof Error);
      assert.match(err.message, /lost/);
      assert.match(err.message, /tests\/app\/a\.plain/);
      return true;
    });

    // 4. Restore greet and add b.plain with duplicate first
    writeFile(
      fileA,
      [
        "---",
        "module: app",
        "func_id: greet",
        "---",
        "***conformance tests***",
        "# first",
        "Say hi.",
        "",
      ].join("\n"),
    );
    writeFile(
      fileB,
      [
        "---",
        "module: app",
        "func_id: greet",
        "---",
        "***conformance tests***",
        "# first",
        "Duplicate.",
        "",
      ].join("\n"),
    );
    assert.throws(parseRequired, (err: unknown) => {
      assert.ok(err instanceof Error);
      assert.match(err.message, /Duplicate scenario-id `first`/);
      assert.match(err.message, /app:greet/);
      assert.match(err.message, /tests\/app\/a\.plain/);
      assert.match(err.message, /tests\/app\/b\.plain/);
      return true;
    });

    // 5. Change b to acceptance other
    writeFile(
      fileB,
      [
        "---",
        "module: app",
        "func_id: greet",
        "---",
        "***acceptance tests***",
        "# other",
        "Say no.",
        "",
      ].join("\n"),
    );
    const [, tree5] = parseRequired();
    assert.deepStrictEqual(getFunctionalSpecs(tree5), [
      {
        id: "greet",
        markdown: "Say hello.",
        linked_resources: [],
        conformance_tests: [
          { id: "first", text: "Say hi.", linked_resources: [] },
        ],
        acceptance_tests: [
          { id: "other", text: "Say no.", linked_resources: [] },
        ],
      },
    ]);
    assert.deepStrictEqual(tree5[TEST_PLAIN_FILES], {
      "tests/app/a.plain": { module: "app", func_id: "greet" },
      "tests/app/b.plain": { module: "app", func_id: "greet" },
    });

    // 6. Delete both files
    fs.rmSync(fileA);
    fs.rmSync(fileB);
    assert.throws(parseRequired, (err: unknown) => {
      assert.ok(err instanceof Error);
      assert.match(
        err.message,
        /Functionality app:greet has no test plain file/,
      );
      return true;
    });
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// acceptance scenario dependency-repair of plain:reuse-parses
test("acceptance scenario dependency-repair of plain:reuse-parses", () => {
  const tmpDir = makeTempDir("turri-reuse-dep-repair-");
  try {
    const coreFile = path.join(tmpDir, "core.plain");
    const styleFile = path.join(tmpDir, "style.plain");
    const appFile = path.join(tmpDir, "app.plain");

    const writeCore = (body: string) =>
      writeFile(
        coreFile,
        [
          "***implementation reqs***",
          "",
          "- Core impl.",
          "",
          "***functional specs***",
          "",
          "# start",
          "",
          body,
          "",
        ].join("\n"),
      );

    writeCore("Begin.");
    writeFile(styleFile, "***implementation reqs***\n\n- Use ink.\n");
    writeFile(
      appFile,
      [
        "---",
        "base: [core]",
        "imports: [style]",
        "---",
        "",
        "***functional specs***",
        "",
        "# greet",
        "",
        "Say hello.",
        "",
      ].join("\n"),
    );

    const [, tree1] = plainFileParser(appFile, [tmpDir]);
    assert.deepStrictEqual(getInheritedFunctionalSpecs(tree1), [
      {
        module: "core",
        funcId: "start",
        spec: "Begin.",
        conformanceTests: [],
        acceptanceTests: [],
      },
    ]);
    assert.deepStrictEqual(tree1[NON_FUNCTIONAL_REQUIREMENTS], [
      { markdown: "- Use ink." },
    ]);

    // Delete core.plain
    fs.rmSync(coreFile);
    assert.throws(
      () => plainFileParser(appFile, [tmpDir]),
      (err: unknown) => {
        assert.ok(err instanceof Error);
        assert.strictEqual(err.name, "ModuleDoesNotExistError");
        assert.strictEqual(err.message, "Module does not exist (core).");
        return true;
      },
    );

    // Recreate core.plain with Again.
    writeCore("Again.");
    const [, tree2] = plainFileParser(appFile, [tmpDir]);
    assert.deepStrictEqual(getInheritedFunctionalSpecs(tree2), [
      {
        module: "core",
        funcId: "start",
        spec: "Again.",
        conformanceTests: [],
        acceptanceTests: [],
      },
    ]);

    // Delete style.plain
    fs.rmSync(styleFile);
    assert.throws(
      () => plainFileParser(appFile, [tmpDir]),
      (err: unknown) => {
        assert.ok(err instanceof Error);
        assert.match(err.message, /style/);
        return true;
      },
    );

    // Restore style.plain with Use dye.
    writeFile(styleFile, "***implementation reqs***\n\n- Use dye.\n");
    const [, tree3] = plainFileParser(appFile, [tmpDir]);
    assert.deepStrictEqual(tree3[NON_FUNCTIONAL_REQUIREMENTS], [
      { markdown: "- Use dye." },
    ]);
    assert.deepStrictEqual(getInheritedFunctionalSpecs(tree3), [
      {
        module: "core",
        funcId: "start",
        spec: "Again.",
        conformanceTests: [],
        acceptanceTests: [],
      },
    ]);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// acceptance scenario syntax-and-repair of plain:reuse-parses
test("acceptance scenario syntax-and-repair of plain:reuse-parses", () => {
  const tmpDir = makeTempDir("turri-reuse-syntax-repair-");
  try {
    const appFile = path.join(tmpDir, "app.plain");
    const writeApp = (heading: string, body: string) =>
      writeFile(
        appFile,
        [
          "***implementation reqs***",
          "",
          "- Use ink.",
          "",
          "***functional specs***",
          "",
          `# ${heading}`,
          "",
          body,
          "",
        ].join("\n"),
      );

    writeApp("greet", "Say hello.");
    const [, tree1] = plainFileParser(appFile, [tmpDir]);
    assert.deepStrictEqual(getFunctionalSpecs(tree1), [
      {
        id: "greet",
        markdown: "Say hello.",
        linked_resources: [],
        conformance_tests: [],
        acceptance_tests: [],
      },
    ]);

    writeApp("Bad_ID", "Say hello.");
    assert.throws(
      () => plainFileParser(appFile, [tmpDir]),
      (err: unknown) => {
        assert.ok(err instanceof Error);
        assert.strictEqual(err.name, "PlainSyntaxError");
        assert.match(err.message, /Invalid func-id/);
        assert.match(err.message, /Bad_ID/);
        return true;
      },
    );

    writeApp("wave", "Wave twice.");
    const [, tree2] = plainFileParser(appFile, [tmpDir]);
    assert.deepStrictEqual(tree2[NON_FUNCTIONAL_REQUIREMENTS], [
      { markdown: "- Use ink." },
    ]);
    assert.deepStrictEqual(getFunctionalSpecs(tree2), [
      {
        id: "wave",
        markdown: "Wave twice.",
        linked_resources: [],
        conformance_tests: [],
        acceptance_tests: [],
      },
    ]);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// acceptance scenario missing-entry-repair of plain:reuse-parses
test("acceptance scenario missing-entry-repair of plain:reuse-parses", () => {
  const tmpDir = makeTempDir("turri-reuse-missing-entry-");
  try {
    const appFile = path.join(tmpDir, "app.plain");
    writeFile(
      appFile,
      [
        "***implementation reqs***",
        "",
        "- Use ink.",
        "",
        "***functional specs***",
        "",
        "# greet",
        "",
        "Say hello.",
        "",
      ].join("\n"),
    );

    const [, tree1] = plainFileParser(appFile, [tmpDir]);
    assert.deepStrictEqual(getFunctionalSpecs(tree1), [
      {
        id: "greet",
        markdown: "Say hello.",
        linked_resources: [],
        conformance_tests: [],
        acceptance_tests: [],
      },
    ]);

    fs.rmSync(appFile);
    assert.throws(
      () => plainFileParser(appFile, [tmpDir]),
      (err: unknown) => {
        assert.ok(err instanceof Error);
        assert.strictEqual(err.name, "ModuleDoesNotExistError");
        assert.strictEqual(err.message, "Module does not exist (app).");
        return true;
      },
    );

    writeFile(
      appFile,
      [
        "***implementation reqs***",
        "",
        "- Use ink.",
        "",
        "***functional specs***",
        "",
        "# wave",
        "",
        "Wave twice.",
        "",
      ].join("\n"),
    );
    const [, tree2] = plainFileParser(appFile, [tmpDir]);
    assert.deepStrictEqual(getFunctionalSpecs(tree2), [
      {
        id: "wave",
        markdown: "Wave twice.",
        linked_resources: [],
        conformance_tests: [],
        acceptance_tests: [],
      },
    ]);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// acceptance scenario nested-include-repair of plain:reuse-parses
test("acceptance scenario nested-include-repair of plain:reuse-parses", () => {
  const tmpDir = makeTempDir("turri-reuse-nested-include-");
  try {
    const appFile = path.join(tmpDir, "app.plain");
    const outerFile = path.join(tmpDir, "outer.txt");
    const innerFile = path.join(tmpDir, "nested", "word.txt");

    writeFile(outerFile, "{% include 'nested/word.txt' %}");
    writeFile(
      appFile,
      [
        "***implementation reqs***",
        "",
        "- Use ink.",
        "",
        "***functional specs***",
        "",
        "# greet",
        "",
        "{% include 'outer.txt' %}",
        "",
      ].join("\n"),
    );

    const expectMissing = () => {
      assert.throws(
        () => plainFileParser(appFile, [tmpDir]),
        (err: unknown) => {
          assert.ok(err instanceof Error);
          assert.match(err.message, /word\.txt/);
          return true;
        },
      );
    };

    const expectBody = (expected: string) => {
      const [, tree] = plainFileParser(appFile, [tmpDir]);
      assert.deepStrictEqual(getFunctionalSpecs(tree), [
        {
          id: "greet",
          markdown: expected,
          linked_resources: [],
          conformance_tests: [],
          acceptance_tests: [],
        },
      ]);
    };

    expectMissing();

    writeFile(innerFile, "Hello.");
    expectBody("Hello.");

    writeFile(innerFile, "World.");
    expectBody("World.");

    fs.rmSync(innerFile);
    expectMissing();

    writeFile(innerFile, "Again.");
    expectBody("Again.");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// acceptance scenario directory-shadows-guide of plain:reuse-parses
test("acceptance scenario directory-shadows-guide of plain:reuse-parses", () => {
  const tmpDir = makeTempDir("turri-reuse-dir-shadows-");
  try {
    const appDir = path.join(tmpDir, "entry");
    const templateDir = path.join(tmpDir, "tpl");
    const appFile = path.join(appDir, "app.plain");
    const localGuide = path.join(appDir, "guide.md");
    const templateGuide = path.join(templateDir, "guide.md");
    const dirs = [appDir, templateDir];

    writeFile(templateGuide, "# Template Guide\n");
    writeFile(
      appFile,
      [
        "***implementation reqs***",
        "",
        "- Use ink.",
        "",
        "***functional specs***",
        "",
        "# greet",
        "",
        "See [Guide](guide.md).",
        "",
      ].join("\n"),
    );

    const checkSuccess = (expectedPath: string) => {
      const [, tree] = plainFileParser(appFile, dirs);
      const specs = getFunctionalSpecs(tree);
      assert.strictEqual(specs.length, 1);
      assert.deepStrictEqual(specs[0].linked_resources, [
        { text: "Guide", target: "guide.md" },
      ]);
      assert.strictEqual(resourceFile("guide.md", dirs), expectedPath);
    };

    // 1. Only template folder has guide.md
    checkSuccess(templateGuide);

    // 2. Create local guide.md directory
    fs.mkdirSync(localGuide);
    assert.throws(
      () => plainFileParser(appFile, dirs),
      (err: unknown) => {
        assert.ok(err instanceof Error);
        assert.strictEqual(err.name, "PlainSyntaxError");
        assert.match(err.message, /Plain syntax error: Link guide\.md/);
        assert.ok(
          err.message.includes(`must be a file (resolved to ${localGuide}).`),
          `unexpected message: ${err.message}`,
        );
        return true;
      },
    );

    // 3. Remove local guide.md directory
    fs.rmSync(localGuide, { recursive: true, force: true });
    checkSuccess(templateGuide);

    // 4. Create local regular guide.md
    writeFile(localGuide, "# Local Guide\n");
    checkSuccess(localGuide);

    // 5. Delete local regular guide.md
    fs.rmSync(localGuide);
    checkSuccess(templateGuide);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// acceptance scenario option-separation of plain:reuse-parses
test("acceptance scenario option-separation of plain:reuse-parses", () => {
  const tmpDir = makeTempDir("turri-reuse-option-sep-");
  try {
    const appFile = path.join(tmpDir, "app.plain");
    const testRoot = path.join(tmpDir, "tests");
    fs.mkdirSync(testRoot, { recursive: true });

    writeFile(
      appFile,
      [
        "***implementation reqs***",
        "",
        "- Use ink.",
        "",
        "***functional specs***",
        "",
        "# greet",
        "",
        "Say hello.",
        "",
      ].join("\n"),
    );

    for (let i = 0; i < 2; i += 1) {
      const [, tree] = plainFileParser(appFile, [tmpDir], {
        testDir: testRoot,
      });
      assert.deepStrictEqual(getFunctionalSpecs(tree), [
        {
          id: "greet",
          markdown: "Say hello.",
          linked_resources: [],
          conformance_tests: [],
          acceptance_tests: [],
        },
      ]);
      assert.deepStrictEqual(tree[TEST_PLAIN_FILES], {});

      assert.throws(
        () =>
          plainFileParser(appFile, [tmpDir], {
            testDir: testRoot,
            requireTestPlainFiles: true,
          }),
        (err: unknown) => {
          assert.ok(err instanceof Error);
          assert.match(
            err.message,
            /Functionality app:greet has no test plain file/,
          );
          return true;
        },
      );
    }

    const draftFile = path.join(tmpDir, "draft.plain");
    writeFile(draftFile, "***implementation reqs***\n\n- Use ink.\n");

    for (let i = 0; i < 2; i += 1) {
      const [name, tree, bases] = plainFileParser(draftFile, [tmpDir], {
        allowNoFunctionalities: true,
      });
      assert.strictEqual(name, "draft");
      assert.deepStrictEqual(bases, []);
      assert.deepStrictEqual(tree[NON_FUNCTIONAL_REQUIREMENTS], [
        { markdown: "- Use ink." },
      ]);
      assert.deepStrictEqual(getFunctionalSpecs(tree), []);

      assert.throws(
        () => plainFileParser(draftFile, [tmpDir]),
        (err: unknown) => {
          assert.ok(err instanceof Error);
          assert.strictEqual(err.name, "MissingFunctionalitiesError");
          return true;
        },
      );
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// acceptance scenario nested-target-lifecycle of plain:reuse-parses
test("acceptance scenario nested-target-lifecycle of plain:reuse-parses", () => {
  function runTargetLifecycle(precreateDirs: boolean): void {
    const tmpDir = makeTempDir("turri-reuse-nested-target-");
    try {
      const appFile = path.join(tmpDir, "app.plain");
      const testRoot = path.join(tmpDir, "tests");
      const targetFile = path.join(
        tmpDir,
        "resources",
        "provider",
        "openapi.yaml",
      );

      if (precreateDirs) {
        fs.mkdirSync(path.dirname(targetFile), { recursive: true });
      }

      writeFile(
        appFile,
        [
          "***definitions***",
          "",
          "- :Api: is the API in [resources/provider/openapi.yaml](resources/provider/openapi.yaml).",
          "",
          "***implementation reqs***",
          "",
          "- Python.",
          "",
          "***functional specs***",
          "",
          "# call-the-api",
          "",
          "Call the :Api:.",
          "",
        ].join("\n"),
      );
      writeFile(
        path.join(testRoot, "app", "call-the-api.plain"),
        [
          "---",
          "module: app",
          "func_id: call-the-api",
          "---",
          "***conformance tests***",
          "# ok",
          "Calls the API.",
          "",
        ].join("\n"),
      );

      const parse = () =>
        plainFileParser(appFile, [tmpDir], { testDir: testRoot });

      // 1. Missing target fails
      assert.throws(parse, (err: unknown) => {
        assert.ok(err instanceof Error);
        assert.match(
          err.message,
          /Link resources\/provider\/openapi\.yaml does not exist/,
        );
        return true;
      });

      // 2. Create target -> succeeds and binds ok
      writeFile(targetFile, "openapi: 3.1.0\n");
      const [, tree] = parse();
      const specs = getFunctionalSpecs(tree);
      assert.strictEqual(specs.length, 1);
      assert.strictEqual(specs[0].id, "call-the-api");
      assert.deepStrictEqual(specs[0].conformance_tests, [
        { id: "ok", text: "Calls the API.", linked_resources: [] },
      ]);

      // 3. Delete only the file -> fails again
      fs.rmSync(targetFile);
      assert.throws(parse, (err: unknown) => {
        assert.ok(err instanceof Error);
        assert.match(
          err.message,
          /Link resources\/provider\/openapi\.yaml does not exist/,
        );
        return true;
      });
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }

  runTargetLifecycle(false);
  runTargetLifecycle(true);
});
