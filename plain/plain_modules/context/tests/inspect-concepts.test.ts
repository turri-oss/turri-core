// conformance tests of plain:inspect-concepts
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import test from "node:test";
import { expectNamedError, loadPlain, requireDefined, withTempDir, writeFixture } from "./support/plain.ts";

// conformance scenario base-origins of plain:inspect-concepts
await test("base-origins: orders base export before its imported dependency and omits Hidden", async () => {
  const { DEFAULT_CONCEPTS, conceptsOf } = await loadPlain();

  await withTempDir("plain-inspect-base-origins-", (dir) => {
    writeFixture(dir, "common.plain", "***definitions***\n\n- :Seed: is origin.\n");
    writeFixture(
      dir,
      "b.plain",
      [
        "---",
        "imports: [common]",
        'exported_concepts: [":Fruit:"]',
        "---",
        "",
        "***definitions***",
        "",
        "- :Fruit: is from :Seed:.",
        "- :Hidden: is secret.",
        "",
        "***implementation reqs***",
        "",
        "- Use Node.",
        "",
        "***functional specs***",
        "",
        "# grow",
        "",
        "Grow :Fruit: and :Hidden:.",
      ].join("\n"),
    );
    const child = writeFixture(
      dir,
      "child.plain",
      ["---", "base: b", "---", "", "***implementation reqs***", "", "- Use Node.", "", "***functional specs***", "", "# eat", "", "Eat :Fruit:."].join("\n"),
    );

    const list = conceptsOf(child, [dir]);
    const userConcepts = list.filter((c) => c.module !== null);
    assert.deepStrictEqual(
      userConcepts.map((c) => [c.concept, c.module, c.definition]),
      [
        [":Fruit:", "b", "is from :Seed:."],
        [":Seed:", "common", "is origin."],
      ],
    );
    const builtins = list.filter((c) => c.module === null);
    assert.strictEqual(builtins.length, DEFAULT_CONCEPTS.size);
    assert.strictEqual(
      list.some((c) => c.concept === ":Hidden:"),
      false,
    );
  });
});

// conformance scenario visible-bodies of plain:inspect-concepts
await test("visible-bodies: lists import, local and base exports before dependencies while full parse orders dependencies first", async () => {
  const { DEFINITIONS, conceptsOf, plainFileParser, sectionMarkdown } = await loadPlain();

  await withTempDir("plain-inspect-visible-", (dir) => {
    writeFixture(dir, "shared.plain", "***definitions***\n\n- :Money: is an amount in euros.\n");
    writeFixture(
      dir,
      "base.plain",
      [
        "---",
        'exported_concepts: [":Order:"]',
        "---",
        "",
        "***definitions***",
        "",
        "- :User: is a person who signs up.",
        "- :Order: is what a :User: pays for.",
        "",
        "***implementation reqs***",
        "",
        "- Base req.",
        "",
        "***functional specs***",
        "",
        "# buy",
        "",
        "Buy :Order:.",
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
        "- :Cart: is the :Order: a :User: is making, priced in :Money:.",
        "",
        "***implementation reqs***",
        "",
        "- App req.",
        "",
        "***functional specs***",
        "",
        "# checkout",
        "",
        "Check out :Cart:.",
      ].join("\n"),
    );

    const userConcepts = conceptsOf(app, [dir]).filter((c) => c.module !== null);
    assert.deepStrictEqual(
      userConcepts.map((c) => [c.concept, c.module, c.definition]),
      [
        [":Money:", "shared", "is an amount in euros."],
        [":Cart:", "app", "is the :Order: a :User: is making, priced in :Money:."],
        [":Order:", "base", "is what a :User: pays for."],
        [":User:", "base", "is a person who signs up."],
      ],
    );

    const [, tree] = plainFileParser(app, [dir]);
    const defs = sectionMarkdown(tree, DEFINITIONS);
    assert.strictEqual(defs.length, 4);
    assert.ok(defs.includes("- :Money: is an amount in euros."));
    assert.ok(defs.includes("- :User: is a person who signs up."));
    assert.ok(defs.includes("- :Order: is what a :User: pays for."));
    assert.ok(defs.includes("- :Cart: is the :Order: a :User: is making, priced in :Money:."));
    assert.ok(
      defs.indexOf("- :User: is a person who signs up.") < defs.indexOf("- :Order: is what a :User: pays for."),
      "Expected User before Order in full parse",
    );
  });
});

