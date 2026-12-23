/**
 * Unit tests for module parsing, imports, inheritance, and parse caching
 * (`plain:parse-module`, `plain:import-templates`, `plain:inherit-modules`, `plain:reuse-parses`).
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { ImportedModuleWithFunctionalitiesError, ModuleDoesNotExistError } from "../../src/plain/errors.ts";
import { DEFINITIONS, LIST_SECTION_HEADINGS, mementoForFunction } from "../../src/plain/memento.ts";
import { keptForParse, withParseCache } from "../../src/plain/parse-cache.ts";
import { parseModuleChain, parsePlainFile, plainFileParser } from "../../src/plain/parser.ts";
import { sectionOf } from "../../src/plain/sections.ts";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "plain-parser-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("plain:parse-module, import-templates, inherit-modules, reuse-parses", () => {
  it("merges imports depth-first, inherits base chain, and rejects imported functional specs", () => {
    const dir = makeTempDir();
    fs.writeFileSync(path.join(dir, "common.plain"), "***implementation reqs***\n\n- Common req.\n");
    fs.writeFileSync(
      path.join(dir, "base.plain"),
      "---\nexported_concepts:\n  - :BaseConcept:\n---\n***definitions***\n\n- :BaseConcept: is base.\n\n***implementation reqs***\n\n- Base req.\n\n***functional specs***\n\n# b-one\n\nBase spec.\n",
    );
    fs.writeFileSync(
      path.join(dir, "app.plain"),
      "---\nbase: base\nimports: common\n---\n***implementation reqs***\n\n- App req.\n\n***functional specs***\n\n# a-one\n\nApp spec using :BaseConcept:.\n",
    );

    const chain = parseModuleChain(path.join(dir, "app.plain"), [dir]);
    expect(chain.map(([name]) => name)).toEqual(["base", "app"]);
    const appTree = chain[1]![1];
    expect((appTree["implementation reqs"] as Array<{ markdown: string }>).map((i) => i.markdown)).toEqual(["- Common req.", "- App req."]);

    fs.writeFileSync(path.join(dir, "bad-imp.plain"), "***functional specs***\n\n# bad\n\nNot allowed.\n");
    fs.writeFileSync(path.join(dir, "importer.plain"), "---\nimports: bad-imp\n---\n***implementation reqs***\n\n- Req.\n");
    expect(() => plainFileParser(path.join(dir, "importer.plain"), [dir], { allowNoFunctionalities: true })).toThrow(ImportedModuleWithFunctionalitiesError);
  });

  it("shares keptForParse results within a synchronous scope and isolates fresh scopes", () => {
    let calls = 0;
    const r1 = withParseCache(() => {
      const a = keptForParse("k", () => ++calls);
      const b = withParseCache(() => keptForParse("k", () => ++calls));
      return [a, b];
    });
    expect(r1).toEqual([1, 1]);
    const r2 = withParseCache(() => keptForParse("k", () => ++calls));
    expect(r2).toBe(2);
  });

  it("suppresses identical trimmed definitions and does not inherit implementation reqs", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "plain-inherit-"));
    tempDirs.push(dir);
    fs.writeFileSync(
      path.join(dir, "base.plain"),
      '---\nexported_concepts: ":Shared:"\n---\n***definitions***\n\n- :Shared: same\n\n***implementation reqs***\n\n- Base req.\n\n***functional specs***\n\n# b1\n\nBase.\n',
    );
    fs.writeFileSync(
      path.join(dir, "child.plain"),
      "---\nbase: base\n---\n***definitions***\n\n- :Shared: same\n\n***implementation reqs***\n\n- Child req.\n\n***functional specs***\n\n# c1\n\nChild.\n",
    );
    const [, tree] = plainFileParser(path.join(dir, "child.plain"), [dir]);
    expect(tree.definitions).toHaveLength(1);
    expect(tree["implementation reqs"]).toEqual([{ markdown: "- Child req." }]);
  });

  it("detects indirect circular bases, inherits exported dependencies and ancestor specs, and allows no functionalities", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "plain-parser-inherit-"));
    tempDirs.push(dir);

    // Indirect circular base: m -> n -> m
    fs.writeFileSync(path.join(dir, "m.plain"), "---\nbase: n\n---\n***implementation reqs***\n\n- Req.\n\n***functional specs***\n\n# f\n\nBody\n");
    fs.writeFileSync(path.join(dir, "n.plain"), "---\nbase: m\n---\n***implementation reqs***\n\n- Req.\n\n***functional specs***\n\n# g\n\nBody\n");
    expect(() => plainFileParser(path.join(dir, "m.plain"), [dir])).toThrow(/Circular base module detected:/);

    // Exported dependency + inherited functional specs returned by plainFileParser directly + allowNoFunctionalities
    fs.writeFileSync(path.join(dir, "seed.plain"), "***definitions***\n\n- :Seed: origin.\n\n***implementation reqs***\n\n- Req.\n");
    fs.writeFileSync(
      path.join(dir, "parent.plain"),
      '---\nimports: seed\nexported_concepts: ":Fruit:"\n---\n***definitions***\n\n- :Fruit: from :Seed:.\n- :Hidden: secret.\n\n***implementation reqs***\n\n- Req.\n\n***functional specs***\n\n# p1\n\nParent body\n',
    );
    fs.writeFileSync(path.join(dir, "leaf.plain"), "---\nbase: parent\n---\n***implementation reqs***\n\n- Use :Fruit:.\n");
    const [, leafTree] = plainFileParser(path.join(dir, "leaf.plain"), [dir], { allowNoFunctionalities: true });
    expect((leafTree.definitions as Array<{ markdown: string }>).map((d) => d.markdown)).toEqual(["- :Seed: origin.", "- :Fruit: from :Seed:."]);
    expect((leafTree["base functional specs"] as Array<{ module: string; id: string }>).map((f) => ({ module: f.module, id: f.id }))).toEqual([
      { module: "parent", id: "p1" },
    ]);

    // Unrelated base roots rejected
    fs.writeFileSync(path.join(dir, "u1.plain"), "***implementation reqs***\n\n- Req.\n\n***functional specs***\n\n# f1\n\nBody\n");
    fs.writeFileSync(path.join(dir, "u2.plain"), "***implementation reqs***\n\n- Req.\n\n***functional specs***\n\n# f2\n\nBody\n");
    fs.writeFileSync(
      path.join(dir, "unrelated.plain"),
      "---\nbase:\n  - u1\n  - u2\n---\n***implementation reqs***\n\n- Req.\n\n***functional specs***\n\n# f3\n\nBody\n",
    );
    expect(() => plainFileParser(path.join(dir, "unrelated.plain"), [dir])).toThrow(/Base modules 'u1' and 'u2' do not form a single ordered chain\./);
  });

  it("pairs only imported items with their writing module in importedFrom across all list sections", () => {
    const dir = makeTempDir();
    fs.writeFileSync(path.join(dir, "c.plain"), "***definitions***\n\n- :C: is C.\n\n***implementation reqs***\n\n- C impl.\n\n***test reqs***\n\n- C test.\n");
    fs.writeFileSync(
      path.join(dir, "s.plain"),
      "---\nimports: c\n---\n***definitions***\n\n- :S: is S.\n\n***implementation reqs***\n\n- S impl.\n\n***test reqs***\n\n- S test.\n",
    );
    fs.writeFileSync(
      path.join(dir, "m.plain"),
      "---\nimports: s\n---\n***definitions***\n\n- :M: is M.\n\n***implementation reqs***\n\n- M impl.\n\n***test reqs***\n\n- M test.\n\n***functional specs***\n\n# go\n\nRun\n",
    );

    const res = parsePlainFile("m", {}, [dir], [], []);
    expect(res.importedFrom.size).toBe(6);
    for (const sec of LIST_SECTION_HEADINGS) {
      const items = sectionOf(res.plainSource, sec)?.children ?? [];
      expect(items).toHaveLength(3);
      expect(res.importedFrom.get(items[0]!)).toBe("c");
      expect(res.importedFrom.get(items[1]!)).toBe("s");
      expect(res.importedFrom.has(items[2]!)).toBe(false);
    }
  });

  it("excludes unlisted grandparent exports from entry definitions and selected spec contexts", () => {
    const dir = makeTempDir();
    fs.writeFileSync(
      path.join(dir, "bot.plain"),
      "---\nexported_concepts:\n  - :G:\n---\n***definitions***\n\n- :G: is grand.\n\n***implementation reqs***\n\n- Bot req.\n\n***functional specs***\n\n# f1\n\nB1\n",
    );
    fs.writeFileSync(
      path.join(dir, "mid.plain"),
      "---\nbase: bot\n---\n***implementation reqs***\n\n- Mid req.\n\n***functional specs***\n\n# f2\n\nUse :G:.\n",
    );
    fs.writeFileSync(
      path.join(dir, "top.plain"),
      "---\nbase: mid\n---\n***definitions***\n\n- :L: is local.\n\n***implementation reqs***\n\n- Top req.\n\n***functional specs***\n\n# f3\n\nUse :L:.\n",
    );

    const [, tree] = plainFileParser(path.join(dir, "top.plain"), [dir]);
    expect(tree[DEFINITIONS]).toEqual([{ markdown: "- :L: is local." }]);
    const [ctx] = mementoForFunction(tree, "f3");
    expect(ctx[DEFINITIONS]).toEqual(["- :L: is local."]);
  });

  it("propagates ModuleDoesNotExistError for a missing ordinary base", () => {
    const dir = makeTempDir();
    fs.writeFileSync(
      path.join(dir, "orphan.plain"),
      "---\nbase: missing\n---\n***implementation reqs***\n\n- Req.\n\n***functional specs***\n\n# go\n\nRun.\n",
    );
    expect(() => plainFileParser(path.join(dir, "orphan.plain"), [dir])).toThrowError(new ModuleDoesNotExistError("Module does not exist (missing)."));
  });

  it("invalidates cached errors and successes when a nested link target is created or deleted", () => {
    const dir = makeTempDir();
    const nestedDir = path.join(dir, "resources", "provider");
    fs.mkdirSync(nestedDir, { recursive: true });
    const targetFile = path.join(nestedDir, "openapi.yaml");
    const appFile = path.join(dir, "app.plain");
    fs.writeFileSync(
      appFile,
      "***definitions***\n\n- :Api: is in [resources/provider/openapi.yaml](resources/provider/openapi.yaml).\n\n***implementation reqs***\n\n- Req.\n\n***functional specs***\n\n# call\n\nCall :Api:.\n",
    );

    expect(() => plainFileParser(appFile, [dir])).toThrow(/Link resources\/provider\/openapi\.yaml does not exist/);
    fs.writeFileSync(targetFile, "openapi: 3.1.0\n", "utf-8");
    const [, tree] = plainFileParser(appFile, [dir]);
    expect(tree[DEFINITIONS]).toEqual([
      {
        markdown: "- :Api: is in `[resource]resources/provider/openapi.yaml`.",
        linked_resources: [{ text: "resources/provider/openapi.yaml", target: "resources/provider/openapi.yaml" }],
      },
    ]);
    fs.unlinkSync(targetFile);
    expect(() => plainFileParser(appFile, [dir])).toThrow(/Link resources\/provider\/openapi\.yaml does not exist/);
  });
});
