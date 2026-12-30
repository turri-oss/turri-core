import { mkdirSync, mkdtempSync, rmSync, unlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { PlainSyntaxError } from "../../src/plain/errors.ts";
import { getFunctionalSpecs } from "../../src/plain/memento.ts";
import { conceptsOf, readModule } from "../../src/plain/module-concepts.ts";
import { keptForParse, withParseCache } from "../../src/plain/parse-cache.ts";
import { plainFileParser } from "../../src/plain/parser.ts";
import { functionalitiesOf } from "../../src/plain/sections.ts";

const tempDirs: string[] = [];
function makeTemp(): string {
  const dir = mkdtempSync(join(tmpdir(), "plain-cache-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

describe("reuse-parses", () => {
  it("shares scope cache within nested withParseCache and resets outside", () => {
    let evals = 0;
    const first = withParseCache(() => {
      const a = keptForParse("k", () => {
        evals += 1;
        return 1;
      });
      const b = withParseCache(() =>
        keptForParse("k", () => {
          evals += 1;
          return 2;
        }),
      );
      return [a, b];
    });
    const second = withParseCache(() =>
      keptForParse("k", () => {
        evals += 1;
        return 3;
      }),
    );
    expect(first).toEqual([1, 1]);
    expect(second).toBe(3);
    expect(evals).toBe(2);
  });

  it("invalidates cached parses on immediate equal-length edits with unchanged mtime and nested link target lifecycle", () => {
    const dir = makeTemp();
    const appFile = join(dir, "app.plain");
    const fixedTime = new Date(1_700_000_000_000);
    writeFileSync(appFile, "***implementation reqs***\n- Use ink.\n\n***functional specs***\n# paint\nPrint red.\n");
    utimesSync(appFile, fixedTime, fixedTime);

    const [, tree1] = plainFileParser(appFile, [dir]);
    expect(getFunctionalSpecs(tree1)[0]!.markdown).toBe("Print red.");
    // Mutating returned tree must not affect cached value
    getFunctionalSpecs(tree1)[0]!.markdown = "CORRUPTED";

    const [, tree1Again] = plainFileParser(appFile, [dir]);
    expect(getFunctionalSpecs(tree1Again)[0]!.markdown).toBe("Print red.");

    // Equal-length edit with identical timestamp
    writeFileSync(appFile, "***implementation reqs***\n- Use ink.\n\n***functional specs***\n# paint\nPrint sky.\n");
    utimesSync(appFile, fixedTime, fixedTime);
    const [, tree2] = plainFileParser(appFile, [dir]);
    expect(getFunctionalSpecs(tree2)[0]!.markdown).toBe("Print sky.");

    // Nested link target creation & deletion with existing parent directories
    const nestedDir = join(dir, "resources", "provider");
    mkdirSync(nestedDir, { recursive: true });
    const apiFile = join(dir, "api.plain");
    writeFileSync(
      apiFile,
      "***definitions***\n- :Api: is the API in [resources/provider/openapi.yaml](resources/provider/openapi.yaml).\n\n***implementation reqs***\n- Python.\n\n***functional specs***\n# call-the-api\nCall the :Api:.\n",
    );
    expect(() => plainFileParser(apiFile, [dir])).toThrow(/Link resources\/provider\/openapi\.yaml does not exist/);

    const openapi = join(nestedDir, "openapi.yaml");
    writeFileSync(openapi, "openapi: 3.1.0");
    expect(getFunctionalSpecs(plainFileParser(apiFile, [dir])[1])[0]!.id).toBe("call-the-api");

    unlinkSync(openapi);
    expect(() => plainFileParser(apiFile, [dir])).toThrow(/Link resources\/provider\/openapi\.yaml does not exist/);
  });
});

describe("inspect-concepts", () => {
  it("lists visible concepts with origins and recovers across broken headers, missing imports/bases and missing links", () => {
    const dir = makeTemp();
    writeFileSync(
      join(dir, "base.plain"),
      "---\nexported_concepts: [':Order:']\n---\n***definitions***\n- :User: is a person who signs up.\n- :Order: is what a :User: pays for.\n- :Secret: is kept to itself.\n\n***implementation reqs***\n- R.\n\n***functional specs***\n# s\nS.\n",
    );
    writeFileSync(join(dir, "shared.plain"), "***definitions***\n- :Money: is an amount in euros.\n");
    writeFileSync(
      join(dir, "broken.plain"),
      "---\nimports: [missing, shared]\nbase: [base, nowhere]\n---\n***definitions***\n- :Thing: is local.\n\n***implementation reqs***\n- R.\n\n***functional specs***\n# go\nUse :Thing:.\n",
    );

    const concepts = conceptsOf(join(dir, "broken.plain"), [dir]);
    const nonBuiltins = concepts.filter((c) => c.module !== null).map((c) => [c.concept, c.module]);
    expect(nonBuiltins).toEqual([
      [":Money:", "shared"],
      [":Thing:", "broken"],
      [":Order:", "base"],
      [":User:", "base"],
    ]);

    // Missing link target still returns parsed local sections in readModule
    const viewFile = join(dir, "view.plain");
    writeFileSync(viewFile, "***implementation reqs***\n- R.\n\n\n***functional specs***\n# show\nSee [Guide](guide.md).\n");
    expect(() => plainFileParser(viewFile, [dir])).toThrow(PlainSyntaxError);
    const inspected = readModule("view", viewFile, [dir]);
    expect(inspected.parsed).toBeDefined();
    expect(functionalitiesOf(inspected.parsed!.plainSource)[0]!.id).toBe("show");
  });
});