// conformance scenario shared-body of plain:inspect-concepts
await test("shared-body: gives every comma-separated concept the same trimmed body", async () => {
  const { conceptsOf } = await loadPlain();

  await withTempDir("plain-inspect-shared-body-", (dir) => {
    const view = writeFixture(
      dir,
      "view.plain",
      [
        "***definitions***",
        "",
        "- :User: is a member.",
        "- :Person:, :Buyer: **pays** a :User:.",
        "",
        "***implementation reqs***",
        "",
        "- Use Node.",
        "",
        "***functional specs***",
        "",
        "# show",
        "",
        "Show :Person: and :Buyer:.",
      ].join("\n"),
    );

    const list = conceptsOf(view, [dir]).filter((c) => c.module !== null);
    assert.deepStrictEqual(
      list.map((c) => [c.concept, c.module, c.definition]),
      [
        [":User:", "view", "is a member."],
        [":Person:", "view", "**pays** a :User:."],
        [":Buyer:", "view", "**pays** a :User:."],
      ],
    );
  });
});

// conformance scenario origins of plain:inspect-concepts
await test("origins: attributes imported concepts to template, local to module and built-ins to null", async () => {
  const { DEFAULT_CONCEPTS, conceptsOf } = await loadPlain();

  await withTempDir("plain-inspect-origins-", (dir) => {
    writeFixture(dir, "shared.plain", "***definitions***\n\n- :Shared: is shared.\n");
    const view = writeFixture(
      dir,
      "view.plain",
      [
        "---",
        "imports: [shared]",
        "---",
        "",
        "***definitions***",
        "",
        "- :Local: is local.",
        "",
        "***implementation reqs***",
        "",
        "- Use Node.",
        "",
        "***functional specs***",
        "",
        "# show",
        "",
        "Show :Shared: and :Local:.",
      ].join("\n"),
    );

    const list = conceptsOf(view, [dir]);
    const userConcepts = list.filter((c) => c.module !== null);
    assert.deepStrictEqual(
      userConcepts.map((c) => [c.concept, c.module]),
      [
        [":Shared:", "shared"],
        [":Local:", "view"],
      ],
    );
    const builtins = list.filter((c) => c.module === null);
    assert.strictEqual(builtins.length, DEFAULT_CONCEPTS.size);
  });
});

