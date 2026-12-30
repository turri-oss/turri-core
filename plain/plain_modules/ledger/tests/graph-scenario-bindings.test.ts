// conformance tests of project:graph-scenario-bindings
import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { requireDefined, withTempDir, writeFixture } from "./support/plain.ts";
import { assertSamePath, loadProject } from "./support/project.ts";

// conformance scenario link-scenario of project:graph-scenario-bindings
void test("link-scenario: links test plain file and functional spec bidirectionally with scenario line", async () => {
  const { plainGraph } = await loadProject();
  await withTempDir("project-graph-link-scenario-", (dir) => {
    writeFixture(dir, "app.plain", "***implementation reqs***\n- Node.\n\n***functional specs***\n# open\nOpen.\n");
    const testFile = writeFixture(
      dir,
      "tests/app/open.plain",
      ["---", "module: app", "func_id: open", "---", "", "***conformance tests***", "", "# opens", "It opens.", ""].join("\n"),
    );

    const graph = plainGraph(dir);
    const openItem = requireDefined(
      Object.values(graph.items).find((i) => i.module === "app" && i.funcId === "open"),
      "Expected app:open item",
    );
    const fileNode = requireDefined(
      graph.testPlainFiles.find((t) => t.file === testFile),
      "Expected test file node",
    );

    assert.strictEqual(fileNode.error, undefined);
    assert.strictEqual(fileNode.item, openItem.id);
    assert.strictEqual(openItem.testPlainFile, testFile);
    assert.deepStrictEqual(fileNode.conformance, [{ id: "opens", text: "It opens.", line: 8 }]);
    assert.deepStrictEqual(fileNode.acceptance, []);
    assert.deepStrictEqual(openItem.scenarios, {
      conformance: [{ id: "opens", text: "It opens.", line: 8 }],
      acceptance: [],
    });
  });
});

