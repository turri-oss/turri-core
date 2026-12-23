// conformance tests of plain:read-scenarios
// conformance tests of plain:bind-scenarios
// conformance tests of plain:reuse-parses
// conformance tests of plain:select-context
// conformance tests of plain:inspect-resources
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
import { plain } from "./support.ts";

function makeTempDir(prefix: string): string {
  return realpathSync(mkdtempSync(path.join(tmpdir(), prefix)));
}

// conformance scenario literal-heading of plain:read-scenarios
test("read-scenarios: literal-heading", () => {
  const dir = makeTempDir("plain-read-scenarios-");
  try {
    const entry = path.join(dir, "m.plain");
    writeFileSync(
      entry,
      "***implementation reqs***\n- Use TS.\n\n***functional specs***\n\n# a\n\nBody.\n",
    );
    const testsDir = path.join(dir, "tests");
    mkdirSync(path.join(testsDir, "m"), { recursive: true });
    writeFileSync(
      path.join(testsDir, "m", "a.plain"),
      "---\nmodule: m\nfunc_id: a\n---\n***conformance tests***\n# ok\n```\n# raw\n```\n",
    );
    const [, plainSource] = plain.plainFileParser(
      entry,
      plain.resolveTemplateDirs(entry),
      { testDir: testsDir },
    );
    const specs = plain.getFunctionalSpecs(plainSource);
    assert.equal(specs.length, 1);
    assert.deepEqual(specs[0]?.conformance_tests, [
      { id: "ok", text: "```\n# raw\n```", linked_resources: [] },
    ]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// acceptance scenario invalid-heading of plain:read-scenarios
test("read-scenarios: invalid-heading", () => {
  const dir = makeTempDir("plain-read-scenarios-invalid-");
  try {
    const entry = path.join(dir, "m.plain");
    writeFileSync(
      entry,
      "***implementation reqs***\n- Use TS.\n\n***functional specs***\n\n# go\n\nBody.\n",
    );
    const testsDir = path.join(dir, "tests");
    mkdirSync(path.join(testsDir, "m"), { recursive: true });
    writeFileSync(
      path.join(testsDir, "m", "a.plain"),
      "---\nmodule: m\nfunc_id: go\n---\n***conformance tests***\n# Bad_ID\nBody.\n",
    );
    assert.throws(
      () =>
        plain.plainFileParser(entry, plain.resolveTemplateDirs(entry), {
          testDir: testsDir,
        }),
      (err: unknown) => {
        assert.ok(err instanceof Error && err.name === "PlainSyntaxError");
        assert.equal(
          err.message,
          "Plain syntax error: Syntax error at line 6 in test plain file 'tests/m/a.plain': Invalid scenario-id (`Bad_ID`). A scenario-id is lowercase letters and digits, with single hyphens between them.",
        );
        return true;
      },
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// acceptance scenario empty-first of plain:read-scenarios
test("read-scenarios: empty-first", () => {
  const dir = makeTempDir("plain-read-scenarios-empty-first-");
  try {
    const entry = path.join(dir, "m.plain");
    writeFileSync(
      entry,
      "***implementation reqs***\n- Use TS.\n\n***functional specs***\n\n# go\n\nBody.\n",
    );
    const testsDir = path.join(dir, "tests");
    mkdirSync(path.join(testsDir, "m"), { recursive: true });
    writeFileSync(
      path.join(testsDir, "m", "a.plain"),
      "---\nmodule: m\nfunc_id: go\n---\n***conformance tests***\n***acceptance tests***\n# ok\nBody.\n",
    );
    assert.throws(
      () =>
        plain.plainFileParser(entry, plain.resolveTemplateDirs(entry), {
          testDir: testsDir,
        }),
      (err: unknown) => {
        assert.ok(err instanceof Error && err.name === "PlainSyntaxError");
        assert.match(err.message, /line 5/);
        assert.ok(err.message.includes("tests/m/a.plain"));
        assert.ok(err.message.includes("conformance"));
        assert.ok(
          err.message.includes(
            "section has no scenarios. Leave out a section with none.",
          ),
        );
        return true;
      },
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// acceptance scenario empty-last of plain:read-scenarios
test("read-scenarios: empty-last", () => {
  const dir = makeTempDir("plain-read-scenarios-empty-last-");
  try {
    const entry = path.join(dir, "m.plain");
    writeFileSync(
      entry,
      "***implementation reqs***\n- Use TS.\n\n***functional specs***\n\n# go\n\nBody.\n",
    );
    const testsDir = path.join(dir, "tests");
    mkdirSync(path.join(testsDir, "m"), { recursive: true });
    writeFileSync(
      path.join(testsDir, "m", "a.plain"),
      "---\nmodule: m\nfunc_id: go\n---\n***conformance tests***\n# ok\nBody\n***acceptance tests***\n",
    );
    assert.throws(
      () =>
        plain.plainFileParser(entry, plain.resolveTemplateDirs(entry), {
          testDir: testsDir,
        }),
      (err: unknown) => {
        assert.ok(err instanceof Error && err.name === "PlainSyntaxError");
        assert.match(err.message, /line 8/);
        assert.ok(err.message.includes("tests/m/a.plain"));
        assert.ok(err.message.includes("acceptance"));
        assert.ok(
          err.message.includes(
            "section has no scenarios. Leave out a section with none.",
          ),
        );
        return true;
      },
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// conformance scenario merge-by-binding of plain:bind-scenarios
test("bind-scenarios: merge-by-binding", () => {
  const dir = makeTempDir("plain-bind-scenarios-");
  try {
    const entry = path.join(dir, "m.plain");
    writeFileSync(
      entry,
      "***implementation reqs***\n- Use TS.\n\n***functional specs***\n\n# a\n\nBody.\n",
    );
    const testsDir = path.join(dir, "tests");
    mkdirSync(path.join(testsDir, "m"), { recursive: true });
    writeFileSync(
      path.join(testsDir, "m", "z.plain"),
      "---\nmodule: m\nfunc_id: a\n---\n***conformance tests***\n# last\nLast.\n",
    );
    writeFileSync(
      path.join(testsDir, "m", "a.plain"),
      "---\nmodule: m\nfunc_id: a\n---\n***conformance tests***\n# first\nFirst.\n",
    );
    const [, plainSource] = plain.plainFileParser(
      entry,
      plain.resolveTemplateDirs(entry),
      { testDir: testsDir },
    );
    const specs = plain.getFunctionalSpecs(plainSource);
    assert.equal(specs.length, 1);
    assert.deepEqual(
      specs[0]?.conformance_tests.map((t) => t.id),
      ["first", "last"],
    );
    assert.deepEqual(plainSource[plain.TEST_PLAIN_FILES], {
      "tests/m/a.plain": { module: "m", func_id: "a" },
      "tests/m/z.plain": { module: "m", func_id: "a" },
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// conformance scenario empty-root of plain:bind-scenarios
test("bind-scenarios: empty-root", () => {
  const dir = makeTempDir("plain-bind-scenarios-empty-");
  try {
    const entry = path.join(dir, "m.plain");
    writeFileSync(
      entry,
      "***implementation reqs***\n- Use TS.\n\n***functional specs***\n\n# a\n\nBody.\n",
    );
    const testsDir = path.join(dir, "tests");
    mkdirSync(testsDir);
    const [, plainSource] = plain.plainFileParser(
      entry,
      plain.resolveTemplateDirs(entry),
      { testDir: testsDir },
    );
    assert.deepEqual(plainSource[plain.TEST_PLAIN_FILES], {});
    assert.equal(Array.isArray(plainSource[plain.TEST_PLAIN_FILES]), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// conformance scenario inherited-tests of plain:bind-scenarios
test("bind-scenarios: inherited-tests", () => {
  const dir = makeTempDir("plain-bind-scenarios-inherited-");
  try {
    writeFileSync(
      path.join(dir, "b.plain"),
      "***implementation reqs***\n- Use TS.\n\n***functional specs***\n\n# go\n\nBase.\n",
    );
    const entry = path.join(dir, "m.plain");
    writeFileSync(
      entry,
      "---\nbase: b\n---\n***implementation reqs***\n- Use TS.\n\n***functional specs***\n\n# go\n\nChild.\n",
    );
    const testsDir = path.join(dir, "tests");
    mkdirSync(path.join(testsDir, "b"), { recursive: true });
    writeFileSync(
      path.join(testsDir, "b", "other.plain"),
      "---\nmodule: b\nfunc_id: go\n---\n***conformance tests***\n# ok\nOk.\n***acceptance tests***\n# bad\nBad.\n",
    );
    const [, plainSource] = plain.plainFileParser(
      entry,
      plain.resolveTemplateDirs(entry),
      { testDir: testsDir },
    );
    const local = plain.getFunctionalSpecs(plainSource);
    assert.deepEqual(local[0]?.conformance_tests, []);
    assert.deepEqual(local[0]?.acceptance_tests, []);
    const inherited = plain.getInheritedFunctionalSpecs(plainSource);
    assert.equal(inherited.length, 1);
    assert.deepEqual(
      inherited[0]?.conformanceTests.map((t) => t.id),
      ["ok"],
    );
    assert.deepEqual(
      inherited[0]?.acceptanceTests.map((t) => t.id),
      ["bad"],
    );
    assert.deepEqual(plainSource[plain.TEST_PLAIN_FILES], {
      "tests/b/other.plain": { module: "b", func_id: "go" },
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// acceptance scenario duplicate-files of plain:bind-scenarios
test("bind-scenarios: duplicate-files", () => {
  const dir = makeTempDir("plain-bind-scenarios-dup-");
  try {
    const entry = path.join(dir, "m.plain");
    writeFileSync(
      entry,
      "***implementation reqs***\n- Use TS.\n\n***functional specs***\n\n# go\n\nBody.\n",
    );
    const testsDir = path.join(dir, "tests");
    mkdirSync(path.join(testsDir, "m"), { recursive: true });
    writeFileSync(
      path.join(testsDir, "m", "a.plain"),
      "---\nmodule: m\nfunc_id: go\n---\n***conformance tests***\n# ok\nOk.\n",
    );
    writeFileSync(
      path.join(testsDir, "m", "z.plain"),
      "---\nmodule: m\nfunc_id: go\n---\n\n***acceptance tests***\n# ok\nOk.\n",
    );
    assert.throws(
      () =>
        plain.plainFileParser(entry, plain.resolveTemplateDirs(entry), {
          testDir: testsDir,
        }),
      (err: unknown) => {
        assert.ok(err instanceof Error && err.name === "PlainSyntaxError");
        assert.ok(err.message.includes("ok"));
        assert.ok(err.message.includes("m:go"));
        assert.ok(err.message.includes("tests/m/a.plain"));
        assert.ok(err.message.includes("tests/m/z.plain"));
        assert.ok(err.message.includes("line 6"));
        assert.ok(err.message.includes("line 7"));
        return true;
      },
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// acceptance scenario stray-file of plain:bind-scenarios
test("bind-scenarios: stray-file", () => {
  const dir = makeTempDir("plain-bind-scenarios-stray-");
  try {
    const entry = path.join(dir, "m.plain");
    writeFileSync(
      entry,
      "***implementation reqs***\n- Use TS.\n\n***functional specs***\n\n# go\n\nBody.\n",
    );
    const testsDir = path.join(dir, "tests");
    mkdirSync(path.join(testsDir, "m"), { recursive: true });
    writeFileSync(path.join(testsDir, "m", "extra.plain"), "Notes\n");
    assert.throws(
      () =>
        plain.plainFileParser(entry, plain.resolveTemplateDirs(entry), {
          testDir: testsDir,
        }),
      (err: unknown) => {
        assert.ok(err instanceof Error && err.name === "PlainSyntaxError");
        assert.ok(err.message.includes("tests/m/extra.plain"));
        assert.ok(err.message.includes("not a test plain file"));
        assert.ok(err.message.includes("module:"));
        assert.ok(err.message.includes("func_id:"));
        return true;
      },
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// conformance scenario basename-outside-cwd of plain:bind-scenarios
test("bind-scenarios: basename-outside-cwd", () => {
  const dir = makeTempDir("plain-bind-basename-");
  try {
    writeFileSync(
      path.join(dir, "hello.plain"),
      "***implementation reqs***\n- Use TS.\n\n***functional specs***\n\n# greet\n\nSay hello.\n",
    );
    const examplesDir = path.join(dir, "examples");
    mkdirSync(path.join(examplesDir, "hello"), { recursive: true });
    writeFileSync(
      path.join(examplesDir, "hello", "greet.plain"),
      "---\nmodule: hello\nfunc_id: greet\n---\n***conformance tests***\n\n# welcome\n\nCheck welcome.\n",
    );
    const [, tree] = plain.plainFileParser("hello.plain", [dir], {
      testDir: examplesDir,
    });
    assert.deepEqual(tree[plain.TEST_PLAIN_FILES], {
      "examples/hello/greet.plain": {
        module: "hello",
        func_id: "greet",
      },
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// conformance scenario scope-boundary of plain:reuse-parses
test("reuse-parses: scope-boundary", () => {
  let evaluations = 0;
  const result = plain.withParseCache(() => {
    const first = plain.keptForParse("k", () => {
      evaluations += 1;
      return 1;
    });
    const nested = plain.withParseCache(() =>
      plain.keptForParse("k", () => {
        evaluations += 1;
        return 2;
      }),
    );
    return { first, nested };
  });
  assert.equal(result.first, 1);
  assert.equal(result.nested, 1);

  const fresh = plain.withParseCache(() =>
    plain.keptForParse("k", () => {
      evaluations += 1;
      return 3;
    }),
  );
  assert.equal(fresh, 3);
  assert.equal(evaluations, 2);
});

// acceptance scenario nested-target-lifecycle of plain:reuse-parses
test("reuse-parses: nested-target-lifecycle", () => {
  for (const precreateDirs of [false, true]) {
    const dir = makeTempDir("plain-reuse-parses-nested-");
    try {
      const appPath = path.join(dir, "app.plain");
      writeFileSync(
        appPath,
        [
          "***definitions***",
          "- :Api: is the API in [resources/provider/openapi.yaml](resources/provider/openapi.yaml).",
          "",
          "***implementation reqs***",
          "- Python.",
          "",
          "***functional specs***",
          "",
          "# call-the-api",
          "",
          "Call the :Api:.",
        ].join("\n"),
      );
      const testDir = path.join(dir, "tests");
      mkdirSync(path.join(testDir, "app"), { recursive: true });
      writeFileSync(
        path.join(testDir, "app", "call-the-api.plain"),
        [
          "---",
          "module: app",
          "func_id: call-the-api",
          "---",
          "***conformance tests***",
          "",
          "# ok",
          "",
          "Call ok.",
        ].join("\n"),
      );
      const targetDir = path.join(dir, "resources", "provider");
      const targetFile = path.join(targetDir, "openapi.yaml");
      if (precreateDirs) {
        mkdirSync(targetDir, { recursive: true });
      }
      const templateDirs = plain.resolveTemplateDirs(appPath);

      assert.throws(
        () =>
          plain.plainFileParser(appPath, templateDirs, {
            testDir,
          }),
        (err: unknown) => {
          assert.ok(
            err instanceof Error &&
              err.message.includes(
                "Link resources/provider/openapi.yaml does not exist",
              ),
          );
          return true;
        },
      );

      if (!precreateDirs) {
        mkdirSync(targetDir, { recursive: true });
      }
      writeFileSync(targetFile, "openapi: 3.1.0\n");

      const [, parsed] = plain.plainFileParser(appPath, templateDirs, {
        testDir,
      });
      const specs = plain.getFunctionalSpecs(parsed);
      assert.equal(specs.length, 1);
      assert.deepEqual(
        specs[0]?.conformance_tests.map((t) => t.id),
        ["ok"],
      );

      rmSync(targetFile);

      assert.throws(
        () =>
          plain.plainFileParser(appPath, templateDirs, {
            testDir,
          }),
        (err: unknown) => {
          assert.ok(
            err instanceof Error &&
              err.message.includes(
                "Link resources/provider/openapi.yaml does not exist",
              ),
          );
          return true;
        },
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

// conformance scenario prefix of plain:select-context
test("select-context: prefix", () => {
  const dir = makeTempDir("plain-select-context-");
  try {
    const entry = path.join(dir, "m.plain");
    writeFileSync(
      entry,
      "***implementation reqs***\n- Use TS.\n\n***functional specs***\n\n# a\n\nOne\n\n# b\n\nTwo\n\n# c\n\nThree\n",
    );
    const [, plainSource] = plain.plainFileParser(
      entry,
      plain.resolveTemplateDirs(entry),
    );
    const [memento, variables] = plain.mementoForFunction(plainSource, "b");
    assert.deepEqual(memento[plain.FUNCTIONAL_REQUIREMENTS], ["One", "Two"]);
    assert.equal(variables, null);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// conformance scenario inclusive-limit of plain:inspect-resources
test("inspect-resources: inclusive-limit", () => {
  const dir = makeTempDir("plain-inspect-resources-");
  try {
    writeFileSync(path.join(dir, "z.md"), "Z");
    writeFileSync(path.join(dir, "a.md"), "A");
    writeFileSync(path.join(dir, "m.md"), "M");
    const entry = path.join(dir, "m.plain");
    writeFileSync(
      entry,
      "***implementation reqs***\n- Use TS.\n\n***functional specs***\n\n# a\n\n[Z](z.md)\n\n# b\n\n[A](a.md)\n\n# c\n\n[M](m.md)\n",
    );
    const [, plainSource] = plain.plainFileParser(
      entry,
      plain.resolveTemplateDirs(entry),
    );
    const resources: Parameters<typeof plain.collectLinkedResources>[1] = [];
    const reached = plain.collectLinkedResources(
      plainSource,
      resources,
      null,
      false,
      "b",
    );
    assert.equal(reached, true);
    assert.deepEqual(
      resources.map((r) => r.text),
      ["A", "Z"],
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
