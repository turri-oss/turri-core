import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import * as plainIndex from "../../src/plain/index.ts";
import { MissingFunctionalitiesError, ModuleDoesNotExistError, PlainSyntaxError } from "../../src/plain/errors.ts";
import {
  DEFINITIONS,
  NON_FUNCTIONAL_REQUIREMENTS,
  TEST_REQUIREMENTS,
  getFunctionalSpecs,
  getInheritedFunctionalSpecs,
  getSectionItems,
  mementoForFunction,
} from "../../src/plain/memento.ts";
import { parsePlainFile, plainFileParser } from "../../src/plain/parser.ts";
import { sectionOf } from "../../src/plain/sections.ts";

const tempDirs: string[] = [];
function makeTemp(): string {
  const dir = mkdtempSync(join(tmpdir(), "plain-parse-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

describe("import-templates, inherit-modules and parse-module", () => {
  it("exposes exact declared runtime exports on src/plain/index.ts", () => {
    const expectedRuntimeExports = [
      "describeStdlib",
      "isStack",
      "STDLIB_KINDS",
      "stdlibCatalogue",
      "stdlibTemplates",
      "conceptBeingTyped",
      "DEFAULT_CONCEPT_DEFINITIONS",
      "DEFAULT_CONCEPTS",
      "definitionText",
      "extractConceptsFromDefinition",
      "extractConceptsFromText",
      "findConcepts",
      "validateConcepts",
      "DIFF_HEADER",
      "locateDiffLines",
      "resolveTemplateDirs",
      "resourceFile",
      "highlightLine",
      "highlightLines",
      "roleOf",
      "lineNumber",
      "parseMarkdown",
      "renderTokens",
      "renderToMarkdown",
      "RESOURCE_MARKER",
      "attempt",
      "conceptsOf",
      "namesIn",
      "readModule",
      "BASE_DIRECTIVE",
      "IMPORTS_DIRECTIVE",
      "OUTDATED_FUNCTIONALITY_SYNTAX_HINT",
      "PLAIN_SOURCE_FILE_EXTENSION",
      "readPlainSourceMetadata",
      "functionalitiesOf",
      "sectionOf",
      "hasScheme",
      "linksIn",
      "keptForParse",
      "withParseCache",
      "modulePlainFile",
      "plainFileParser",
      "sharedPlainFileParse",
      "discoverTestPlainFiles",
      "readTestPlainFileText",
      "ACCEPTANCE_TEST_HEADING",
      "ACCEPTANCE_TESTS",
      "ALLOWED_SECTION_HEADINGS",
      "BASE_FUNCTIONAL_SPECS",
      "collectLinkedResources",
      "CONFORMANCE_TEST_HEADING",
      "CONFORMANCE_TESTS",
      "DEFINITIONS",
      "FUNCTIONAL_REQUIREMENTS",
      "getFrids",
      "getFunctionalSpecs",
      "getInheritedFunctionalSpecs",
      "mementoForFunction",
      "hasScenarios",
      "iterateFunctionalSpecs",
      "NON_FUNCTIONAL_REQUIREMENTS",
      "TEST_PLAIN_FILES",
      "TEST_REQUIREMENTS",
      "sectionMarkdown",
      "testedFuncIds",
      "isStdlibModule",
      "STDLIB_DIR",
      "FUNC_ID_KEY",
      "loadFrontmatter",
      "MODULE_KEY",
      "parseTestPlainFileSource",
    ].sort();

    expect(Object.keys(plainIndex).sort()).toEqual(expectedRuntimeExports);
  });

  it("tracks import origins across nested imports without including local items", () => {
    const dir = makeTemp();
    writeFileSync(
      join(dir, "common.plain"),
      "***definitions***\n- :Common: is common.\n\n***implementation reqs***\n- Common req.\n\n***test reqs***\n- Common test.\n",
    );
    writeFileSync(
      join(dir, "shared.plain"),
      "---\nimports: [common]\n---\n***definitions***\n- :Shared: is shared.\n\n***implementation reqs***\n- Shared req.\n\n***test reqs***\n- Shared test.\n",
    );
    writeFileSync(
      join(dir, "main.plain"),
      "---\nimports: [shared]\n---\n***definitions***\n- :Main: is main.\n\n***implementation reqs***\n- Main req.\n\n***test reqs***\n- Main test.\n\n***functional specs***\n# go\nUse :Common: :Shared: :Main:.\n",
    );

    const parsed = parsePlainFile("main", {}, [dir], [], ["main"]);
    expect(parsed.importedFrom.size).toBe(6);

    for (const heading of [DEFINITIONS, NON_FUNCTIONAL_REQUIREMENTS, TEST_REQUIREMENTS]) {
      const items = sectionOf(parsed.plainSource, heading)!.children;
      expect(parsed.importedFrom.get(items[0]!)).toBe("common");
      expect(parsed.importedFrom.get(items[1]!)).toBe("shared");
      expect(parsed.importedFrom.has(items[2]!)).toBe(false);
    }
  });

  it("inherits specs from all ancestors, exports only listed bases and validates standalone/base default exports", () => {
    const dir = makeTemp();
    writeFileSync(
      join(dir, "bottom.plain"),
      "---\nexported_concepts: [':Tally:']\n---\n***definitions***\n- :Tally: is count.\n\n***implementation reqs***\n- R.\n\n***functional specs***\n# count\nCount.\n",
    );
    writeFileSync(join(dir, "middle.plain"), "---\nbase: [bottom]\n---\n\n***implementation reqs***\n- R.\n\n***functional specs***\n# sum\nSum :Tally:.\n");
    writeFileSync(join(dir, "label.plain"), "***definitions***\n- :Label: is label.\n");
    writeFileSync(
      join(dir, "top.plain"),
      "---\nbase: [middle]\nimports: [label]\n---\n\n***implementation reqs***\n- R.\n\n***functional specs***\n# show\nShow :Label:.\n",
    );

    const [name, tree, bases] = plainFileParser(join(dir, "top.plain"), [dir]);
    expect(name).toBe("top");
    expect(bases).toEqual(["middle"]);
    expect(getInheritedFunctionalSpecs(tree).map((s) => `${s.module}:${s.funcId}`)).toEqual(["bottom:count", "middle:sum"]);
    expect(getSectionItems(tree, DEFINITIONS)).toEqual([{ markdown: "- :Label: is label." }]);
    const [ctx] = mementoForFunction(tree, "show");
    expect(ctx[DEFINITIONS]).toEqual(["- :Label: is label."]);

    // Standalone default export failure
    writeFileSync(
      join(dir, "bad.plain"),
      "---\nexported_concepts: [':Implementation:']\n---\n\n***implementation reqs***\n- R.\n\n***functional specs***\n# go\nHi.\n",
    );
    expect(() => plainFileParser(join(dir, "bad.plain"), [dir])).toThrow(
      "Plain syntax error: Module 'bad' cannot export default concept :Implementation:. Only user-defined concepts can be exported.",
    );

    // Missing base propagates ModuleDoesNotExistError
    writeFileSync(join(dir, "orphan.plain"), "---\nbase: missing\n---\n\n***implementation reqs***\n- R.\n\n***functional specs***\n# go\nHi.\n");
    expect(() => plainFileParser(join(dir, "orphan.plain"), [dir])).toThrow(ModuleDoesNotExistError);
    expect(() => plainFileParser(join(dir, "orphan.plain"), [dir])).toThrow("Module does not exist (missing).");

    // Indirect circular base
    writeFileSync(join(dir, "m.plain"), "---\nbase: n\n---\n\n***implementation reqs***\n- R.\n\n***functional specs***\n# a\nA.\n");
    writeFileSync(join(dir, "n.plain"), "---\nbase: m\n---\n\n***implementation reqs***\n- R.\n\n***functional specs***\n# b\nB.\n");
    expect(() => plainFileParser(join(dir, "m.plain"), [dir])).toThrow("Plain syntax error: Circular base module detected: n.");

    // allowNoFunctionalities still enforces implementation reqs
    writeFileSync(join(dir, "draft.plain"), "***implementation reqs***\n- Use TypeScript.\n");
    const [draftName, draftTree] = plainFileParser(join(dir, "draft.plain"), [dir], { allowNoFunctionalities: true });
    expect(draftName).toBe("draft");
    expect(getFunctionalSpecs(draftTree)).toEqual([]);
    expect(() => plainFileParser(join(dir, "draft.plain"), [dir])).toThrow(MissingFunctionalitiesError);

    writeFileSync(join(dir, "noreqs.plain"), "***definitions***\n- :A: is a.\n");
    expect(() => plainFileParser(join(dir, "noreqs.plain"), [dir], { allowNoFunctionalities: true })).toThrow(PlainSyntaxError);
  });
});