// acceptance scenario malformed-header-recovery of plain:inspect-concepts
await test("malformed-header-recovery: recovers without throwing on broken YAML frontmatter and reflects repair", async () => {
  const { DEFAULT_CONCEPTS, conceptsOf, functionalitiesOf, plainFileParser, readModule, renderTokens } = await loadPlain();

  await withTempDir("plain-inspect-malformed-yaml-", (dir) => {
    writeFixture(dir, "shared.plain", "***definitions***\n\n- :Token: is a key.\n");
    const makeApp = (header: string, greetBody: string): string =>
      [
        "---",
        header,
        "---",
        "",
        "***definitions***",
        "",
        "- :Local: is local.",
        "",
        "***implementation reqs***",
        "",
        "- Use Node.",
        "",
        "***functional specs***",
        "",
        "# greet",
        "",
        greetBody,
      ].join("\n");

    const app = writeFixture(dir, "app.plain", makeApp("imports: [shared]", "Hello."));

    const initialConcepts = conceptsOf(app, [dir]);
    assert.deepStrictEqual(
      initialConcepts.filter((c) => c.module !== null).map((c) => [c.concept, c.module]),
      [
        [":Token:", "shared"],
        [":Local:", "app"],
      ],
    );
    assert.strictEqual(initialConcepts.filter((c) => c.module === null).length, DEFAULT_CONCEPTS.size);
    const initialMod = readModule("app", app, [dir]);
    const initialParsed = requireDefined(initialMod.parsed, "Expected initial parsed");
    assert.strictEqual(renderTokens(requireDefined(functionalitiesOf(initialParsed.plainSource)[0], "Expected greet").body), "Hello.");

    // Break YAML header
    writeFixture(dir, "app.plain", makeApp("imports: [shared", "Hello."));
    const yamlErr = expectNamedError(() => plainFileParser(app, [dir]), "PlainSyntaxError");
    assert.ok(yamlErr.message.includes("Invalid frontmatter"), yamlErr.message);

    const brokenMod = readModule("app", app, [dir]);
    assert.strictEqual(brokenMod.parsed, undefined);
    const brokenConcepts = conceptsOf(app, [dir]);
    assert.strictEqual(brokenConcepts.filter((c) => c.module === null).length, DEFAULT_CONCEPTS.size);
    assert.strictEqual(
      brokenConcepts.some((c) => c.module === "shared"),
      false,
    );

    // Repair YAML header and edit greet
    writeFixture(dir, "app.plain", makeApp("imports: [shared]", "Welcome."));
    const repairedConcepts = conceptsOf(app, [dir]);
    assert.deepStrictEqual(
      repairedConcepts.filter((c) => c.module !== null).map((c) => [c.concept, c.module]),
      [
        [":Token:", "shared"],
        [":Local:", "app"],
      ],
    );
    const repairedMod = readModule("app", app, [dir]);
    const repairedParsed = requireDefined(repairedMod.parsed, "Expected repaired parsed");
    assert.strictEqual(renderTokens(requireDefined(functionalitiesOf(repairedParsed.plainSource)[0], "Expected greet").body), "Welcome.");
  });
});

// acceptance scenario unreadable-local-section of plain:inspect-concepts
await test("unreadable-local-section: keeps imported concepts when local section fails and recovers on fix", async () => {
  const { DEFAULT_CONCEPTS, conceptsOf, functionalitiesOf, plainFileParser, readModule, renderTokens } = await loadPlain();

  await withTempDir("plain-inspect-bad-section-", (dir) => {
    writeFixture(dir, "shared.plain", "***definitions***\n\n- :Token: is a key.\n");
    const makeApp = (heading: string): string =>
      [
        "---",
        "imports: [shared]",
        "---",
        "",
        "***implementation reqs***",
        "",
        "- Use Node.",
        "",
        "***functional specs***",
        "",
        `# ${heading}`,
        "",
        "Hello.",
      ].join("\n");

    const app = writeFixture(dir, "app.plain", makeApp("Bad_ID"));
    const err = expectNamedError(() => plainFileParser(app, [dir]), "PlainSyntaxError");
    assert.ok(err.message.includes("Invalid func-id"), err.message);

    const brokenMod = readModule("app", app, [dir]);
    assert.strictEqual(brokenMod.parsed, undefined);
    const brokenConcepts = conceptsOf(app, [dir]);
    assert.deepStrictEqual(
      brokenConcepts.filter((c) => c.module !== null).map((c) => [c.concept, c.module]),
      [[":Token:", "shared"]],
    );
    assert.strictEqual(brokenConcepts.filter((c) => c.module === null).length, DEFAULT_CONCEPTS.size);

    writeFixture(dir, "app.plain", makeApp("greet"));
    const fixedMod = readModule("app", app, [dir]);
    const fixedParsed = requireDefined(fixedMod.parsed, "Expected fixed parsed");
    const greet = requireDefined(functionalitiesOf(fixedParsed.plainSource)[0], "Expected greet");
    assert.strictEqual(greet.id, "greet");
    assert.strictEqual(renderTokens(greet.body), "Hello.");
  });
});

