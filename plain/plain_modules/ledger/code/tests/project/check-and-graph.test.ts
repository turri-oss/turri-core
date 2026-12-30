import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CONFIG_FILE } from "../../src/project/config-files.ts";
import { checkModule, checkModules } from "../../src/project/module-check.ts";
import { checkPlainFile, checkPlainTargets, formatCheckResults } from "../../src/project/plain-check.ts";
import { plainGraph } from "../../src/project/plain-graph.ts";

describe("plain-check, module-check and plain-graph", () => {
  let tmp: string;
  let origHome: string | undefined;

  beforeEach(() => {
    tmp = mkdtempSync(join(tmpdir(), "turri-proj-chk-"));
    origHome = process.env.TURRI_HOME;
    process.env.TURRI_HOME = join(tmp, "global-home");
  });

  afterEach(() => {
    if (origHome === undefined) delete process.env.TURRI_HOME;
    else process.env.TURRI_HOME = origHome;
    rmSync(tmp, { recursive: true, force: true });
  });

  it("checks sources, link clashes, obsolete syntax, grouped placement and formats results", () => {
    const proj = join(tmp, "chk");
    mkdirSync(join(proj, "tests", "todo"), { recursive: true });
    mkdirSync(join(proj, "tests", "todos"), { recursive: true });
    writeFileSync(join(proj, "first.txt"), "1");
    writeFileSync(join(proj, "second.txt"), "2");
    writeFileSync(join(proj, "todo.plain"), "***implementation reqs***\n- Node.\n\n***functional specs***\n# add-task\nSee [the example](first.txt).\n");
    writeFileSync(join(proj, "app.plain"), "***implementation reqs***\n- Node.\n\n***functional specs***\n# open\nHi.\n");
    writeFileSync(join(proj, "tests", "broken.plain"), "---\n[broken\n---\n");
    writeFileSync(join(proj, "tests", "todos", "x.plain"), "---\nmodule: todo\nfunc_id: add-task\n---\n***conformance tests***\n# ok\nWorks.\n");

    const results = checkPlainTargets(proj);
    expect(results).toHaveLength(3);
    expect(results[0]!.ok).toBe(true);
    expect(results[1]!.ok).toBe(true);
    expect(results[2]!.ok).toBe(false);
    expect(results[2]!.file).toBe("tests/");
    expect(results[2]!.errorType).toBe("2 test plain files outside a module's folder");
    expect(results[2]!.error).toBeUndefined();
    expect(results[2]!.problems).toEqual([
      "tests/broken.plain - move it to the folder of its module, in the test folder",
      "tests/todos/x.plain - no module todos; module: todo is in tests/todo/",
    ]);
    expect(formatCheckResults([results[2]!])).toBe(
      [
        "FAIL  tests/  2 test plain files outside a module's folder",
        "        tests/broken.plain - move it to the folder of its module, in the test folder",
        "        tests/todos/x.plain - no module todos; module: todo is in tests/todo/",
      ].join("\n"),
    );

    writeFileSync(
      join(proj, "tests", "todo", "cases.plain"),
      "---\nmodule: todo\nfunc_id: add-task\n---\n***acceptance tests***\n# out\nSee [the example](second.txt).\n",
    );
    const clash = checkPlainFile(join(proj, "todo.plain"));
    expect(clash.ok).toBe(false);
    expect(clash.errorType).toBe("1 link text naming more than one file");
    expect(clash.problems).toEqual([
      "[the example] links first.txt and second.txt - one link text names one file in a module, its scenarios included: give each file a text of its own",
    ]);

    const oldFile = join(proj, "old.plain");
    writeFileSync(oldFile, "***implementation reqs***\n\n- Node.\n\n***functional specs***\n\n- A task can be added.\n");
    const oldRes = checkPlainFile(oldFile);
    expect(oldRes.ok).toBe(false);
    expect(oldRes.nextStep).toBe(
      "old.plain is in the old ***plain syntax. Ask turri to convert it: it goes one module at a time, proposing func-ids and test plain files, and asks you before writing anything.",
    );
  });

  it("check-project-modules reports conformance off, testing gaps and tip warnings", () => {
    const proj = join(tmp, "modchk");
    mkdirSync(join(proj, "tests", "app"), { recursive: true });
    writeFileSync(join(proj, "core.plain"), "***implementation reqs***\n- Node.\n\n***functional specs***\n# start\nBegin.\n");
    writeFileSync(join(proj, "app.plain"), "---\nbase: core\n---\n***implementation reqs***\n- Node.\n\n***functional specs***\n# open\nOpen.\n");
    writeFileSync(join(proj, "tests", "app", "open.plain"), "---\nmodule: app\nfunc_id: open\n---\n***conformance tests***\n# ok\nWorks.\n");

    const offRes = checkModule(join(proj, "app.plain"));
    expect(offRes.ok).toBe(true);
    expect(offRes.warnings?.[0]).toContain("conformance tests are off");

    writeFileSync(join(proj, CONFIG_FILE), "conformance-tests: true\n");
    const coreRes = checkModule(join(proj, "core.plain"));
    expect(coreRes.ok).toBe(true);
    expect(coreRes.warnings?.[0]).toContain("app");
    expect(coreRes.warnings?.[0]).toContain("app:open");
    expect(checkModules(proj).every((r) => r.ok)).toBe(true);
  });

  it("plain-graph links modules, items, concepts, resources and scenario bindings including broken recovery", () => {
    const proj = join(tmp, "graph");
    mkdirSync(join(proj, "template"), { recursive: true });
    mkdirSync(join(proj, "tests", "app"), { recursive: true });
    mkdirSync(join(proj, "tests", "other"), { recursive: true });
    writeFileSync(join(proj, "guide.md"), "Guide");
    writeFileSync(join(proj, "template", "shared.plain"), "***definitions***\n\n- :Money: is an amount in euros.\n\n***implementation reqs***\n\n- Python.\n");
    writeFileSync(
      join(proj, "base.plain"),
      '---\nexported_concepts: [":User:", ":Order:"]\n---\n\n***definitions***\n\n- :User: is a person.\n\n- :Order: is what a :User: pays for.\n\n***implementation reqs***\n\n- Python.\n\n***functional specs***\n\n# sign-up\n:User: can sign up.\n',
    );
    writeFileSync(
      join(proj, "app.plain"),
      "---\nimports: [shared]\nbase: base\n---\n\n***definitions***\n\n- :Cart: is the :Order: a :User: prices in :Money: for that :User:.\n\n***functional specs***\n\n# fill-cart\n:User: fills :Cart: and reads [Guide](guide.md).\n",
    );
    writeFileSync(
      join(proj, "tests", "app", "fill-cart.plain"),
      "---\nmodule: app\nfunc_id: fill-cart\n---\n\n***conformance tests***\n\n# works\nIt works.\n",
    );
    writeFileSync(join(proj, "tests", "app", "gone.plain"), "---\nmodule: app\nfunc_id: gone\n---\n\n***conformance tests***\n\n# nope\nMissing.\n");
    writeFileSync(join(proj, "tests", "other", "copy.plain"), "---\nmodule: app\nfunc_id: fill-cart\n---\n\n***conformance tests***\n\n# works\nIt works.\n");

    const g = plainGraph(proj);
    expect(g.modules.map((m) => m.module)).toEqual(["app", "base", "shared"]);
    const appMod = g.modules.find((m) => m.module === "app")!;
    expect(appMod.error).toBeUndefined();
    expect(appMod.imports).toEqual([{ name: "shared", file: resolve(proj, "template", "shared.plain") }]);
    expect(appMod.base).toEqual([{ name: "base", file: resolve(proj, "base.plain") }]);

    const fillItem = g.items.find((i) => i.funcId === "fill-cart")!;
    expect(fillItem.testPlainFile).toBe(resolve(proj, "tests", "app", "fill-cart.plain"));
    expect(fillItem.scenarios?.conformance).toEqual([{ id: "works", text: "It works.", line: 8 }]);
    expect(fillItem.resources).toEqual([{ text: "Guide", target: "guide.md", file: resolve(proj, "guide.md"), line: 13 }]);

    const goneNode = g.testPlainFiles.find((t) => t.file === resolve(proj, "tests", "app", "gone.plain"))!;
    expect(goneNode.item).toBeNull();
    expect(goneNode.error).toContain("app:gone");
    expect(goneNode.error).toContain("no such functional spec");

    const copyNode = g.testPlainFiles.find((t) => t.file === resolve(proj, "tests", "other", "copy.plain"))!;
    expect(copyNode.item).toBeNull();
    expect(copyNode.error).toContain("tests/app/");
  });
});
