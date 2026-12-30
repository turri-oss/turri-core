// conformance tests of project:graph-module-links
import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { requireDefined, withTempDir, writeFixture } from "./support/plain.ts";
import { assertSamePath, loadProject } from "./support/project.ts";

// conformance scenario reverse-links of project:graph-module-links
void test("reverse-links: builds ordered module graph with forward and reverse import and base links", async () => {
  const { plainGraph } = await loadProject();
  await withTempDir("project-graph-reverse-links-", (dir) => {
    const shared = writeFixture(
      dir,
      "template/shared.plain",
      ["***definitions***", "- :Money: an amount.", "", "***implementation reqs***", "- Node.", ""].join("\n"),
    );
    const core = writeFixture(
      dir,
      "core.plain",
      [
        "---",
        "exported_concepts: [':Order:']",
        "---",
        "***definitions***",
        "- :Order: a customer order.",
        "",
        "***implementation reqs***",
        "- Node.",
        "",
        "***functional specs***",
        "# start",
        "Start :Order:.",
        "",
      ].join("\n"),
    );
    const app = writeFixture(
      dir,
      "app.plain",
      [
        "---",
        "imports: [shared]",
        "base: core",
        "---",
        "***definitions***",
        "- :Cart: holds :Order: in :Money:.",
        "",
        "***functional specs***",
        "# fill-cart",
        "Fill :Cart:.",
        "",
      ].join("\n"),
    );

    const graph = plainGraph(dir);
    assert.deepStrictEqual(
      graph.modules.map((m) => m.module),
      ["app", "core", "shared"],
    );

    const appNode = requireDefined(graph.modules[0], "Expected app node");
    const coreNode = requireDefined(graph.modules[1], "Expected core node");
    const sharedNode = requireDefined(graph.modules[2], "Expected shared node");

    assert.strictEqual(appNode.error, undefined);
    assert.strictEqual(coreNode.error, undefined);
    assert.strictEqual(sharedNode.error, undefined);

    assert.strictEqual(appNode.imports.length, 1);
    assert.strictEqual(appNode.imports[0]?.name, "shared");
    assertSamePath(appNode.imports[0]?.file ?? undefined, shared);
    assert.strictEqual(appNode.base.length, 1);
    assert.strictEqual(appNode.base[0]?.name, "core");
    assertSamePath(appNode.base[0]?.file ?? undefined, core);
    assert.deepStrictEqual(appNode.importedBy, []);
    assert.deepStrictEqual(appNode.baseOf, []);

    assert.deepStrictEqual(sharedNode.imports, []);
    assert.deepStrictEqual(sharedNode.base, []);
    assert.deepStrictEqual(sharedNode.baseOf, []);
    assert.strictEqual(sharedNode.importedBy.length, 1);
    assert.strictEqual(sharedNode.importedBy[0]?.name, "app");
    assertSamePath(sharedNode.importedBy[0]?.file ?? undefined, app);

    assert.deepStrictEqual(coreNode.imports, []);
    assert.deepStrictEqual(coreNode.base, []);
    assert.deepStrictEqual(coreNode.importedBy, []);
    assert.strictEqual(coreNode.baseOf.length, 1);
    assert.strictEqual(coreNode.baseOf[0]?.name, "app");
    assertSamePath(coreNode.baseOf[0]?.file ?? undefined, app);
  });
});

// acceptance scenario unavailable-import of project:graph-module-links
void test("unavailable-import: retains error-free core, app error, null import path and recovered app:open body", async () => {
  const { plainGraph } = await loadProject();
  await withTempDir("project-graph-missing-import-", (dir) => {
    writeFixture(dir, "core.plain", "***implementation reqs***\n- Node.\n\n***functional specs***\n# start\nStart.\n");
    writeFixture(dir, "app.plain", "---\nimports: [missing]\n---\n***implementation reqs***\n- Node.\n\n***functional specs***\n# open\nOpen.\n");

    const graph = plainGraph(dir);
    const appNode = requireDefined(
      graph.modules.find((m) => m.module === "app"),
      "Expected app node",
    );
    const coreNode = requireDefined(
      graph.modules.find((m) => m.module === "core"),
      "Expected core node",
    );

    assert.strictEqual(coreNode.error, undefined);
    assert.ok(appNode.error?.includes("missing"), `Expected missing in app error: ${String(appNode.error)}`);
    assert.deepStrictEqual(appNode.imports, [{ name: "missing", file: null }]);

    const openItem = requireDefined(
      Object.values(graph.items).find((item) => item.module === "app" && item.funcId === "open"),
      "Expected recovered app:open item",
    );
    assert.strictEqual(openItem.text, "Open.");
  });
});