// acceptance scenario absent-base-only of plain:inspect-concepts
await test("absent-base-only: retains local concepts and functional spec when sole base is missing", async () => {
  const { conceptsOf, functionalitiesOf, plainFileParser, readModule, renderTokens } = await loadPlain();

  await withTempDir("plain-inspect-absent-base-", (dir) => {
    const app = writeFixture(
      dir,
      "app.plain",
      [
        "---",
        "base: missing",
        "---",
        "",
        "***definitions***",
        "",
        "- :Local: is local.",
        "",
        "***implementation reqs***",
        "",
        "- Use Node.",
        "",
        "***functional specs***",
        "",
        "# greet",
        "",
        "Hello.",
      ].join("\n"),
    );

    const err = expectNamedError(() => plainFileParser(app, [dir]), "ModuleDoesNotExistError");
    assert.strictEqual(err.message, "Module does not exist (missing).");

    const concepts = conceptsOf(app, [dir]).filter((c) => c.module !== null);
    assert.deepStrictEqual(
      concepts.map((c) => [c.concept, c.module]),
      [[":Local:", "app"]],
    );

    const mod = readModule("app", app, [dir]);
    const parsed = requireDefined(mod.parsed, "Expected parsed local module");
    const greet = requireDefined(functionalitiesOf(parsed.plainSource)[0], "Expected greet");
    assert.strictEqual(greet.id, "greet");
    assert.strictEqual(renderTokens(greet.body), "Hello.");
  });
});

// acceptance scenario recover-export-order of plain:inspect-concepts
await test("recover-export-order: recovers readable imports, local definitions and base exports in order", async () => {
  const { conceptsOf } = await loadPlain();

  await withTempDir("plain-inspect-recover-order-", (dir) => {
    writeFixture(dir, "shared.plain", "***definitions***\n\n- :Money: is euros.\n");
    writeFixture(
      dir,
      "base.plain",
      [
        "---",
        'exported_concepts: [":Order:"]',
        "---",
        "",
        "***definitions***",
        "",
        "- :User: is a person who signs up.",
        "- :Order: is what a :User: pays for.",
        "- :Secret: is kept to itself.",
        "",
        "***implementation reqs***",
        "",
        "- Base req.",
        "",
        "***functional specs***",
        "",
        "# buy",
        "",
        "Buy :Order: with :Secret:.",
      ].join("\n"),
    );
    const broken = writeFixture(
      dir,
      "broken.plain",
      [
        "---",
        "imports: [missing, shared]",
        "base: [base, nowhere]",
        "---",
        "",
        "***definitions***",
        "",
        "- :Thing: is local.",
        "",
        "***implementation reqs***",
        "",
        "- Broken req.",
        "",
        "***functional specs***",
        "",
        "# go",
        "",
        "Use :Thing:.",
      ].join("\n"),
    );

    const list = conceptsOf(broken, [dir]);
    const userConcepts = list.filter((c) => c.module !== null);
    assert.deepStrictEqual(
      userConcepts.map((c) => [c.concept, c.module]),
      [
        [":Money:", "shared"],
        [":Thing:", "broken"],
        [":Order:", "base"],
        [":User:", "base"],
      ],
    );
    assert.strictEqual(
      list.some((c) => c.concept === ":Secret:"),
      false,
    );
  });
});

// acceptance scenario unresolved-guide of plain:inspect-concepts
await test("unresolved-guide: returns parsed local sections with link and positions when target is absent", async () => {
  const { functionalitiesOf, lineNumber, linksIn, plainFileParser, readModule, resourceFile } = await loadPlain();

  await withTempDir("plain-inspect-unresolved-guide-", (dir) => {
    const view = writeFixture(
      dir,
      "view.plain",
      ["***implementation reqs***", "", "- Use Node.", "", "***functional specs***", "", "# show", "See [Guide](guide.md)."].join("\n"),
    );

    const err = expectNamedError(() => plainFileParser(view, [dir]), "PlainSyntaxError");
    assert.ok(err.message.includes("guide.md"), err.message);
    assert.strictEqual(resourceFile("guide.md", [dir]), null);

    const mod = readModule("view", view, [dir]);
    const parsed = requireDefined(mod.parsed, "Expected parsed local module");
    const show = requireDefined(functionalitiesOf(parsed.plainSource)[0], "Expected show");
    assert.strictEqual(show.id, "show");
    assert.strictEqual(show.lineNumber, 7);

    const paragraph = requireDefined(show.body[0], "Expected paragraph node");
    assert.strictEqual(lineNumber(paragraph), 8);
    const children = requireDefined(paragraph.children, "Expected paragraph children");
    assert.strictEqual(requireDefined(children[0], "Expected leading text").value, "See ");
    assert.strictEqual(requireDefined(children[2], "Expected trailing text").value, ".");

    const foundLinks = linksIn(paragraph);
    assert.strictEqual(foundLinks.length, 1);
    const guideLink = requireDefined(foundLinks[0], "Expected guide link");
    assert.strictEqual(guideLink.text, "Guide");
    assert.strictEqual(guideLink.target, "guide.md");
    assert.strictEqual(lineNumber(guideLink.node), 8);
  });
});

