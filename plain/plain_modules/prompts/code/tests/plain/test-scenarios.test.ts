import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { MissingTestPlainFileError, PlainSyntaxError } from "../../src/plain/errors.ts";
import { BASE_FUNCTIONAL_SPECS, getFunctionalSpecs, TEST_PLAIN_FILES, type InheritedFunctionalSpecItem } from "../../src/plain/memento.ts";
import { plainFileParser } from "../../src/plain/parser.ts";
import { parseProject } from "../../src/plain/project.ts";
import { discoverTestPlainFiles } from "../../src/plain/test-bindings.ts";
import { parseTestPlainFileSource, readMetadata, readScenarios } from "../../src/plain/test-plain-file.ts";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("plain:read-scenarios and plain:bind-scenarios", () => {
  it("parses scenarios with literal headings and comments inside backtick and tilde fences and keeps column-0 inline backticks as prose", () => {
    const src = [
      "---",
      "module: m",
      "func_id: go",
      "---",
      "***conformance tests***",
      "# backtick-fence",
      "```",
      "# raw-backtick",
      "> comment-in-backtick",
      "```",
      "",
      "```code```",
      "# tilde-fence",
      "~~~",
      "# raw-tilde",
      "> comment-in-tilde",
      "~~~",
    ].join("\n");
    const parsed = parseTestPlainFileSource(src, "tests/m/a.plain", [], {});
    expect(parsed.conformanceTests.map((s) => s.id)).toEqual(["backtick-fence", "tilde-fence"]);
    expect(parsed.conformanceTests[0]!.lineNumber).toBe(6);
    expect(parsed.conformanceTests[0]!.text).toBe("```\n# raw-backtick\n> comment-in-backtick\n```\n\n```code```");
    expect(parsed.conformanceTests[1]!.lineNumber).toBe(13);
    expect(parsed.conformanceTests[1]!.text).toBe("~~~\n# raw-tilde\n> comment-in-tilde\n~~~");
  });

  it("validates test frontmatter, section order, empty sections, invalid/duplicate scenario ids, and unclosed fences", () => {
    expect(() => readMetadata("---\nmodule: m\n---\n", "a.plain")).toThrow(PlainSyntaxError);
    expect(() => readMetadata("---\nmodule: m\nfunc_id: go\nextra: 1\n---\n", "a.plain")).toThrow(PlainSyntaxError);

    const badId = ["---", "module: m", "func_id: go", "---", "***conformance tests***", "# Bad_ID", "Body"].join("\n");
    expect(() => parseTestPlainFileSource(badId, "tests/m/a.plain", [], {})).toThrow(
      "Plain syntax error: Syntax error at line 6 in test plain file 'tests/m/a.plain': Invalid scenario-id (`Bad_ID`). A scenario-id is lowercase letters and digits, with single hyphens between them.",
    );

    const emptyFirst = ["---", "module: m", "func_id: go", "---", "***conformance tests***", "***acceptance tests***", "# ok", "Body"].join("\n");
    expect(() => parseTestPlainFileSource(emptyFirst, "tests/m/a.plain", [], {})).toThrow(/line 5.*conformance tests.*section has no scenarios/);

    const emptyLast = ["---", "module: m", "func_id: go", "---", "***conformance tests***", "# ok", "Body", "***acceptance tests***"].join("\n");
    expect(() => parseTestPlainFileSource(emptyLast, "tests/m/a.plain", [], {})).toThrow(/line 8.*acceptance tests.*section has no scenarios/);

    expect(() => readScenarios("Just text", "a.plain")).toThrow(PlainSyntaxError);
    expect(() => readScenarios("***conformance tests***\n# ok\n```\nunclosed", "a.plain")).toThrow(/not closed/);
  });

  it("binds scenarios by metadata across entry and base chains, merges in sorted order, and checks completeness", () => {
    const dir = makeTempDir("plain-bind-");
    const testsDir = join(dir, "tests");
    mkdirSync(join(testsDir, "b"), { recursive: true });
    mkdirSync(join(testsDir, "m"), { recursive: true });

    writeFileSync(join(dir, "b.plain"), "***implementation reqs***\n- Req.\n\n***functional specs***\n# go\nBase.");
    writeFileSync(join(dir, "m.plain"), "---\nbase: b\n---\n***implementation reqs***\n- Req.\n\n***functional specs***\n# go\nChild.");

    writeFileSync(
      join(testsDir, "b", "other.plain"),
      "---\nmodule: b\nfunc_id: go\n---\n***conformance tests***\n# ok\nBase ok.\n***acceptance tests***\n# bad\nBase bad.",
    );
    writeFileSync(join(testsDir, "m", "z.plain"), "---\nmodule: m\nfunc_id: go\n---\n***conformance tests***\n# last\nLast.");
    writeFileSync(join(testsDir, "m", "a.plain"), "---\nmodule: m\nfunc_id: go\n---\n***conformance tests***\n# first\nFirst.");

    expect(discoverTestPlainFiles([join(testsDir, "m")], dir).map(([, rel]) => rel)).toEqual(["tests/m/a.plain", "tests/m/z.plain"]);

    const [, tree] = plainFileParser(join(dir, "m.plain"), [dir], { testDir: testsDir, requireTestPlainFiles: true });
    expect(getFunctionalSpecs(tree)[0]!.conformance_tests.map((s) => s.id)).toEqual(["first", "last"]);
    const inherited = tree[BASE_FUNCTIONAL_SPECS] as InheritedFunctionalSpecItem[];
    expect(inherited[0]!.conformance_tests.map((s) => s.id)).toEqual(["ok"]);
    expect(inherited[0]!.acceptance_tests.map((s) => s.id)).toEqual(["bad"]);
    expect(tree[TEST_PLAIN_FILES]).toEqual({
      "tests/b/other.plain": { module: "b", func_id: "go" },
      "tests/m/a.plain": { module: "m", func_id: "go" },
      "tests/m/z.plain": { module: "m", func_id: "go" },
    });

    const project = parseProject(join(dir, "m.plain"), [dir], [join(testsDir, "b"), join(testsDir, "m")], true);
    expect(project.chain.map(([n]) => n)).toEqual(["b", "m"]);
    expect(project.testPlainFiles).toHaveLength(3);
  });

  it("reports stray non-test files, duplicate scenario ids across files, empty test root mapping, and missing test files", () => {
    const dir = makeTempDir("plain-bind-err-");
    const emptyTests = join(dir, "empty-tests");
    mkdirSync(emptyTests);
    const mPath = join(dir, "m.plain");
    writeFileSync(mPath, "***implementation reqs***\n- Req.\n\n***functional specs***\n# go\nBody.");

    const [, emptyTree] = plainFileParser(mPath, [dir], { testDir: emptyTests });
    expect(emptyTree[TEST_PLAIN_FILES]).toEqual({});
    expect(() => plainFileParser(mPath, [dir], { testDir: emptyTests, requireTestPlainFiles: true })).toThrow(MissingTestPlainFileError);

    const mTests = join(emptyTests, "m");
    mkdirSync(mTests);
    writeFileSync(join(mTests, "stray.plain"), "Notes only");
    expect(() => plainFileParser(mPath, [dir], { testDir: emptyTests })).toThrow(/not a test plain file/);
    rmSync(join(mTests, "stray.plain"));

    writeFileSync(join(mTests, "a.plain"), "---\nmodule: m\nfunc_id: go\n---\n***conformance tests***\n# dup\nOne.");
    writeFileSync(join(mTests, "z.plain"), "---\nmodule: m\nfunc_id: go\n---\n***acceptance tests***\n# dup\nTwo.");
    expect(() => plainFileParser(mPath, [dir], { testDir: emptyTests })).toThrow(/Duplicate scenario-id `dup` for functionality 'm:go'/);
  });
});