// acceptance scenario unavailable-base of project:graph-module-links
void test("unavailable-base: retains error-free core, app missing-module error, null base path and recovered app:open body", async () => {
  const { plainGraph } = await loadProject();
  await withTempDir("project-graph-missing-base-", (dir) => {
    writeFixture(dir, "core.plain", "***implementation reqs***\n- Node.\n\n***functional specs***\n# start\nStart.\n");
    writeFixture(dir, "app.plain", "---\nbase: missing\n---\n***implementation reqs***\n- Node.\n\n***functional specs***\n# open\nOpen.\n");

    const graph = plainGraph(dir);
    const appNode = requireDefined(
      graph.modules.find((m) => m.module === "app"),
      "Expected app node",
    );
    const coreNode = requireDefined(
      graph.modules.find((m) => m.module === "core"),
      "Expected core node",
    );

    assert.strictEqual(coreNode.error, undefined);
    assert.ok(appNode.error?.includes("Module does not exist (missing)."), `Expected missing-module error, got: ${String(appNode.error)}`);
    assert.deepStrictEqual(appNode.base, [{ name: "missing", file: null }]);

    const openItem = requireDefined(
      Object.values(graph.items).find((item) => item.module === "app" && item.funcId === "open"),
      "Expected recovered app:open item",
    );
    assert.strictEqual(openItem.text, "Open.");
  });
});

// acceptance scenario broken-section of project:graph-module-links
void test("broken-section: keeps base links during invalid func-id error and clears error on repair", async () => {
  const { plainGraph } = await loadProject();
  await withTempDir("project-graph-broken-section-", (dir) => {
    const core = writeFixture(dir, "core.plain", "***implementation reqs***\n- Node.\n\n***functional specs***\n# start\nStart.\n");
    const app = writeFixture(dir, "app.plain", "---\nbase: core\n---\n***implementation reqs***\n- Node.\n\n***functional specs***\n# Bad_ID\nOpen.\n");

    const broken = plainGraph(dir);
    const coreBroken = requireDefined(
      broken.modules.find((m) => m.module === "core"),
      "Expected core node",
    );
    const appBroken = requireDefined(
      broken.modules.find((m) => m.module === "app"),
      "Expected app node",
    );

    assert.strictEqual(coreBroken.error, undefined);
    assert.ok(appBroken.error?.includes("Bad_ID"), `Expected invalid id error, got: ${String(appBroken.error)}`);
    assert.strictEqual(appBroken.base.length, 1);
    assertSamePath(appBroken.base[0]?.file ?? undefined, core);
    assert.strictEqual(coreBroken.baseOf.length, 1);
    assertSamePath(coreBroken.baseOf[0]?.file ?? undefined, app);

    writeFixture(dir, "app.plain", "---\nbase: core\n---\n***implementation reqs***\n- Node.\n\n***functional specs***\n# open\nOpen.\n");

    const repaired = plainGraph(dir);
    const appRepaired = requireDefined(
      repaired.modules.find((m) => m.module === "app"),
      "Expected repaired app node",
    );
    assert.strictEqual(appRepaired.error, undefined);
    assert.strictEqual(
      repaired.modules.every((m) => m.error === undefined),
      true,
    );
    const openItem = requireDefined(
      Object.values(repaired.items).find((item) => item.module === "app" && item.funcId === "open"),
      "Expected repaired app:open item",
    );
    assert.strictEqual(openItem.text, "Open.");
    assert.strictEqual(path.basename(openItem.file), "app.plain");
  });
});