// acceptance scenario guide-lifecycle of plain:inspect-concepts
await test("guide-lifecycle: full parse tracks missing, created and deleted guide while inspection retains parsed body", async () => {
  const { functionalitiesOf, lineNumber, linksIn, plainFileParser, readModule } = await loadPlain();

  await withTempDir("plain-inspect-guide-life-", (dir) => {
    const view = writeFixture(
      dir,
      "view.plain",
      ["***implementation reqs***", "", "- Use Node.", "", "***functional specs***", "", "# show", "See [Guide](guide.md)."].join("\n"),
    );

    const assertInspection = (): void => {
      const mod = readModule("view", view, [dir]);
      const parsed = requireDefined(mod.parsed, "Expected parsed module");
      const show = requireDefined(functionalitiesOf(parsed.plainSource)[0], "Expected show");
      assert.strictEqual(show.id, "show");
      const paragraph = requireDefined(show.body[0], "Expected paragraph");
      const foundLinks = linksIn(paragraph);
      assert.strictEqual(foundLinks.length, 1);
      const guideLink = requireDefined(foundLinks[0], "Expected guide link");
      assert.strictEqual(guideLink.text, "Guide");
      assert.strictEqual(guideLink.target, "guide.md");
      assert.strictEqual(lineNumber(guideLink.node), 8);
    };

    expectNamedError(() => plainFileParser(view, [dir]), "PlainSyntaxError");
    assertInspection();

    const guidePath = writeFixture(dir, "guide.md", "Help");
    const [name] = plainFileParser(view, [dir]);
    assert.strictEqual(name, "view");
    assertInspection();

    rmSync(guidePath);
    expectNamedError(() => plainFileParser(view, [dir]), "PlainSyntaxError");
    assertInspection();
  });
});

// acceptance scenario unresolved-import of plain:inspect-concepts
await test("unresolved-import: retains local sections and definition attribution when import is absent", async () => {
  const { DEFINITIONS, functionalitiesOf, plainFileParser, readModule, renderTokens, sectionOf } = await loadPlain();

  await withTempDir("plain-inspect-unresolved-import-", (dir) => {
    const view = writeFixture(
      dir,
      "view.plain",
      [
        "---",
        "imports: [absent]",
        "---",
        "",
        "***definitions***",
        "",
        "- :Local: is local.",
        "",
        "***implementation reqs***",
        "",
        "- Use Node.",
        "",
        "***functional specs***",
        "",
        "# show",
        "",
        "Display local.",
      ].join("\n"),
    );

    const err = expectNamedError(() => plainFileParser(view, [dir]), "ModuleDoesNotExistError");
    assert.ok(err.message.includes("absent"), err.message);

    const mod = readModule("view", view, [dir]);
    const parsed = requireDefined(mod.parsed, "Expected parsed local module");
    const defsSection = requireDefined(sectionOf(parsed.plainSource, DEFINITIONS), "Expected local definitions");
    assert.strictEqual(defsSection.children.length, 1);

    const show = requireDefined(functionalitiesOf(parsed.plainSource)[0], "Expected show");
    assert.strictEqual(show.id, "show");
    assert.strictEqual(renderTokens(show.body), "Display local.");

    assert.strictEqual(mod.definitions.length, 1);
    assert.strictEqual(requireDefined(mod.definitions[0], "Expected Local def").module, "view");
  });
});
