// conformance tests of project:graph-source-items
import assert from "node:assert/strict";
import test from "node:test";
import { requireDefined, withTempDir, writeFixture } from "./support/plain.ts";
import { assertSamePath, loadProject } from "./support/project.ts";

// conformance scenario imported-definition of project:graph-source-items
void test("imported-definition: links app spec use at line 12 to Ticket definition at template/shared.plain:3", async () => {
  const { plainGraph } = await loadProject();
  await withTempDir("project-graph-imported-def-", (dir) => {
    const shared = writeFixture(dir, "template/shared.plain", ["***definitions***", "", "- :Ticket: an entry pass.", ""].join("\n"));
    const app = writeFixture(
      dir,
      "app.plain",
      [
        "---",
        "imports: [shared]",
        "---",
        "",
        "***implementation reqs***",
        "",
        "- Node.",
        "",
        "***functional specs***",
        "",
        "",
        "# open",
        "Open :Ticket:.",
        "",
      ].join("\n"),
    );

    const graph = plainGraph(dir);
    const sharedDefId = `${shared}:3`;
    const appSpecId = `${app}:12`;

    const specItem = requireDefined(
      graph.items.find((item) => item.id === appSpecId),
      `Expected app spec item at ${appSpecId}`,
    );
    assert.deepStrictEqual(specItem.uses, [{ concept: ":Ticket:", definition: sharedDefId }]);

    const ticketConcept = requireDefined(
      graph.concepts.find((c) => c.concept === ":Ticket:" && c.definition === sharedDefId),
      "Expected :Ticket: concept node",
    );
    assert.deepStrictEqual(ticketConcept.usedBy, [appSpecId]);
  });
});

// conformance scenario definition-and-spec-uses of project:graph-source-items
void test("definition-and-spec-uses: links definitions and specs to visible concepts in exact order without self-references", async () => {
  const { plainGraph } = await loadProject();
  await withTempDir("project-graph-def-spec-uses-", (dir) => {
    const shared = writeFixture(
      dir,
      "template/shared.plain",
      ["***definitions***", "", "- :Money: an amount in euros.", "", "***implementation reqs***", "- Python.", ""].join("\n"),
    );
    const base = writeFixture(
      dir,
      "base.plain",
      [
        "---",
        "exported_concepts: [':User:', ':Order:']",
        "---",
        "",
        "***definitions***",
        "",
        "",
        "- :User: a person.",
        "",
        "- :Order: what a :User: pays for.",
        "",
        "***implementation reqs***",
        "",
        "- Python.",
        "",
        "***functional specs***",
        "",
        "# sign-up",
        ":User: can sign up.",
        "",
      ].join("\n"),
    );
    const app = writeFixture(
      dir,
      "app.plain",
      [
        "---",
        "imports: [shared]",
        "base: base",
        "---",
        "",
        "***definitions***",
        "",
        "- :Cart: is the :Order: a :User: prices in :Money: for that :User:.",
        "",
        "***functional specs***",
        "",
        "# fill-cart",
        ":User: fills :Cart: and checks :Cart:.",
        "",
      ].join("\n"),
    );

    const graph = plainGraph(dir);
    assert.strictEqual(
      graph.modules.every((m) => m.error === undefined),
      true,
    );

    const moneyId = `${shared}:3`;
    const userId = `${base}:8`;
    const orderId = `${base}:10`;
    const signUpId = `${base}:18`;
    const cartId = `${app}:8`;
    const fillCartId = `${app}:12`;

    const appNode = requireDefined(
      graph.modules.find((m) => m.module === "app"),
      "Expected app node",
    );
    assert.deepStrictEqual(appNode.items, [cartId, fillCartId]);

    const cartItem = requireDefined(
      graph.items.find((item) => item.id === cartId),
      `Expected Cart item at ${cartId}`,
    );
    assert.deepStrictEqual(cartItem.defines, [":Cart:"]);
    assert.deepStrictEqual(cartItem.uses, [
      { concept: ":Order:", definition: orderId },
      { concept: ":User:", definition: userId },
      { concept: ":Money:", definition: moneyId },
    ]);

    const fillCartItem = requireDefined(
      graph.items.find((item) => item.id === fillCartId),
      `Expected fill-cart item at ${fillCartId}`,
    );
    assert.deepStrictEqual(fillCartItem.defines, []);
    assert.deepStrictEqual(fillCartItem.uses, [
      { concept: ":User:", definition: userId },
      { concept: ":Cart:", definition: cartId },
    ]);

    const orderItem = requireDefined(
      graph.items.find((item) => item.id === orderId),
      `Expected Order item at ${orderId}`,
    );
    assert.deepStrictEqual(orderItem.uses, [{ concept: ":User:", definition: userId }]);

    const signUpItem = requireDefined(
      graph.items.find((item) => item.id === signUpId),
      `Expected sign-up item at ${signUpId}`,
    );
    assert.deepStrictEqual(signUpItem.uses, [{ concept: ":User:", definition: userId }]);

    const findConcept = (name: string, defId: string) =>
      requireDefined(
        graph.concepts.find((c) => c.concept === name && c.definition === defId),
        `Expected concept ${name} at ${defId}`,
      );

    assert.deepStrictEqual(findConcept(":User:", userId).usedBy, [cartId, fillCartId, orderId, signUpId]);
    assert.deepStrictEqual(findConcept(":Order:", orderId).usedBy, [cartId]);
    assert.deepStrictEqual(findConcept(":Money:", moneyId).usedBy, [cartId]);
    assert.deepStrictEqual(findConcept(":Cart:", cartId).usedBy, [fillCartId]);

    for (const c of graph.concepts) {
      if (c.definition) {
        assert.strictEqual(c.usedBy.includes(c.definition), false, `Self-reference in ${c.concept}`);
      }
    }
  });
});