// acceptance scenario unbound-files-stay-separate of project:graph-scenario-bindings
void test("unbound-files-stay-separate: keeps missing-spec, misplaced and unparseable test files separate from valid bindings", async () => {
  const { plainGraph } = await loadProject();
  await withTempDir("project-graph-unbound-separate-", (dir) => {
    writeFixture(dir, "app.plain", "***implementation reqs***\n- Node.\n\n***functional specs***\n# open\nOpen.\n");
    writeFixture(dir, "other.plain", "***implementation reqs***\n- Node.\n\n***functional specs***\n# open\nOther open.\n\n# gone\nOther gone.\n");

    const validOpenContent = [
      "---",
      "module: app",
      "func_id: open",
      "---",
      "",
      "***conformance tests***",
      "",
      "# opens",
      "It opens.",
      "",
      "***acceptance tests***",
      "",
      "# fails",
      "It fails.",
      "",
    ].join("\n");
    const appGoneContent = ["---", "module: app", "func_id: gone", "---", "", "***conformance tests***", "", "# works", "It works.", ""].join("\n");

    const openFile = writeFixture(dir, "tests/app/open.plain", validOpenContent);
    const goneFile = writeFixture(dir, "tests/app/gone.plain", appGoneContent);
    const copyFile = writeFixture(dir, "tests/other/copy.plain", validOpenContent);
    const missingCopyFile = writeFixture(dir, "tests/other/missing.plain", appGoneContent);
    const badFile = writeFixture(
      dir,
      "tests/app/bad.plain",
      ["---", "module: app", "func_id: open", "---", "***acceptance tests***", "", "***conformance tests***", ""].join("\n"),
    );

    const graph = plainGraph(dir);
    assert.strictEqual(graph.testPlainFiles.length, 5);

    const byFile = (filePath: string) =>
      requireDefined(
        graph.testPlainFiles.find((t) => t.file === filePath),
        `Expected node for ${filePath}`,
      );

    const appOpenItem = requireDefined(
      Object.values(graph.items).find((i) => i.module === "app" && i.funcId === "open"),
      "Expected app:open item",
    );
    const otherOpenItem = requireDefined(
      Object.values(graph.items).find((i) => i.module === "other" && i.funcId === "open"),
      "Expected other:open item",
    );
    const otherGoneItem = requireDefined(
      Object.values(graph.items).find((i) => i.module === "other" && i.funcId === "gone"),
      "Expected other:gone item",
    );

    const openNode = byFile(openFile);
    assert.strictEqual(openNode.error, undefined);
    assert.strictEqual(openNode.item, appOpenItem.id);
    assert.strictEqual(appOpenItem.testPlainFile, openFile);
    const expectedOpenScenarios = {
      conformance: [{ id: "opens", text: "It opens.", line: 8 }],
      acceptance: [{ id: "fails", text: "It fails.", line: 13 }],
    };
    assert.deepStrictEqual(openNode.conformance, expectedOpenScenarios.conformance);
    assert.deepStrictEqual(openNode.acceptance, expectedOpenScenarios.acceptance);
    assert.deepStrictEqual(appOpenItem.scenarios, expectedOpenScenarios);

    const goneNode = byFile(goneFile);
    assert.strictEqual(goneNode.module, "app");
    assert.strictEqual(goneNode.funcId, "gone");
    assert.strictEqual(goneNode.item, null);
    assert.deepStrictEqual(goneNode.conformance, [{ id: "works", text: "It works.", line: 8 }]);
    assert.deepStrictEqual(goneNode.acceptance, []);
    assert.ok(
      goneNode.error?.includes("app:gone") && goneNode.error?.includes("no such functional spec"),
      `Expected missing spec diagnostic, got: ${String(goneNode.error)}`,
    );

    const copyNode = byFile(copyFile);
    assert.strictEqual(copyNode.module, "app");
    assert.strictEqual(copyNode.funcId, "open");
    assert.strictEqual(copyNode.item, null);
    assert.deepStrictEqual(copyNode.conformance, expectedOpenScenarios.conformance);
    assert.deepStrictEqual(copyNode.acceptance, expectedOpenScenarios.acceptance);
    assert.ok(copyNode.error?.includes("tests/app/"), `Expected placement error naming tests/app/, got: ${String(copyNode.error)}`);

    const missingCopyNode = byFile(missingCopyFile);
    assert.strictEqual(missingCopyNode.module, "app");
    assert.strictEqual(missingCopyNode.funcId, "gone");
    assert.strictEqual(missingCopyNode.item, null);
    assert.deepStrictEqual(missingCopyNode.conformance, [{ id: "works", text: "It works.", line: 8 }]);
    assert.ok(
      missingCopyNode.error?.includes("tests/app/") && !missingCopyNode.error?.includes("no such functional spec"),
      `Expected placement error rather than missing spec, got: ${String(missingCopyNode.error)}`,
    );

    for (const otherItem of [otherOpenItem, otherGoneItem]) {
      assert.strictEqual(otherItem.testPlainFile, null);
      assert.deepStrictEqual(otherItem.scenarios, { conformance: [], acceptance: [] });
    }

    const badNode = byFile(badFile);
    assert.ok(typeof badNode.error === "string" && badNode.error.length > 0);
    assert.strictEqual(badNode.module, null);
    assert.strictEqual(badNode.funcId, null);
    assert.strictEqual(badNode.item, null);
    assert.deepStrictEqual(badNode.conformance, []);
    assert.deepStrictEqual(badNode.acceptance, []);
  });
});

