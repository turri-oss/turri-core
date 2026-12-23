/**
 * Unit tests for reading and binding test plain files (`plain:read-scenarios`, `plain:bind-scenarios`).
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { MissingTestPlainFileError } from "../../src/plain/errors.ts";
import { plainFileParser } from "../../src/plain/parser.ts";
import { parseProject } from "../../src/plain/project.ts";
import { parseTestPlainFileSource } from "../../src/plain/test-plain-file.ts";

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("plain:read-scenarios & plain:bind-scenarios", () => {
  it("parses fenced headings literally and binds test files by metadata", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "plain-scenarios-"));
    tempDirs.push(dir);

    const testSrc = ["---", "module: app", "func_id: feat", "---", "***conformance tests***", "# ok", "```md", "# literal-heading", "```"].join("\n");

    const parsed = parseTestPlainFileSource(testSrc, "feat.plain", [dir], {});
    expect(parsed.conformanceTests[0]?.lineNumber).toBe(6);
    expect(parsed.conformanceTests[0]?.text).toContain("# literal-heading");

    fs.writeFileSync(path.join(dir, "app.plain"), "***implementation reqs***\n\n- Req.\n\n***functional specs***\n\n# feat\n\nDo feat.\n");
    const testsDir = path.join(dir, "tests");
    fs.mkdirSync(testsDir);
    fs.writeFileSync(path.join(testsDir, "z.plain"), testSrc);

    const proj = parseProject(path.join(dir, "app.plain"), [dir], [testsDir], true);
    expect(proj.testPlainFiles).toHaveLength(1);

    fs.rmSync(path.join(testsDir, "z.plain"));
    expect(() => parseProject(path.join(dir, "app.plain"), [dir], [testsDir], true)).toThrow(MissingTestPlainFileError);
  });

  it("rejects invalid test frontmatter, empty sections, duplicate ids, and unclosed fences", () => {
    expect(() => parseTestPlainFileSource("---\nmodule: app\n---\n***conformance tests***\n# s1\nBody", "t.plain", [], {})).toThrow(
      /'t\.plain' is not a test plain file; it must have both `module:` and `func_id:` in its frontmatter\./,
    );
    expect(() => parseTestPlainFileSource("---\nmodule: app\nfunc_id: f1\n---\n***conformance tests***\n", "t.plain", [], {})).toThrow(
      "Plain syntax error: Syntax error at line 5 in test plain file 't.plain': ***conformance tests*** section has no scenarios. Leave out a section with none.",
    );
    expect(() => parseTestPlainFileSource("---\nmodule: app\nfunc_id: f1\n---\n***conformance tests***\n# Bad_ID\nA", "t.plain", [], {})).toThrow(
      "Plain syntax error: Syntax error at line 6 in test plain file 't.plain': Invalid scenario-id (`Bad_ID`). A scenario-id is lowercase letters and digits, with single hyphens between them.",
    );
    expect(() => parseTestPlainFileSource("---\nmodule: app\nfunc_id: f1\n---\n***conformance tests***\n# s1\nA\n# s1\nB", "t.plain", [], {})).toThrow(
      /line 8: duplicate scenario id 's1' \(first defined at line 6\)/,
    );
    expect(() => parseTestPlainFileSource("---\nmodule: app\nfunc_id: f1\n---\n***conformance tests***\n# s1\n```ts\nunclosed", "t.plain", [], {})).toThrow(
      /unclosed code fence/,
    );
  });

  it("binds chain subfolders and cross-file duplicates with plainFileParser testDir", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "plain-scenarios-bind-"));
    try {
      fs.writeFileSync(path.join(dir, "base.plain"), "***implementation reqs***\n\n- Req.\n\n***functional specs***\n\n# go\n\nBase\n");
      fs.writeFileSync(path.join(dir, "app.plain"), "---\nbase: base\n---\n***implementation reqs***\n\n- Req.\n\n***functional specs***\n\n# go\n\nApp\n");

      const emptyTests = path.join(dir, "empty_tests");
      fs.mkdirSync(emptyTests);
      const [, emptyTree] = plainFileParser(path.join(dir, "app.plain"), [dir], { testDir: emptyTests });
      expect(emptyTree["test plain files"]).toEqual({});

      const testsDir = path.join(dir, "tests");
      fs.mkdirSync(path.join(testsDir, "base"), { recursive: true });
      fs.mkdirSync(path.join(testsDir, "app"), { recursive: true });
      fs.writeFileSync(path.join(testsDir, "base", "b.plain"), "---\nmodule: base\nfunc_id: go\n---\n***conformance tests***\n# ok\nBase ok\n");
      const [, boundTree] = plainFileParser(path.join(dir, "app.plain"), [dir], { testDir: testsDir });
      expect(boundTree["test plain files"]).toEqual({ "tests/base/b.plain": { module: "base", func_id: "go" } });
      const inherited = boundTree["base functional specs"] as Array<{ conformance_tests: Array<{ id: string }> }>;
      expect(inherited[0]?.conformance_tests?.map((s) => s.id)).toEqual(["ok"]);

      // Cross-file duplicate scenario-id
      fs.writeFileSync(path.join(testsDir, "base", "b2.plain"), "---\nmodule: base\nfunc_id: go\n---\n***acceptance tests***\n# ok\nDup\n");
      expect(() => plainFileParser(path.join(dir, "app.plain"), [dir], { testDir: testsDir })).toThrow(
        /Duplicate scenario-id 'ok' for functionality 'base:go' in 'tests\/base\/b2\.plain' \(line 6\), first used in 'tests\/base\/b\.plain' \(line 6\)\./,
      );
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("resolves entryDir from the template directory when only a basename is supplied outside cwd", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "plain-basename-"));
    try {
      const examplesDir = path.join(dir, "examples");
      fs.mkdirSync(path.join(examplesDir, "hello"), { recursive: true });
      fs.writeFileSync(path.join(dir, "hello.plain"), "***implementation reqs***\n\n- Req.\n\n***functional specs***\n\n# greet\n\nHi\n");
      fs.writeFileSync(
        path.join(examplesDir, "hello", "greet.plain"),
        "---\nmodule: hello\nfunc_id: greet\n---\n***conformance tests***\n# welcome\nWelcome\n",
      );

      const [, modTree] = plainFileParser("hello.plain", [dir], { testDir: examplesDir });
      expect(modTree["test plain files"]).toEqual({
        "examples/hello/greet.plain": { module: "hello", func_id: "greet" },
      });

      const proj = parseProject("hello.plain", [dir], [examplesDir], true);
      expect(proj.testPlainFiles.map((f) => f.name)).toEqual(["examples/hello/greet.plain"]);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
