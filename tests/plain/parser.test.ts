import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { ImportedModuleWithFunctionalitiesError, MissingFunctionalitiesError, ModuleDoesNotExistError, PlainSyntaxError } from "../../src/plain/errors.ts";
import {
  BASE_FUNCTIONAL_SPECS,
  DEFINITIONS,
  getFunctionalSpecs,
  getInheritedFunctionalSpecs,
  getSectionItems,
  NON_FUNCTIONAL_REQUIREMENTS,
  TEST_REQUIREMENTS,
} from "../../src/plain/memento.ts";
import { parseModuleChain, parsePlainFile, plainFileParser } from "../../src/plain/parser.ts";
import { sectionOf } from "../../src/plain/sections.ts";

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

describe("plain:import-templates, inherit-modules, and parse-module", () => {
  it("tracks importedFrom across all list sections for nested imports without local entries", () => {
    const dir = makeTempDir("plain-imp-");
    writeFileSync(
      join(dir, "common.plain"),
      "***definitions***\n- :Common: is common.\n\n***implementation reqs***\n- Common req.\n\n***test reqs***\n- Common test.",
    );
    writeFileSync(
      join(dir, "shared.plain"),
      "---\nimports: [common]\n---\n***definitions***\n- :Shared: is shared.\n\n***implementation reqs***\n- Shared req.\n\n***test reqs***\n- Shared test.",
    );
    writeFileSync(
      join(dir, "main.plain"),
      "---\nimports: [shared]\n---\n***definitions***\n- :Main: is main.\n\n***implementation reqs***\n- Main req.\n\n***test reqs***\n- Main test.\n\n***functional specs***\n# go\nUse :Common:, :Shared:, :Main:.",
    );

    const parsed = parsePlainFile("main", {}, [dir], [], []);
    expect(parsed.importedFrom.size).toBe(6);
    for (const secName of [DEFINITIONS, NON_FUNCTIONAL_REQUIREMENTS, TEST_REQUIREMENTS] as const) {
      const children = sectionOf(parsed.plainSource, secName)!.children;
      expect(parsed.importedFrom.get(children[0]!)).toBe("common");
      expect(parsed.importedFrom.get(children[1]!)).toBe("shared");
      expect(parsed.importedFrom.has(children[2]!)).toBe(false);
    }
  });

  it("rejects import cycles, imported functional specs, unsatisfied required_concepts, and invalid exports", () => {
    const dir = makeTempDir("plain-imp-err-");
    writeFileSync(join(dir, "a.plain"), "---\nimports: [b]\n---\n***implementation reqs***\n- A.");
    writeFileSync(join(dir, "b.plain"), "---\nimports: [a]\n---\n***implementation reqs***\n- B.");
    expect(() => plainFileParser(join(dir, "a.plain"), [dir], { allowNoFunctionalities: true })).toThrow(/Circular import detected:/);

    writeFileSync(join(dir, "hasfunc.plain"), "***implementation reqs***\n- R.\n\n***functional specs***\n# go\nHi.");
    writeFileSync(join(dir, "importer.plain"), "---\nimports: [hasfunc]\n---\n***implementation reqs***\n- R.\n\n***functional specs***\n# x\nHi.");
    expect(() => plainFileParser(join(dir, "importer.plain"), [dir])).toThrow(ImportedModuleWithFunctionalitiesError);

    writeFileSync(join(dir, "req.plain"), '---\nrequired_concepts: [":Need:"]\n---\n***implementation reqs***\n- R.');
    writeFileSync(join(dir, "missing-req.plain"), "---\nimports: [req]\n---\n***functional specs***\n# go\nHi.");
    expect(() => plainFileParser(join(dir, "missing-req.plain"), [dir])).toThrow(/Missing required concepts: :Need:/);

    writeFileSync(
      join(dir, "bad-exp.plain"),
      '---\nexported_concepts: [":Implementation:"]\n---\n***implementation reqs***\n- R.\n\n***functional specs***\n# go\nHi.',
    );
    expect(() => plainFileParser(join(dir, "bad-exp.plain"), [dir])).toThrow(/cannot export default concept/);
  });

  it("handles ordered base chains, exported dependencies, unlisted grandparents, and inherited specs", () => {
    const dir = makeTempDir("plain-base-");
    writeFileSync(
      join(dir, "bottom.plain"),
      '---\nexported_concepts: [":Tally:"]\n---\n***definitions***\n- :Tally: is count.\n- :Secret: is hidden.\n\n***implementation reqs***\n- Bottom req.\n\n***functional specs***\n# count\nBottom.',
    );
    writeFileSync(
      join(dir, "middle.plain"),
      "---\nbase: [bottom]\n---\n***implementation reqs***\n- Middle req.\n\n***functional specs***\n# sum\nUse :Tally:.",
    );
    writeFileSync(
      join(dir, "top.plain"),
      "---\nbase: [middle]\n---\n***definitions***\n- :Label: is label.\n\n***implementation reqs***\n- Top req.\n\n***functional specs***\n# show\nUse :Label:.",
    );

    const [name, tree, bases] = plainFileParser(join(dir, "top.plain"), [dir]);
    expect(name).toBe("top");
    expect(bases).toEqual(["middle"]);
    expect(getInheritedFunctionalSpecs(tree)).toEqual([
      { module: "bottom", funcId: "count", spec: "Bottom.", conformanceTests: [], acceptanceTests: [] },
      { module: "middle", funcId: "sum", spec: "Use :Tally:.", conformanceTests: [], acceptanceTests: [] },
    ]);
    expect(getSectionItems(tree, DEFINITIONS)?.map((d) => d.markdown)).toEqual(["- :Label: is label."]);
    expect(tree[BASE_FUNCTIONAL_SPECS]).toHaveLength(2);
    expect(parseModuleChain(join(dir, "top.plain"), [dir]).map(([m]) => m)).toEqual(["bottom", "middle", "top"]);
  });

  it("rejects missing bases, circular bases, unrelated base roots, and missing functionalities unless allowed", () => {
    const dir = makeTempDir("plain-base-err-");
    writeFileSync(join(dir, "orphan.plain"), "---\nbase: missing\n---\n***implementation reqs***\n- R.\n\n***functional specs***\n# go\nHi.");
    expect(() => plainFileParser(join(dir, "orphan.plain"), [dir])).toThrow(ModuleDoesNotExistError);
    expect(() => plainFileParser(join(dir, "orphan.plain"), [dir])).toThrow(/^Module does not exist \(missing\)\.$/);

    writeFileSync(join(dir, "m.plain"), "---\nbase: n\n---\n***implementation reqs***\n- R.\n\n***functional specs***\n# go\nHi.");
    writeFileSync(join(dir, "n.plain"), "---\nbase: m\n---\n***implementation reqs***\n- R.\n\n***functional specs***\n# go\nHi.");
    expect(() => plainFileParser(join(dir, "m.plain"), [dir])).toThrow("Plain syntax error: Circular base module detected: n.");

    writeFileSync(join(dir, "r1.plain"), "***implementation reqs***\n- R.\n\n***functional specs***\n# a\nHi.");
    writeFileSync(join(dir, "r2.plain"), "***implementation reqs***\n- R.\n\n***functional specs***\n# b\nHi.");
    writeFileSync(join(dir, "both.plain"), "---\nbase: [r1, r2]\n---\n***implementation reqs***\n- R.\n\n***functional specs***\n# c\nHi.");
    expect(() => plainFileParser(join(dir, "both.plain"), [dir])).toThrow(PlainSyntaxError);

    const draft = join(dir, "draft.plain");
    writeFileSync(draft, "***implementation reqs***\n- Use TypeScript.");
    expect(() => plainFileParser(draft, [dir])).toThrow(MissingFunctionalitiesError);
    const [draftName, draftTree, draftBases] = plainFileParser(draft, [dir], { allowNoFunctionalities: true });
    expect(draftName).toBe("draft");
    expect(getFunctionalSpecs(draftTree)).toEqual([]);
    expect(draftBases).toEqual([]);
  });
});
