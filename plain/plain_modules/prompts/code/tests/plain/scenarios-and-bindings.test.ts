import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { MissingTestPlainFileError, PlainSyntaxError } from "../../src/plain/errors.ts";
import { CONFORMANCE_TESTS, TEST_PLAIN_FILES, getFunctionalSpecs, getInheritedFunctionalSpecs } from "../../src/plain/memento.ts";
import { plainFileParser } from "../../src/plain/parser.ts";
import { parseProject } from "../../src/plain/project.ts";
import { discoverTestPlainFiles } from "../../src/plain/test-bindings.ts";
import { parseTestPlainFileSource } from "../../src/plain/test-plain-file.ts";

const tempDirs: string[] = [];
function makeTemp(): string {
  const dir = mkdtempSync(join(tmpdir(), "plain-tests-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

describe("read-scenarios and bind-scenarios", () => {
  it("reads scenarios with literal code fences, resource links and validates structure", () => {
    const dir = makeTemp();
    mkdirSync(join(dir, "docs"));
    writeFileSync(join(dir, "docs/yes.txt"), "yes");
    writeFileSync(join(dir, "docs/no.txt"), "no");

    const src = [
      "---",
      "module: m",
      "func_id: go",
      "---",
      "***conformance tests***",
      "# ok",
      "Read [Yes](docs/yes.txt).",
      "",
      "",
      "Done.",
      "***acceptance tests***",
      "# bad",
      "Reject [No](docs/no.txt).",
    ].join("\n");

    const parsed = parseTestPlainFileSource(src, "tests/m/examples.plain", [dir], {});
    expect(parsed.conformanceTests).toEqual([
      {
        id: "ok",
        lineNumber: 6,
        text: "Read [Yes](docs/yes.txt).\n\n\nDone.",
        linkedResources: [{ text: "Yes", target: "docs/yes.txt" }],
        codeVariables: [],
      },
    ]);
    expect(parsed.acceptanceTests).toEqual([
      {
        id: "bad",
        lineNumber: 12,
        text: "Reject [No](docs/no.txt).",
        linkedResources: [{ text: "No", target: "docs/no.txt" }],
        codeVariables: [],
      },
    ]);

    // Literal heading inside code fence
    const fenced = "---\nmodule: m\nfunc_id: go\n---\n***conformance tests***\n# ok\n```\n# raw\n```\n";
    expect(parseTestPlainFileSource(fenced, "tests/m/f.plain", [dir], {}).conformanceTests[0]!.text).toBe("```\n# raw\n```");

    // Empty section errors
    const emptyFirst = "---\nmodule: m\nfunc_id: go\n---\n***conformance tests***\n***acceptance tests***\n# ok\nBody\n";
    expect(() => parseTestPlainFileSource(emptyFirst, "tests/m/a.plain", [dir], {})).toThrow(/line 5.*conformance tests.*section has no scenarios/);
  });

  it("discovers sorted test files, binds across inherited chains and reports duplicates and missing files", () => {
    const dir = makeTemp();
    mkdirSync(join(dir, "tests", "m", "a"), { recursive: true });
    mkdirSync(join(dir, "other"), { recursive: true });
    writeFileSync(join(dir, "tests/m/z.plain"), "");
    writeFileSync(join(dir, "tests/m/a.plain"), "");
    writeFileSync(join(dir, "tests/m/a/first.plain"), "");
    writeFileSync(join(dir, "tests/m/skip.txt"), "");
    writeFileSync(join(dir, "other/b.plain"), "");

    const discovered = discoverTestPlainFiles([join(dir, "tests/m"), join(dir, "absent"), join(dir, "other")], dir);
    expect(discovered).toEqual([
      [resolve(dir, "tests/m/a.plain"), "tests/m/a.plain"],
      [resolve(dir, "tests/m/z.plain"), "tests/m/z.plain"],
      [resolve(dir, "tests/m/a/first.plain"), "tests/m/a/first.plain"],
      [resolve(dir, "other/b.plain"), "other/b.plain"],
    ]);

    // Inherited tests and basename outside cwd
    const proj = makeTemp();
    mkdirSync(join(proj, "tests/b"), { recursive: true });
    mkdirSync(join(proj, "tests/m"), { recursive: true });
    writeFileSync(join(proj, "b.plain"), "***implementation reqs***\n- R.\n\n***functional specs***\n# go\nBase.\n");
    writeFileSync(join(proj, "m.plain"), "---\nbase: b\n---\n\n***implementation reqs***\n- R.\n\n***functional specs***\n# go\nLocal.\n");
    writeFileSync(
      join(proj, "tests/b/other.plain"),
      "---\nmodule: b\nfunc_id: go\n---\n***conformance tests***\n# ok\nWorks.\n***acceptance tests***\n# bad\nFails.\n",
    );

    const [, tree] = plainFileParser("m.plain", [proj], { testDir: join(proj, "tests") });
    expect(getFunctionalSpecs(tree)[0]![CONFORMANCE_TESTS]).toEqual([]);
    const inherited = getInheritedFunctionalSpecs(tree);
    expect(inherited[0]!.conformanceTests).toEqual([{ id: "ok", text: "Works." }]);
    expect(inherited[0]!.acceptanceTests).toEqual([{ id: "bad", text: "Fails." }]);
    expect(tree[TEST_PLAIN_FILES]).toEqual({ "tests/b/other.plain": { module: "b", func_id: "go" } });

    // Completeness check via parseProject
    expect(() => parseProject("m.plain", [proj], [join(proj, "tests/b"), join(proj, "tests/m")], true)).toThrow(MissingTestPlainFileError);

    // Duplicate scenario across files
    writeFileSync(join(proj, "tests/m/a.plain"), "---\nmodule: m\nfunc_id: go\n---\n***conformance tests***\n# dup\nOne.\n");
    writeFileSync(join(proj, "tests/m/z.plain"), "---\nmodule: m\nfunc_id: go\n---\n***acceptance tests***\n# dup\nTwo.\n");
    expect(() => plainFileParser("m.plain", [proj], { testDir: join(proj, "tests") })).toThrow(PlainSyntaxError);
    expect(() => plainFileParser("m.plain", [proj], { testDir: join(proj, "tests") })).toThrow(/Duplicate scenario-id `dup`/);
  });
});