// acceptance scenario graph-survives-broken-header of project:graph-source-items
void test("graph-survives-broken-header: preserves healthy modules, links, resources and scenarios while extra has broken YAML and recovers on repair", async () => {
  const { plainGraph } = await loadProject();
  await withTempDir("project-graph-broken-header-", (dir) => {
    const guide = writeFixture(dir, "guide.md", "# Guide\n");
    const shared = writeFixture(dir, "template/shared.plain", "***definitions***\n- :Ticket: a pass.\n");
    const base = writeFixture(dir, "base.plain", "***implementation reqs***\n- Node.\n\n***functional specs***\n# start\nBegin.\n");
    const app = writeFixture(
      dir,
      "app.plain",
      [
        "---",
        "imports: [shared]",
        "base: base",
        "---",
        "***implementation reqs***",
        "- Node.",
        "",
        "***functional specs***",
        "# open",
        "Open :Ticket: using [Guide](guide.md).",
        "",
      ].join("\n"),
    );
    const openTest = writeFixture(
      dir,
      "tests/app/open.plain",
      ["---", "module: app", "func_id: open", "---", "***conformance tests***", "# works", "It works.", ""].join("\n"),
    );
    const extraInitial = [
      "---",
      "imports: [shared]",
      "---",
      "***definitions***",
      "- :Local: local concept.",
      "",
      "***implementation reqs***",
      "- Node.",
      "",
      "***functional specs***",
      "# wave",
      "Wave.",
      "",
    ].join("\n");
    writeFixture(dir, "extra.plain", extraInitial);

    const assertHealthyCore = (graph: ReturnType<typeof plainGraph>) => {
      assert.strictEqual(graph.modules.length, 4);
      const appNode = requireDefined(
        graph.modules.find((m) => m.module === "app"),
        "Expected app node",
      );
      const baseNode = requireDefined(
        graph.modules.find((m) => m.module === "base"),
        "Expected base node",
      );
      const sharedNode = requireDefined(
        graph.modules.find((m) => m.module === "shared"),
        "Expected shared node",
      );
      assert.strictEqual(appNode.error, undefined);
      assert.strictEqual(baseNode.error, undefined);
      assert.strictEqual(sharedNode.error, undefined);

      assert.strictEqual(appNode.imports.length, 1);
      assertSamePath(appNode.imports[0]?.file ?? undefined, shared);
      assert.strictEqual(appNode.base.length, 1);
      assertSamePath(appNode.base[0]?.file ?? undefined, base);
      assert.ok(sharedNode.importedBy.some((l) => l.name === "app"));
      assert.ok(baseNode.baseOf.some((l) => l.name === "app"));

      const startItem = requireDefined(
        Object.values(graph.items).find((i) => i.module === "base" && i.funcId === "start"),
        "Expected base:start",
      );
      assert.strictEqual(startItem.text, "Begin.");

      const openItem = requireDefined(
        Object.values(graph.items).find((i) => i.module === "app" && i.funcId === "open"),
        "Expected app:open",
      );
      assert.ok(openItem.text.includes("Open :Ticket:"));
      assert.strictEqual(openItem.resources.length, 1);
      assert.strictEqual(openItem.resources[0]?.text, "Guide");
      assert.strictEqual(openItem.resources[0]?.target, "guide.md");
      assertSamePath(openItem.resources[0]?.file ?? undefined, guide);

      const ticketDef = requireDefined(
        graph.concepts.find((c) => c.concept === ":Ticket:"),
        "Expected :Ticket: concept",
      );
      assert.ok(ticketDef.definition !== null);
      assert.ok(openItem.uses.some((u) => u.concept === ":Ticket:" && u.definition === ticketDef.definition));
      assert.ok(ticketDef.usedBy.includes(openItem.id));

      assertSamePath(openItem.testPlainFile ?? undefined, openTest);
      assert.strictEqual(openItem.scenarios?.conformance.length, 1);
      assert.strictEqual(openItem.scenarios?.conformance[0]?.id, "works");
      assert.strictEqual(openItem.scenarios?.conformance[0]?.text, "It works.");
      assert.strictEqual(openItem.file, app);
    };

    const g1 = plainGraph(dir);
    assertHealthyCore(g1);
    const extra1 = requireDefined(
      g1.modules.find((m) => m.module === "extra"),
      "Expected extra node initially",
    );
    assert.strictEqual(extra1.error, undefined);
    assert.strictEqual(extra1.imports.length, 1);
    assert.ok(
      requireDefined(
        g1.modules.find((m) => m.module === "shared"),
        "Expected shared",
      ).importedBy.some((l) => l.name === "extra"),
    );
    assert.ok(Object.values(g1.items).some((i) => i.module === "extra" && i.defines.includes(":Local:")));
    assert.strictEqual(Object.values(g1.items).find((i) => i.module === "extra" && i.funcId === "wave")?.text, "Wave.");

    writeFixture(dir, "extra.plain", extraInitial.replace("imports: [shared]", "imports: [shared"));
    const g2 = plainGraph(dir);
    assertHealthyCore(g2);
    const extra2 = requireDefined(
      g2.modules.find((m) => m.module === "extra"),
      "Expected extra node while broken",
    );
    assert.ok(typeof extra2.error === "string" && extra2.error.length > 0);
    assert.deepStrictEqual(extra2.imports, []);
    assert.strictEqual(
      requireDefined(
        g2.modules.find((m) => m.module === "shared"),
        "Expected shared while broken",
      ).importedBy.some((l) => l.name === "extra"),
      false,
    );

    writeFixture(dir, "extra.plain", extraInitial.replace("Wave.", "Wave twice."));
    const g3 = plainGraph(dir);
    assertHealthyCore(g3);
    const extra3 = requireDefined(
      g3.modules.find((m) => m.module === "extra"),
      "Expected extra node after repair",
    );
    assert.strictEqual(extra3.error, undefined);
    assert.strictEqual(extra3.imports.length, 1);
    assert.ok(
      requireDefined(
        g3.modules.find((m) => m.module === "shared"),
        "Expected shared after repair",
      ).importedBy.some((l) => l.name === "extra"),
    );
    assert.ok(Object.values(g3.items).some((i) => i.module === "extra" && i.defines.includes(":Local:")));
    assert.strictEqual(Object.values(g3.items).find((i) => i.module === "extra" && i.funcId === "wave")?.text, "Wave twice.");
  });
});
