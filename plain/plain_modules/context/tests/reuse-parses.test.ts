// conformance tests of plain:reuse-parses
import assert from "node:assert/strict";
import { mkdirSync, renameSync, rmSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { expectNamedError, loadPlain, realPath, requireDefined, withTempDir, writeFixture } from "./support/plain.ts";

// conformance scenario scope-boundary of plain:reuse-parses
await test("scope-boundary: shares kept value within nested scope and recomputes in fresh outer scope", async () => {
  const { keptForParse, withParseCache } = await loadPlain();
  let evaluations = 0;

  const firstOuter = withParseCache(() => {
    const first = keptForParse("k", () => {
      evaluations += 1;
      return 1;
    });
    const nested = withParseCache(() =>
      keptForParse("k", () => {
        evaluations += 1;
        return 2;
      }),
    );
    return [first, nested];
  });

  const secondOuter = withParseCache(() =>
    keptForParse("k", () => {
      evaluations += 1;
      return 3;
    }),
  );

  assert.deepStrictEqual(firstOuter, [1, 1]);
  assert.strictEqual(secondOuter, 3);
  assert.strictEqual(evaluations, 2);
});

// conformance scenario entry-lifecycle of plain:reuse-parses
await test("entry-lifecycle: reflects every single entry edit for absolute, relative and basename lookups", async () => {
  const { ACCEPTANCE_TESTS, CONFORMANCE_TESTS, DEFINITIONS, FUNCTIONAL_REQUIREMENTS, NON_FUNCTIONAL_REQUIREMENTS, plainFileParser } = await loadPlain();

  const makeEntry = (tone: string, req: string, specs: Array<[string, string]>): string =>
    [
      "***definitions***",
      "",
      `- :Tone: ${tone}`,
      "",
      "***implementation reqs***",
      "",
      `- ${req}`,
      "",
      "***functional specs***",
      "",
      ...specs.flatMap(([id, body]) => [`# ${id}`, "", body, ""]),
    ].join("\n");

  const expectedTuple = (tone: string, req: string, specs: Array<[string, string]>): [string, Record<string, unknown>, string[]] => [
    "app",
    {
      [DEFINITIONS]: [{ markdown: `- :Tone: ${tone}` }],
      [NON_FUNCTIONAL_REQUIREMENTS]: [{ markdown: `- ${req}` }],
      [FUNCTIONAL_REQUIREMENTS]: specs.map(([id, body]) => ({
        id,
        markdown: body,
        linked_resources: [],
        [CONFORMANCE_TESTS]: [],
        [ACCEPTANCE_TESTS]: [],
      })),
    },
    [],
  ];

  const runLifecycle = (writeApp: (content: string) => void, parse: () => [string, Record<string, unknown>, string[]]): void => {
    writeApp(makeEntry("is soft.", "Use ink.", [["greet", "Say hello."]]));
    assert.deepStrictEqual(parse(), expectedTuple("is soft.", "Use ink.", [["greet", "Say hello."]]));

    writeApp(makeEntry("is soft.", "Use ink.", [["greet", "Say goodbye."]]));
    assert.deepStrictEqual(parse(), expectedTuple("is soft.", "Use ink.", [["greet", "Say goodbye."]]));

    writeApp(
      makeEntry("is soft.", "Use ink.", [
        ["greet", "Say goodbye."],
        ["wave", "Wave twice."],
      ]),
    );
    assert.deepStrictEqual(
      parse(),
      expectedTuple("is soft.", "Use ink.", [
        ["greet", "Say goodbye."],
        ["wave", "Wave twice."],
      ]),
    );

    writeApp(makeEntry("is soft.", "Use ink.", [["wave", "Wave twice."]]));
    assert.deepStrictEqual(parse(), expectedTuple("is soft.", "Use ink.", [["wave", "Wave twice."]]));

    writeApp(makeEntry("is soft.", "Use ink.", [["signal", "Wave twice."]]));
    assert.deepStrictEqual(parse(), expectedTuple("is soft.", "Use ink.", [["signal", "Wave twice."]]));

    writeApp(makeEntry("is loud.", "Use ink.", [["signal", "Wave twice."]]));
    assert.deepStrictEqual(parse(), expectedTuple("is loud.", "Use ink.", [["signal", "Wave twice."]]));

    writeApp(makeEntry("is loud.", "Use chalk.", [["signal", "Wave twice."]]));
    assert.deepStrictEqual(parse(), expectedTuple("is loud.", "Use chalk.", [["signal", "Wave twice."]]));
  };

  // 1. Absolute entry outside cwd
  await withTempDir("plain-reuse-abs-", (dir) => {
    const entry = path.join(dir, "app.plain");
    runLifecycle(
      (content) => writeFixture(dir, "app.plain", content),
      () => plainFileParser(entry, [dir]),
    );
  });

  // 2. Relative app.plain in cwd
  await withTempDir("plain-reuse-rel-", (dir) => {
    const prevCwd = process.cwd();
    process.chdir(dir);
    try {
      runLifecycle(
        (content) => writeFixture(dir, "app.plain", content),
        () => plainFileParser("app.plain", [dir]),
      );
    } finally {
      process.chdir(prevCwd);
    }
  });

  // 3. Basename app.plain found only through a supplied template folder
  await withTempDir("plain-reuse-base-", (dir) => {
    const tplDir = path.join(dir, "templates");
    mkdirSync(tplDir, { recursive: true });
    runLifecycle(
      (content) => writeFixture(tplDir, "app.plain", content),
      () => plainFileParser("app.plain", [tplDir]),
    );
  });
});

// conformance scenario immediate-equal-length of plain:reuse-parses
await test("immediate-equal-length: detects immediate same-length edit on absolute entry outside cwd", async () => {
  const { NON_FUNCTIONAL_REQUIREMENTS, getFunctionalSpecs, plainFileParser, sectionMarkdown } = await loadPlain();

  await withTempDir("plain-reuse-eqlen-", (dir) => {
    const makeDoc = (color: string): string =>
      ["***implementation reqs***", "", "- Use ink.", "", "***functional specs***", "", "# paint", "", `Print ${color}.`].join("\n");

    const entry = writeFixture(dir, "app.plain", makeDoc("red"));
    const [, firstTree] = plainFileParser(entry, [dir]);
    assert.strictEqual(requireDefined(getFunctionalSpecs(firstTree)[0], "Expected paint").markdown, "Print red.");
    assert.deepStrictEqual(sectionMarkdown(firstTree, NON_FUNCTIONAL_REQUIREMENTS), ["- Use ink."]);

    writeFixture(dir, "app.plain", makeDoc("sky"));
    const [, secondTree] = plainFileParser(entry, [dir]);
    const specs = getFunctionalSpecs(secondTree);
    assert.strictEqual(specs.length, 1);
    const paint = requireDefined(specs[0], "Expected paint");
    assert.strictEqual(paint.id, "paint");
    assert.strictEqual(paint.markdown, "Print sky.");
    assert.deepStrictEqual(sectionMarkdown(secondTree, NON_FUNCTIONAL_REQUIREMENTS), ["- Use ink."]);
  });
});

// conformance scenario recursive-import-edits of plain:reuse-parses
await test("recursive-import-edits: reflects edits in direct and nested imported templates", async () => {
  const { DEFINITIONS, NON_FUNCTIONAL_REQUIREMENTS, definitionText, getFunctionalSpecs, plainFileParser, sectionMarkdown } = await loadPlain();

  await withTempDir("plain-reuse-imports-", (dir) => {
    writeFixture(dir, "style.plain", "***implementation reqs***\n\n- Use ink.\n");
    writeFixture(dir, "shared.plain", "---\nimports: [style]\n---\n\n***definitions***\n\n- :Tone: is soft.\n");
    const entry = writeFixture(dir, "app.plain", ["---", "imports: [shared]", "---", "", "***functional specs***", "", "# greet", "", "Say hello."].join("\n"));

    const checkState = (expectedToneBody: string, expectedReq: string): void => {
      const [, tree] = plainFileParser(entry, [dir]);
      const defs = sectionMarkdown(tree, DEFINITIONS);
      assert.strictEqual(defs.length, 1);
      assert.strictEqual(definitionText(requireDefined(defs[0], "Expected Tone")), expectedToneBody);
      assert.deepStrictEqual(sectionMarkdown(tree, NON_FUNCTIONAL_REQUIREMENTS), [`- ${expectedReq}`]);
      const specs = getFunctionalSpecs(tree);
      assert.strictEqual(specs.length, 1);
      assert.strictEqual(requireDefined(specs[0], "Expected greet").markdown, "Say hello.");
    };

    checkState("is soft.", "Use ink.");

    writeFixture(dir, "shared.plain", "---\nimports: [style]\n---\n\n***definitions***\n\n- :Tone: is loud.\n");
    checkState("is loud.", "Use ink.");

    writeFixture(dir, "style.plain", "***implementation reqs***\n\n- Use dye.\n");
    checkState("is loud.", "Use dye.");
  });
});

// conformance scenario ancestor-edits of plain:reuse-parses
await test("ancestor-edits: reflects edits in grandparent and parent base modules", async () => {
  const { DEFINITIONS, getFunctionalSpecs, getInheritedFunctionalSpecs, plainFileParser, sectionMarkdown } = await loadPlain();

  await withTempDir("plain-reuse-ancestors-", (dir) => {
    const writeRoot = (body: string): void => {
      writeFixture(dir, "root.plain", ["***implementation reqs***", "", "- Root req.", "", "***functional specs***", "", "# start", "", body].join("\n"));
    };
    const writeBase = (tone: string, body: string): void => {
      writeFixture(
        dir,
        "base.plain",
        [
          "---",
          "base: root",
          'exported_concepts: [":Tone:"]',
          "---",
          "",
          "***definitions***",
          "",
          `- :Tone: ${tone}`,
          "",
          "***implementation reqs***",
          "",
          "- Base req.",
          "",
          "***functional specs***",
          "",
          "# wave",
          "",
          body,
        ].join("\n"),
      );
    };

    writeRoot("Open.");
    writeBase("is soft.", "Wave once.");
    const entry = writeFixture(
      dir,
      "app.plain",
      ["---", "base: base", "---", "", "***implementation reqs***", "", "- App req.", "", "***functional specs***", "", "# greet", "", "Say hello."].join("\n"),
    );

    const checkState = (rootBody: string, baseBody: string, tone: string): void => {
      const [, tree, bases] = plainFileParser(entry, [dir]);
      assert.deepStrictEqual(bases, ["base"]);
      assert.deepStrictEqual(
        getInheritedFunctionalSpecs(tree).map((s) => [s.module, s.funcId, s.spec]),
        [
          ["root", "start", rootBody],
          ["base", "wave", baseBody],
        ],
      );
      assert.deepStrictEqual(sectionMarkdown(tree, DEFINITIONS), [`- :Tone: ${tone}`]);
      const local = getFunctionalSpecs(tree);
      assert.strictEqual(local.length, 1);
      assert.strictEqual(requireDefined(local[0], "Expected greet").markdown, "Say hello.");
    };

    checkState("Open.", "Wave once.", "is soft.");

    writeRoot("Begin.");
    checkState("Begin.", "Wave once.", "is soft.");

    writeBase("is soft.", "Wave twice.");
    checkState("Begin.", "Wave twice.", "is soft.");

    writeBase("is loud.", "Wave twice.");
    checkState("Begin.", "Wave twice.", "is loud.");
  });
});

// conformance scenario binding-lifecycle of plain:reuse-parses
await test("binding-lifecycle: reflects every test file creation, edit, rename, move and deletion", async () => {
  const { ACCEPTANCE_TESTS, CONFORMANCE_TESTS, TEST_PLAIN_FILES, getFunctionalSpecs, plainFileParser } = await loadPlain();

  await withTempDir("plain-reuse-binding-", (dir) => {
    const entry = writeFixture(
      dir,
      "app.plain",
      ["***implementation reqs***", "", "- Use Node.", "", "***functional specs***", "", "# greet", "", "Say hello."].join("\n"),
    );
    const testRoot = path.join(dir, "tests");

    const check = (conformance: Array<[string, string]>, acceptance: Array<[string, string]>, mappedRelPath: string | null): void => {
      const [, tree] = plainFileParser(entry, [dir], { testDir: testRoot });
      const go = requireDefined(getFunctionalSpecs(tree)[0], "Expected greet");
      assert.strictEqual(go.markdown, "Say hello.");
      assert.deepStrictEqual(
        go[CONFORMANCE_TESTS],
        conformance.map(([id, text]) => ({ id, text, linked_resources: [] })),
      );
      assert.deepStrictEqual(
        go[ACCEPTANCE_TESTS],
        acceptance.map(([id, text]) => ({ id, text, linked_resources: [] })),
      );
      assert.deepStrictEqual(tree[TEST_PLAIN_FILES], mappedRelPath === null ? {} : { [mappedRelPath]: { module: "app", func_id: "greet" } });
    };

    check([], [], null);

    writeFixture(
      dir,
      path.join("tests", "app", "greet.plain"),
      ["---", "module: app", "func_id: greet", "---", "***acceptance tests***", "# quiet", "No sound."].join("\n"),
    );
    check([], [["quiet", "No sound."]], "tests/app/greet.plain");

    writeFixture(
      dir,
      path.join("tests", "app", "greet.plain"),
      ["---", "module: app", "func_id: greet", "---", "***conformance tests***", "# hi", "Say hi.", "***acceptance tests***", "# quiet", "No sound."].join(
        "\n",
      ),
    );
    check([["hi", "Say hi."]], [["quiet", "No sound."]], "tests/app/greet.plain");

    writeFixture(
      dir,
      path.join("tests", "app", "greet.plain"),
      [
        "---",
        "module: app",
        "func_id: greet",
        "---",
        "***conformance tests***",
        "# hi",
        "Say hi.",
        "# bye",
        "Say bye.",
        "***acceptance tests***",
        "# quiet",
        "No sound.",
      ].join("\n"),
    );
    check(
      [
        ["hi", "Say hi."],
        ["bye", "Say bye."],
      ],
      [["quiet", "No sound."]],
      "tests/app/greet.plain",
    );

    writeFixture(
      dir,
      path.join("tests", "app", "greet.plain"),
      [
        "---",
        "module: app",
        "func_id: greet",
        "---",
        "***conformance tests***",
        "# hi",
        "Say ho.",
        "# bye",
        "Say bye.",
        "***acceptance tests***",
        "# quiet",
        "No sound.",
      ].join("\n"),
    );
    check(
      [
        ["hi", "Say ho."],
        ["bye", "Say bye."],
      ],
      [["quiet", "No sound."]],
      "tests/app/greet.plain",
    );

    writeFixture(
      dir,
      path.join("tests", "app", "greet.plain"),
      [
        "---",
        "module: app",
        "func_id: greet",
        "---",
        "***conformance tests***",
        "# ho",
        "Say ho.",
        "# bye",
        "Say bye.",
        "***acceptance tests***",
        "# quiet",
        "No sound.",
      ].join("\n"),
    );
    check(
      [
        ["ho", "Say ho."],
        ["bye", "Say bye."],
      ],
      [["quiet", "No sound."]],
      "tests/app/greet.plain",
    );

    writeFixture(
      dir,
      path.join("tests", "app", "greet.plain"),
      ["---", "module: app", "func_id: greet", "---", "***conformance tests***", "# ho", "Say ho.", "***acceptance tests***", "# quiet", "No sound."].join(
        "\n",
      ),
    );
    check([["ho", "Say ho."]], [["quiet", "No sound."]], "tests/app/greet.plain");

    renameSync(path.join(dir, "tests", "app", "greet.plain"), path.join(dir, "tests", "app", "other.plain"));
    check([["ho", "Say ho."]], [["quiet", "No sound."]], "tests/app/other.plain");

    mkdirSync(path.join(dir, "tests", "app", "nested"), { recursive: true });
    renameSync(path.join(dir, "tests", "app", "other.plain"), path.join(dir, "tests", "app", "nested", "other.plain"));
    check([["ho", "Say ho."]], [["quiet", "No sound."]], "tests/app/nested/other.plain");

    rmSync(path.join(dir, "tests", "app", "nested", "other.plain"));
    check([], [], null);

    writeFixture(
      dir,
      path.join("tests", "app", "new.plain"),
      ["---", "module: app", "func_id: greet", "---", "***conformance tests***", "# one", "First."].join("\n"),
    );
    check([["one", "First."]], [], "tests/app/new.plain");

    writeFixture(
      dir,
      path.join("tests", "app", "new.plain"),
      ["---", "module: app", "func_id: greet", "---", "***conformance tests***", "# one", "First.", "***acceptance tests***", "# two", "Second."].join("\n"),
    );
    check([["one", "First."]], [["two", "Second."]], "tests/app/new.plain");

    rmSync(testRoot, { recursive: true, force: true });
    check([], [], null);

    mkdirSync(path.join(dir, "tests", "app"), { recursive: true });
    check([], [], null);

    writeFixture(
      dir,
      path.join("tests", "app", "new.plain"),
      ["---", "module: app", "func_id: greet", "---", "***acceptance tests***", "# three", "Third."].join("\n"),
    );
    check([], [["three", "Third."]], "tests/app/new.plain");
  });
});

// conformance scenario coordinated-rename of plain:reuse-parses
await test("coordinated-rename: updates spec and bound test file together on next parse", async () => {
  const { ACCEPTANCE_TESTS, CONFORMANCE_TESTS, TEST_PLAIN_FILES, getFunctionalSpecs, plainFileParser } = await loadPlain();

  await withTempDir("plain-reuse-rename-", (dir) => {
    const testRoot = path.join(dir, "tests");
    const entry = writeFixture(
      dir,
      "app.plain",
      ["***implementation reqs***", "", "- Use Node.", "", "***functional specs***", "", "# greet", "", "Say hello."].join("\n"),
    );
    writeFixture(
      dir,
      path.join("tests", "app", "example.plain"),
      ["---", "module: app", "func_id: greet", "---", "***conformance tests***", "# hello", "Hello."].join("\n"),
    );

    const [, firstTree] = plainFileParser(entry, [dir], { testDir: testRoot });
    const firstSpecs = getFunctionalSpecs(firstTree);
    assert.strictEqual(firstSpecs.length, 1);
    const greet = requireDefined(firstSpecs[0], "Expected greet");
    assert.strictEqual(greet.id, "greet");
    assert.strictEqual(greet.markdown, "Say hello.");
    assert.deepStrictEqual(greet[CONFORMANCE_TESTS], [{ id: "hello", text: "Hello.", linked_resources: [] }]);
    assert.deepStrictEqual(firstTree[TEST_PLAIN_FILES], {
      "tests/app/example.plain": { module: "app", func_id: "greet" },
    });

    writeFixture(
      dir,
      "app.plain",
      ["***implementation reqs***", "", "- Use Node.", "", "***functional specs***", "", "# farewell", "", "Say goodbye."].join("\n"),
    );
    writeFixture(
      dir,
      path.join("tests", "app", "example.plain"),
      ["---", "module: app", "func_id: farewell", "---", "***conformance tests***", "# bye", "Goodbye."].join("\n"),
    );

    const [, secondTree] = plainFileParser(entry, [dir], { testDir: testRoot });
    const secondSpecs = getFunctionalSpecs(secondTree);
    assert.strictEqual(secondSpecs.length, 1);
    const farewell = requireDefined(secondSpecs[0], "Expected farewell");
    assert.strictEqual(farewell.id, "farewell");
    assert.strictEqual(farewell.markdown, "Say goodbye.");
    assert.deepStrictEqual(farewell[CONFORMANCE_TESTS], [{ id: "bye", text: "Goodbye.", linked_resources: [] }]);
    assert.deepStrictEqual(farewell[ACCEPTANCE_TESTS], []);
    assert.deepStrictEqual(secondTree[TEST_PLAIN_FILES], {
      "tests/app/example.plain": { module: "app", func_id: "farewell" },
    });
  });
});

// conformance scenario search-order of plain:reuse-parses
await test("search-order: distinguishes template search order and removal/restoration", async () => {
  const { NON_FUNCTIONAL_REQUIREMENTS, plainFileParser, sectionMarkdown } = await loadPlain();

  await withTempDir("plain-reuse-order-", (dir) => {
    const appDir = path.join(dir, "app");
    const redDir = path.join(dir, "red");
    const skyDir = path.join(dir, "sky");
    const entry = writeFixture(appDir, "app.plain", ["---", "imports: [style]", "---", "", "***functional specs***", "", "# go", "", "Hi."].join("\n"));
    writeFixture(redDir, "style.plain", "***implementation reqs***\n\n- Use red.\n");
    writeFixture(skyDir, "style.plain", "***implementation reqs***\n\n- Use sky.\n");

    const reqFor = (dirs: string[]): string[] => sectionMarkdown(plainFileParser(entry, dirs)[1], NON_FUNCTIONAL_REQUIREMENTS);

    assert.deepStrictEqual(reqFor([redDir, skyDir]), ["- Use red."]);
    assert.deepStrictEqual(reqFor([skyDir, redDir]), ["- Use sky."]);
    assert.deepStrictEqual(reqFor([redDir, skyDir]), ["- Use red."]);
    assert.deepStrictEqual(reqFor([skyDir, redDir]), ["- Use sky."]);

    rmSync(path.join(redDir, "style.plain"));
    assert.deepStrictEqual(reqFor([redDir, skyDir]), ["- Use sky."]);

    writeFixture(redDir, "style.plain", "***implementation reqs***\n\n- Use ink.\n");
    assert.deepStrictEqual(reqFor([redDir, skyDir]), ["- Use ink."]);
  });
});

// conformance scenario independent-trees of plain:reuse-parses
await test("independent-trees: isolates returned trees, scenarios, mappings and bases from caller mutation", async () => {
  const { BASE_FUNCTIONAL_SPECS, CONFORMANCE_TESTS, TEST_PLAIN_FILES, getFunctionalSpecs, getInheritedFunctionalSpecs, plainFileParser } = await loadPlain();

  await withTempDir("plain-reuse-isolated-", (dir) => {
    writeFixture(dir, "core.plain", ["***implementation reqs***", "", "- Core req.", "", "***functional specs***", "", "# start", "", "Begin."].join("\n"));
    const entry = writeFixture(
      dir,
      "app.plain",
      ["---", "base: core", "---", "", "***implementation reqs***", "", "- App req.", "", "***functional specs***", "", "# greet", "", "Say hello."].join("\n"),
    );
    const redRoot = path.join(dir, "red");
    const skyRoot = path.join(dir, "sky");
    writeFixture(
      redRoot,
      path.join("app", "greet.plain"),
      ["---", "module: app", "func_id: greet", "---", "***conformance tests***", "# red", "Red."].join("\n"),
    );
    writeFixture(
      skyRoot,
      path.join("app", "greet.plain"),
      ["---", "module: app", "func_id: greet", "---", "***conformance tests***", "# sky", "Sky."].join("\n"),
    );

    // Parse with red and corrupt returned structures
    const [, redTree, redBases] = plainFileParser(entry, [dir], { testDir: redRoot });
    const redLocal = requireDefined(getFunctionalSpecs(redTree)[0], "Expected greet");
    redLocal.markdown = "CORRUPTED LOCAL";
    const redScenario = requireDefined(redLocal[CONFORMANCE_TESTS][0], "Expected red scenario");
    redScenario.text = "CORRUPTED SCENARIO";
    const inheritedRaw = redTree[BASE_FUNCTIONAL_SPECS];
    if (Array.isArray(inheritedRaw) && inheritedRaw.length > 0) {
      (inheritedRaw[0] as Record<string, unknown>)["markdown"] = "CORRUPTED INHERITED";
    }
    const mappingRaw = redTree[TEST_PLAIN_FILES] as Record<string, unknown>;
    mappingRaw["corrupted.plain"] = { module: "x", func_id: "y" };
    redBases.push("corrupted");

    const checkClean = (testDir: string | undefined, expectedScenario: [string, string] | null, expectedRelPath: string | null): void => {
      const [, tree, bases] = plainFileParser(entry, [dir], testDir === undefined ? {} : { testDir });
      assert.deepStrictEqual(bases, ["core"]);
      const local = requireDefined(getFunctionalSpecs(tree)[0], "Expected greet");
      assert.strictEqual(local.markdown, "Say hello.");
      const inherited = getInheritedFunctionalSpecs(tree);
      assert.deepStrictEqual(
        inherited.map((s) => [s.module, s.funcId, s.spec]),
        [["core", "start", "Begin."]],
      );
      if (expectedScenario === null) {
        assert.deepStrictEqual(local[CONFORMANCE_TESTS], []);
        assert.strictEqual(TEST_PLAIN_FILES in tree, false);
      } else {
        assert.deepStrictEqual(local[CONFORMANCE_TESTS], [{ id: expectedScenario[0], text: expectedScenario[1], linked_resources: [] }]);
        assert.deepStrictEqual(tree[TEST_PLAIN_FILES], {
          [requireDefined(expectedRelPath, "Expected rel path")]: {
            module: "app",
            func_id: "greet",
          },
        });
      }
    };

    checkClean(skyRoot, ["sky", "Sky."], "sky/app/greet.plain");
    checkClean(undefined, null, null);
    checkClean(redRoot, ["red", "Red."], "red/app/greet.plain");
    checkClean(skyRoot, ["sky", "Sky."], "sky/app/greet.plain");
  });
});

// acceptance scenario scenario-repair of plain:reuse-parses
await test("scenario-repair: transitions cleanly through missing, bound, invalid, duplicate, repaired and deleted tests", async () => {
  const { ACCEPTANCE_TESTS, CONFORMANCE_TESTS, TEST_PLAIN_FILES, getFunctionalSpecs, plainFileParser } = await loadPlain();

  await withTempDir("plain-reuse-scen-repair-", (dir) => {
    const entry = writeFixture(
      dir,
      "app.plain",
      ["***implementation reqs***", "", "- Use Node.", "", "***functional specs***", "", "# greet", "", "Say hello."].join("\n"),
    );
    const testRoot = path.join(dir, "tests");
    const opts = { testDir: testRoot, requireTestPlainFiles: true };

    const missingErr1 = expectNamedError(() => plainFileParser(entry, [dir], opts), "MissingTestPlainFileError");
    assert.ok(missingErr1.message.includes("Functionality app:greet has no test plain file"), missingErr1.message);

    const aPath = writeFixture(
      dir,
      path.join("tests", "app", "a.plain"),
      ["---", "module: app", "func_id: greet", "---", "***conformance tests***", "# first", "Say hi."].join("\n"),
    );
    const [, boundTree] = plainFileParser(entry, [dir], opts);
    const go1 = requireDefined(getFunctionalSpecs(boundTree)[0], "Expected greet");
    assert.deepStrictEqual(go1[CONFORMANCE_TESTS], [{ id: "first", text: "Say hi.", linked_resources: [] }]);
    assert.deepStrictEqual(go1[ACCEPTANCE_TESTS], []);
    assert.deepStrictEqual(boundTree[TEST_PLAIN_FILES], {
      "tests/app/a.plain": { module: "app", func_id: "greet" },
    });

    writeFixture(
      dir,
      path.join("tests", "app", "a.plain"),
      ["---", "module: app", "func_id: lost", "---", "***conformance tests***", "# first", "Say hi."].join("\n"),
    );
    const lostErr = expectNamedError(() => plainFileParser(entry, [dir], opts), "PlainSyntaxError");
    assert.ok(lostErr.message.includes("lost"), lostErr.message);
    assert.ok(lostErr.message.includes("tests/app/a.plain"), lostErr.message);

    writeFixture(
      dir,
      path.join("tests", "app", "a.plain"),
      ["---", "module: app", "func_id: greet", "---", "***conformance tests***", "# first", "Say hi."].join("\n"),
    );
    const bPath = writeFixture(
      dir,
      path.join("tests", "app", "b.plain"),
      ["---", "module: app", "func_id: greet", "---", "***conformance tests***", "# first", "Dup."].join("\n"),
    );
    const dupErr = expectNamedError(() => plainFileParser(entry, [dir], opts), "PlainSyntaxError");
    assert.ok(dupErr.message.includes("first"), dupErr.message);
    assert.ok(dupErr.message.includes("app:greet"), dupErr.message);
    assert.ok(dupErr.message.includes("tests/app/a.plain"), dupErr.message);
    assert.ok(dupErr.message.includes("tests/app/b.plain"), dupErr.message);

    writeFixture(
      dir,
      path.join("tests", "app", "b.plain"),
      ["---", "module: app", "func_id: greet", "---", "***acceptance tests***", "# other", "Say no."].join("\n"),
    );
    const [, bothTree] = plainFileParser(entry, [dir], opts);
    const go2 = requireDefined(getFunctionalSpecs(bothTree)[0], "Expected greet");
    assert.deepStrictEqual(go2[CONFORMANCE_TESTS], [{ id: "first", text: "Say hi.", linked_resources: [] }]);
    assert.deepStrictEqual(go2[ACCEPTANCE_TESTS], [{ id: "other", text: "Say no.", linked_resources: [] }]);
    assert.deepStrictEqual(bothTree[TEST_PLAIN_FILES], {
      "tests/app/a.plain": { module: "app", func_id: "greet" },
      "tests/app/b.plain": { module: "app", func_id: "greet" },
    });

    rmSync(aPath);
    rmSync(bPath);
    const missingErr2 = expectNamedError(() => plainFileParser(entry, [dir], opts), "MissingTestPlainFileError");
    assert.ok(missingErr2.message.includes("Functionality app:greet has no test plain file"), missingErr2.message);
  });
});

// acceptance scenario dependency-repair of plain:reuse-parses
await test("dependency-repair: handles base and import deletion and restoration cleanly", async () => {
  const { NON_FUNCTIONAL_REQUIREMENTS, getInheritedFunctionalSpecs, plainFileParser, sectionMarkdown } = await loadPlain();

  await withTempDir("plain-reuse-dep-repair-", (dir) => {
    const corePath = writeFixture(
      dir,
      "core.plain",
      ["***implementation reqs***", "", "- Core req.", "", "***functional specs***", "", "# start", "", "Begin."].join("\n"),
    );
    const stylePath = writeFixture(dir, "style.plain", "***implementation reqs***\n\n- Use ink.\n");
    const entry = writeFixture(
      dir,
      "app.plain",
      ["---", "base: core", "imports: [style]", "---", "", "***functional specs***", "", "# greet", "", "Hi."].join("\n"),
    );

    const [, tree1] = plainFileParser(entry, [dir]);
    assert.deepStrictEqual(
      getInheritedFunctionalSpecs(tree1).map((s) => [s.module, s.funcId, s.spec]),
      [["core", "start", "Begin."]],
    );

    rmSync(corePath);
    const missingCore = expectNamedError(() => plainFileParser(entry, [dir]), "ModuleDoesNotExistError");
    assert.ok(missingCore.message.includes("core"), missingCore.message);

    writeFixture(dir, "core.plain", ["***implementation reqs***", "", "- Core req.", "", "***functional specs***", "", "# start", "", "Again."].join("\n"));
    const [, tree2] = plainFileParser(entry, [dir]);
    assert.deepStrictEqual(
      getInheritedFunctionalSpecs(tree2).map((s) => [s.module, s.funcId, s.spec]),
      [["core", "start", "Again."]],
    );
    assert.deepStrictEqual(sectionMarkdown(tree2, NON_FUNCTIONAL_REQUIREMENTS), ["- Use ink."]);

    rmSync(stylePath);
    const missingStyle = expectNamedError(() => plainFileParser(entry, [dir]), "ModuleDoesNotExistError");
    assert.ok(missingStyle.message.includes("style"), missingStyle.message);

    writeFixture(dir, "style.plain", "***implementation reqs***\n\n- Use dye.\n");
    const [, tree3] = plainFileParser(entry, [dir]);
    assert.deepStrictEqual(sectionMarkdown(tree3, NON_FUNCTIONAL_REQUIREMENTS), ["- Use dye."]);
    assert.deepStrictEqual(
      getInheritedFunctionalSpecs(tree3).map((s) => [s.module, s.funcId, s.spec]),
      [["core", "start", "Again."]],
    );
  });
});

// acceptance scenario syntax-and-repair of plain:reuse-parses
await test("syntax-and-repair: invalidates cached success on syntax error and recovers on repair", async () => {
  const { NON_FUNCTIONAL_REQUIREMENTS, getFunctionalSpecs, plainFileParser, sectionMarkdown } = await loadPlain();

  await withTempDir("plain-reuse-syntax-", (dir) => {
    const entry = writeFixture(
      dir,
      "app.plain",
      ["***implementation reqs***", "", "- Use ink.", "", "***functional specs***", "", "# greet", "", "Say hello."].join("\n"),
    );
    const [, tree1] = plainFileParser(entry, [dir]);
    assert.strictEqual(requireDefined(getFunctionalSpecs(tree1)[0], "Expected greet").markdown, "Say hello.");

    writeFixture(dir, "app.plain", ["***implementation reqs***", "", "- Use ink.", "", "***functional specs***", "", "# Bad_ID", "", "Say hello."].join("\n"));
    const err = expectNamedError(() => plainFileParser(entry, [dir]), "PlainSyntaxError");
    assert.ok(err.message.includes("Invalid func-id"), err.message);
    assert.ok(err.message.includes("Bad_ID"), err.message);

    writeFixture(dir, "app.plain", ["***implementation reqs***", "", "- Use ink.", "", "***functional specs***", "", "# wave", "", "Wave twice."].join("\n"));
    const [, tree2] = plainFileParser(entry, [dir]);
    const specs = getFunctionalSpecs(tree2);
    assert.strictEqual(specs.length, 1);
    assert.strictEqual(requireDefined(specs[0], "Expected wave").id, "wave");
    assert.strictEqual(requireDefined(specs[0], "Expected wave").markdown, "Wave twice.");
    assert.deepStrictEqual(sectionMarkdown(tree2, NON_FUNCTIONAL_REQUIREMENTS), ["- Use ink."]);
  });
});

// acceptance scenario missing-entry-repair of plain:reuse-parses
await test("missing-entry-repair: handles entry deletion and recreation without stale cache", async () => {
  const { getFunctionalSpecs, plainFileParser } = await loadPlain();

  await withTempDir("plain-reuse-missing-entry-", (dir) => {
    const entry = writeFixture(
      dir,
      "app.plain",
      ["***implementation reqs***", "", "- Use ink.", "", "***functional specs***", "", "# greet", "", "Say hello."].join("\n"),
    );
    const [, tree1] = plainFileParser(entry, [dir]);
    assert.strictEqual(requireDefined(getFunctionalSpecs(tree1)[0], "Expected greet").markdown, "Say hello.");

    rmSync(entry);
    const err = expectNamedError(() => plainFileParser(entry, [dir]), "ModuleDoesNotExistError");
    assert.strictEqual(err.message, "Module does not exist (app).");

    writeFixture(dir, "app.plain", ["***implementation reqs***", "", "- Use ink.", "", "***functional specs***", "", "# wave", "", "Wave twice."].join("\n"));
    const [, tree2] = plainFileParser(entry, [dir]);
    const specs = getFunctionalSpecs(tree2);
    assert.strictEqual(specs.length, 1);
    assert.strictEqual(requireDefined(specs[0], "Expected wave").id, "wave");
    assert.strictEqual(requireDefined(specs[0], "Expected wave").markdown, "Wave twice.");
  });
});

// acceptance scenario nested-include-repair of plain:reuse-parses
await test("nested-include-repair: tracks nested Liquid include creation, edits, deletion and restoration", async () => {
  const { getFunctionalSpecs, plainFileParser } = await loadPlain();

  await withTempDir("plain-reuse-nested-inc-", (dir) => {
    writeFixture(dir, "outer.txt", "{% include 'nested/word.txt' %}");
    const entry = writeFixture(
      dir,
      "app.plain",
      ["***implementation reqs***", "", "- Use Node.", "", "***functional specs***", "", "# greet", "", "{% include 'outer.txt' %}"].join("\n"),
    );

    const err1 = expectNamedError(() => plainFileParser(entry, [dir]), "PlainSyntaxError");
    assert.ok(err1.message.includes("word.txt"), err1.message);

    const wordPath = writeFixture(dir, path.join("nested", "word.txt"), "Hello.");
    assert.strictEqual(requireDefined(getFunctionalSpecs(plainFileParser(entry, [dir])[1])[0], "Expected greet").markdown, "Hello.");

    writeFixture(dir, path.join("nested", "word.txt"), "World.");
    assert.strictEqual(requireDefined(getFunctionalSpecs(plainFileParser(entry, [dir])[1])[0], "Expected greet").markdown, "World.");

    rmSync(wordPath);
    const err2 = expectNamedError(() => plainFileParser(entry, [dir]), "PlainSyntaxError");
    assert.ok(err2.message.includes("word.txt"), err2.message);

    writeFixture(dir, path.join("nested", "word.txt"), "Again.");
    assert.strictEqual(requireDefined(getFunctionalSpecs(plainFileParser(entry, [dir])[1])[0], "Expected greet").markdown, "Again.");
  });
});

// acceptance scenario directory-shadows-guide of plain:reuse-parses
await test("directory-shadows-guide: invalidates when earlier directory shadows template link target", async () => {
  const { getFunctionalSpecs, plainFileParser, resourceFile } = await loadPlain();

  await withTempDir("plain-reuse-dir-shadow-", (dir) => {
    const localDir = path.join(dir, "local");
    const tplDir = path.join(dir, "tpl");
    const entry = writeFixture(
      localDir,
      "app.plain",
      ["***implementation reqs***", "", "- Use Node.", "", "***functional specs***", "", "# greet", "", "See [Guide](guide.md)."].join("\n"),
    );
    const tplGuide = writeFixture(tplDir, "guide.md", "Template guide.");
    const searchDirs = [localDir, tplDir];

    const checkSuccess = (expectedPath: string): void => {
      const [, tree] = plainFileParser(entry, searchDirs);
      const go = requireDefined(getFunctionalSpecs(tree)[0], "Expected greet");
      assert.deepStrictEqual(go.linked_resources, [{ text: "Guide", target: "guide.md" }]);
      const resolved = resourceFile("guide.md", searchDirs);
      assert.notStrictEqual(resolved, null);
      if (resolved !== null) {
        assert.strictEqual(path.isAbsolute(resolved), true);
        assert.strictEqual(realPath(resolved), realPath(expectedPath));
      }
    };

    checkSuccess(tplGuide);

    const localGuidePath = path.join(localDir, "guide.md");
    mkdirSync(localGuidePath, { recursive: true });
    const dirErr = expectNamedError(() => plainFileParser(entry, searchDirs), "PlainSyntaxError");
    assert.ok(dirErr.message.includes("Plain syntax error: Link guide.md"), dirErr.message);
    assert.ok(dirErr.message.includes(`must be a file (resolved to ${path.resolve(localGuidePath)}).`), dirErr.message);

    rmSync(localGuidePath, { recursive: true, force: true });
    checkSuccess(tplGuide);

    const localGuideFile = writeFixture(localDir, "guide.md", "Local guide.");
    checkSuccess(localGuideFile);

    rmSync(localGuideFile);
    checkSuccess(tplGuide);
  });
});

// acceptance scenario option-separation of plain:reuse-parses
await test("option-separation: separates cache entries by requireTestPlainFiles and allowNoFunctionalities", async () => {
  const { NON_FUNCTIONAL_REQUIREMENTS, TEST_PLAIN_FILES, getFunctionalSpecs, plainFileParser, sectionMarkdown } = await loadPlain();

  await withTempDir("plain-reuse-opts-", (dir) => {
    const entry = writeFixture(
      dir,
      "app.plain",
      ["***implementation reqs***", "", "- Use Node.", "", "***functional specs***", "", "# greet", "", "Hi."].join("\n"),
    );
    const testRoot = path.join(dir, "tests");
    mkdirSync(testRoot, { recursive: true });

    for (let i = 0; i < 2; i++) {
      const [, tree] = plainFileParser(entry, [dir], { testDir: testRoot });
      assert.strictEqual(getFunctionalSpecs(tree).length, 1);
      assert.deepStrictEqual(tree[TEST_PLAIN_FILES], {});

      const err = expectNamedError(
        () =>
          plainFileParser(entry, [dir], {
            testDir: testRoot,
            requireTestPlainFiles: true,
          }),
        "MissingTestPlainFileError",
      );
      assert.ok(err.message.includes("Functionality app:greet has no test plain file"), err.message);
    }

    const draft = writeFixture(dir, "draft.plain", "***implementation reqs***\n\n- Use ink.\n");
    for (let i = 0; i < 2; i++) {
      const [, tree] = plainFileParser(draft, [dir], { allowNoFunctionalities: true });
      assert.deepStrictEqual(sectionMarkdown(tree, NON_FUNCTIONAL_REQUIREMENTS), ["- Use ink."]);
      assert.deepStrictEqual(getFunctionalSpecs(tree), []);

      expectNamedError(() => plainFileParser(draft, [dir]), "MissingFunctionalitiesError");
    }
  });
});

// acceptance scenario nested-target-lifecycle of plain:reuse-parses
await test("nested-target-lifecycle: invalidates cached link failure and success when nested target is created and deleted", async () => {
  const { CONFORMANCE_TESTS, getFunctionalSpecs, plainFileParser } = await loadPlain();

  const runSequence = async (precreateDirs: boolean): Promise<void> => {
    await withTempDir("plain-reuse-nested-target-", (dir) => {
      const entry = writeFixture(
        dir,
        "app.plain",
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
        ].join("\n"),
      );
      writeFixture(
        dir,
        path.join("tests", "app", "call-the-api.plain"),
        ["---", "module: app", "func_id: call-the-api", "---", "***conformance tests***", "# ok", "Calls the API."].join("\n"),
      );
      const testRoot = path.join(dir, "tests");
      const targetRel = path.join("resources", "provider", "openapi.yaml");
      const targetPath = path.join(dir, targetRel);

      if (precreateDirs) {
        mkdirSync(path.dirname(targetPath), { recursive: true });
      }

      const err1 = expectNamedError(() => plainFileParser(entry, [dir], { testDir: testRoot }), "PlainSyntaxError");
      assert.ok(err1.message.includes("Link resources/provider/openapi.yaml does not exist"), err1.message);

      writeFixture(dir, targetRel, "openapi: 3.1.0\n");
      const [, tree] = plainFileParser(entry, [dir], { testDir: testRoot });
      const spec = requireDefined(getFunctionalSpecs(tree)[0], "Expected call-the-api");
      assert.deepStrictEqual(
        spec[CONFORMANCE_TESTS].map((s) => s.id),
        ["ok"],
      );

      rmSync(targetPath);
      const err2 = expectNamedError(() => plainFileParser(entry, [dir], { testDir: testRoot }), "PlainSyntaxError");
      assert.ok(err2.message.includes("Link resources/provider/openapi.yaml does not exist"), err2.message);
    });
  };

  await runSequence(false);
  await runSequence(true);
});