// acceptance scenario inherited-overlapping-roots of project:graph-scenario-bindings
void test("inherited-overlapping-roots: inherits base test-dir across discovery, checks, inventory and graph while flagging obsolete copy", async () => {
  const { checkPlainFile, checkPlainTargets, plainGraph, projectFiles, testDirOf } = await loadProject();
  await withTempDir("project-graph-overlapping-roots-", (dir) => {
    writeFixture(dir, "config.turri.yaml", "test-dir: tests\n");
    writeFixture(dir, "config.turri.base.yaml", "test-dir: tests/stack\n");
    const base = writeFixture(dir, "base.plain", "***implementation reqs***\n- Node.\n\n***functional specs***\n# sign-up\nSign up.\n");
    const app = writeFixture(dir, "app.plain", "---\nbase: base\n---\n***implementation reqs***\n- Node.\n\n***functional specs***\n# fill-cart\nFill cart.\n");

    const baseTest = writeFixture(
      dir,
      "tests/stack/base/sign-up.plain",
      ["---", "module: base", "func_id: sign-up", "---", "", "***conformance tests***", "", "# works", "It works.", ""].join("\n"),
    );
    const appTestContent = ["---", "module: app", "func_id: fill-cart", "---", "", "***conformance tests***", "", "# works", "It works.", ""].join("\n");
    const appTest = writeFixture(dir, "tests/stack/app/fill-cart.plain", appTestContent);
    const oldTest = writeFixture(dir, "tests/app/old.plain", appTestContent);

    const expectedStackRoot = path.join(dir, "tests", "stack");
    assertSamePath(testDirOf(base), expectedStackRoot);
    assertSamePath(testDirOf(app), expectedStackRoot);

    const inv = projectFiles(dir);
    assert.deepStrictEqual(
      inv.testPlainFiles.map((f) => f.path),
      [oldTest, appTest, baseTest].sort(),
    );
    const invOld = requireDefined(
      inv.testPlainFiles.find((f) => f.path === oldTest),
      "Expected old.plain in inventory",
    );
    assert.ok(invOld.problem?.includes("tests/stack/app/"), `Expected tests/stack/app/ in inventory problem: ${String(invOld.problem)}`);
    assert.strictEqual(inv.testPlainFiles.find((f) => f.path === appTest)?.problem, undefined);
    assert.strictEqual(inv.testPlainFiles.find((f) => f.path === baseTest)?.problem, undefined);

    const baseCheck = checkPlainFile(base);
    assert.strictEqual(baseCheck.ok, true);
    assert.deepStrictEqual(baseCheck.functionalSpecs, [
      { funcId: "sign-up", testPlainFiles: ["tests/stack/base/sign-up.plain"], conformance: 1, acceptance: 0 },
    ]);

    const appCheck = checkPlainFile(app);
    assert.strictEqual(appCheck.ok, true);
    assert.deepStrictEqual(appCheck.functionalSpecs, [
      { funcId: "fill-cart", testPlainFiles: ["tests/stack/app/fill-cart.plain"], conformance: 1, acceptance: 0 },
    ]);

    const appTargetResults = checkPlainTargets(app);
    assert.strictEqual(appTargetResults.length, 2);
    assert.strictEqual(appTargetResults[0]?.ok, true);
    assert.strictEqual(appTargetResults[1]?.ok, false);
    assert.strictEqual(appTargetResults[1]?.problems?.length, 1);
    assert.ok(appTargetResults[1]?.problems?.[0]?.includes("tests/app/old.plain"));

    for (const [modDir, modName] of [
      [path.join(dir, "tests", "stack", "base"), "base"],
      [path.join(dir, "tests", "stack", "app"), "app"],
    ] as const) {
      const folderResults = checkPlainTargets(modDir);
      assert.strictEqual(folderResults.length, 1);
      assert.strictEqual(folderResults[0]?.ok, false);
      assert.ok(folderResults[0]?.error?.includes(modName), `Expected refusal naming ${modName}, got: ${String(folderResults[0]?.error)}`);
    }

    const graph = plainGraph(dir);
    assert.deepStrictEqual(
      graph.testPlainFiles.map((t) => t.file),
      [oldTest, appTest, baseTest].sort(),
    );

    const signUpItem = requireDefined(
      Object.values(graph.items).find((i) => i.module === "base" && i.funcId === "sign-up"),
      "Expected base:sign-up item",
    );
    const fillCartItem = requireDefined(
      Object.values(graph.items).find((i) => i.module === "app" && i.funcId === "fill-cart"),
      "Expected app:fill-cart item",
    );

    const baseNode = requireDefined(
      graph.testPlainFiles.find((t) => t.file === baseTest),
      "Expected base test node",
    );
    const appNode = requireDefined(
      graph.testPlainFiles.find((t) => t.file === appTest),
      "Expected app test node",
    );
    const oldNode = requireDefined(
      graph.testPlainFiles.find((t) => t.file === oldTest),
      "Expected old test node",
    );

    assert.strictEqual(baseNode.error, undefined);
    assert.strictEqual(baseNode.item, signUpItem.id);
    assert.strictEqual(signUpItem.testPlainFile, baseTest);
    assert.deepStrictEqual(baseNode.conformance, [{ id: "works", text: "It works.", line: 8 }]);
    assert.deepStrictEqual(baseNode.acceptance, []);

    assert.strictEqual(appNode.error, undefined);
    assert.strictEqual(appNode.item, fillCartItem.id);
    assert.strictEqual(fillCartItem.testPlainFile, appTest);
    assert.deepStrictEqual(appNode.conformance, [{ id: "works", text: "It works.", line: 8 }]);
    assert.deepStrictEqual(appNode.acceptance, []);

    assert.strictEqual(oldNode.item, null);
    assert.ok(oldNode.error?.includes("tests/stack/app/"), `Expected tests/stack/app/ in graph error: ${String(oldNode.error)}`);
  });
});
