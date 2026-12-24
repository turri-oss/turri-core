// conformance tests of plain:inspect-concepts

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";

const plainEntryUrl = pathToFileURL(
  path.resolve(process.cwd(), "src/plain/index.ts"),
).href;

const {
  conceptsOf,
  readModule,
  plainFileParser,
  resourceFile,
  functionalitiesOf,
  sectionOf,
  linksIn,
  lineNumber,
  renderTokens,
  DEFAULT_CONCEPTS,
  DEFINITIONS,
} = await import(plainEntryUrl);

interface ModuleConcept {
  concept: string;
  definition: string;
  module: string | null;
}

function makeTempDir(prefix: string): string {
  return fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
}

function writeFile(filePath: string, content: string): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content, "utf8");
}

function nonBuiltins(concepts: ModuleConcept[]): ModuleConcept[] {
  return concepts.filter((c) => c.module !== null);
}

function builtins(concepts: ModuleConcept[]): ModuleConcept[] {
  return concepts.filter((c) => c.module === null);
}

// conformance scenario base-origins of plain:inspect-concepts
test("conformance scenario base-origins of plain:inspect-concepts", () => {
  const tmpDir = makeTempDir("turri-inspect-base-origins-");
  try {
    writeFile(
      path.join(tmpDir, "common.plain"),
      "***definitions***\n\n- :Seed: is origin.\n",
    );
    writeFile(
      path.join(tmpDir, "b.plain"),
      [
        "---",
        "imports: [common]",
        "exported_concepts: [':Fruit:']",
        "---",
        "",
        "***definitions***",
        "",
        "- :Fruit: is from :Seed:.",
        "- :Hidden: is secret.",
        "",
        "***implementation reqs***",
        "",
        "- Base impl.",
        "",
        "***functional specs***",
        "",
        "# grow",
        "",
        "Grow :Fruit: and :Hidden:.",
        "",
      ].join("\n"),
    );
    const childFile = path.join(tmpDir, "child.plain");
    writeFile(
      childFile,
      [
        "---",
        "base: [b]",
        "---",
        "",
        "***implementation reqs***",
        "",
        "- Child impl.",
        "",
        "***functional specs***",
        "",
        "# eat",
        "",
        "Eat :Fruit:.",
        "",
      ].join("\n"),
    );

    const list = conceptsOf(childFile, [tmpDir]) as ModuleConcept[];
    assert.deepStrictEqual(
      nonBuiltins(list).map((c) => [c.concept, c.module, c.definition]),
      [
        [":Fruit:", "b", "is from :Seed:."],
        [":Seed:", "common", "is origin."],
      ],
    );
    assert.strictEqual(
      list.some((c) => c.concept === ":Hidden:"),
      false,
    );
    assert.strictEqual(builtins(list).length, DEFAULT_CONCEPTS.size);
    // Built-ins come after non-built-ins
    const firstBuiltinIdx = list.findIndex((c) => c.module === null);
    assert.strictEqual(firstBuiltinIdx, 2);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// conformance scenario visible-bodies of plain:inspect-concepts
test("conformance scenario visible-bodies of plain:inspect-concepts", () => {
  const tmpDir = makeTempDir("turri-inspect-visible-bodies-");
  try {
    writeFile(
      path.join(tmpDir, "shared.plain"),
      "***definitions***\n\n- :Money: is an amount in euros.\n",
    );
    writeFile(
      path.join(tmpDir, "base.plain"),
      [
        "---",
        "exported_concepts: [':Order:']",
        "---",
        "",
        "***definitions***",
        "",
        "- :User: is a person who signs up.",
        "- :Order: is what a :User: pays for.",
        "",
        "***implementation reqs***",
        "",
        "- Base impl.",
        "",
        "***functional specs***",
        "",
        "# pay",
        "",
        "Handle :Order:.",
        "",
      ].join("\n"),
    );
    const appFile = path.join(tmpDir, "app.plain");
    writeFile(
      appFile,
      [
        "---",
        "imports: [shared]",
        "base: [base]",
        "---",
        "",
        "***definitions***",
        "",
        "- :Cart: is the :Order: a :User: is making, priced in :Money:.",
        "",
        "***implementation reqs***",
        "",
        "- App impl.",
        "",
        "***functional specs***",
        "",
        "# checkout",
        "",
        "Checkout :Cart:.",
        "",
      ].join("\n"),
    );

    const list = conceptsOf(appFile, [tmpDir]) as ModuleConcept[];
    assert.deepStrictEqual(
      nonBuiltins(list).map((c) => [c.concept, c.module, c.definition]),
      [
        [":Money:", "shared", "is an amount in euros."],
        [
          ":Cart:",
          "app",
          "is the :Order: a :User: is making, priced in :Money:.",
        ],
        [":Order:", "base", "is what a :User: pays for."],
        [":User:", "base", "is a person who signs up."],
      ],
    );

    const [, tree] = plainFileParser(appFile, [tmpDir]);
    const defs = (tree[DEFINITIONS] as Array<{ markdown: string }>).map(
      (d) => d.markdown,
    );
    assert.strictEqual(defs.length, 4);
    assert.ok(defs.includes("- :Money: is an amount in euros."));
    assert.ok(
      defs.includes(
        "- :Cart: is the :Order: a :User: is making, priced in :Money:.",
      ),
    );
    assert.ok(defs.includes("- :Order: is what a :User: pays for."));
    assert.ok(defs.includes("- :User: is a person who signs up."));
    assert.ok(
      defs.indexOf("- :User: is a person who signs up.") <
        defs.indexOf("- :Order: is what a :User: pays for."),
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// conformance scenario shared-body of plain:inspect-concepts
test("conformance scenario shared-body of plain:inspect-concepts", () => {
  const tmpDir = makeTempDir("turri-inspect-shared-body-");
  try {
    const viewFile = path.join(tmpDir, "view.plain");
    writeFile(
      viewFile,
      [
        "***definitions***",
        "",
        "- :User: is a person.",
        "- :Person:, :Buyer: **pays** a :User:.",
        "",
        "***implementation reqs***",
        "",
        "- View impl.",
        "",
        "***functional specs***",
        "",
        "# show",
        "",
        "Show :Person: and :Buyer:.",
        "",
      ].join("\n"),
    );

    const list = conceptsOf(viewFile, [tmpDir]) as ModuleConcept[];
    assert.deepStrictEqual(
      nonBuiltins(list).map((c) => [c.concept, c.module, c.definition]),
      [
        [":User:", "view", "is a person."],
        [":Person:", "view", "**pays** a :User:."],
        [":Buyer:", "view", "**pays** a :User:."],
      ],
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// conformance scenario origins of plain:inspect-concepts
test("conformance scenario origins of plain:inspect-concepts", () => {
  const tmpDir = makeTempDir("turri-inspect-origins-");
  try {
    writeFile(
      path.join(tmpDir, "shared.plain"),
      "***definitions***\n\n- :Shared: is shared.\n",
    );
    const viewFile = path.join(tmpDir, "view.plain");
    writeFile(
      viewFile,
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
        "- View impl.",
        "",
        "***functional specs***",
        "",
        "# show",
        "",
        "Show :Shared: and :Local:.",
        "",
      ].join("\n"),
    );

    const list = conceptsOf(viewFile, [tmpDir]) as ModuleConcept[];
    assert.deepStrictEqual(
      nonBuiltins(list).map((c) => [c.concept, c.module]),
      [
        [":Shared:", "shared"],
        [":Local:", "view"],
      ],
    );
    assert.strictEqual(builtins(list).length, DEFAULT_CONCEPTS.size);
    assert.ok(builtins(list).every((c) => c.module === null));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// acceptance scenario malformed-header-recovery of plain:inspect-concepts
test("acceptance scenario malformed-header-recovery of plain:inspect-concepts", () => {
  const tmpDir = makeTempDir("turri-inspect-malformed-header-");
  try {
    writeFile(
      path.join(tmpDir, "shared.plain"),
      "***definitions***\n\n- :Token: is a token.\n",
    );
    const appFile = path.join(tmpDir, "app.plain");
    const makeApp = (headerLine: string, body: string) =>
      [
        "---",
        headerLine,
        "---",
        "",
        "***definitions***",
        "",
        "- :Local: is local.",
        "",
        "***implementation reqs***",
        "",
        "- App impl.",
        "",
        "***functional specs***",
        "",
        "# greet",
        "",
        body,
        "",
      ].join("\n");

    // 1. Valid initially
    writeFile(appFile, makeApp("imports: [shared]", "Hello."));
    const initialConcepts = conceptsOf(appFile, [tmpDir]) as ModuleConcept[];
    assert.deepStrictEqual(
      nonBuiltins(initialConcepts).map((c) => [c.concept, c.module]),
      [
        [":Token:", "shared"],
        [":Local:", "app"],
      ],
    );
    assert.strictEqual(builtins(initialConcepts).length, DEFAULT_CONCEPTS.size);
    const initialMod = readModule("app", appFile, [tmpDir]);
    assert.ok(initialMod.parsed);
    const initialFuncs = functionalitiesOf(initialMod.parsed.plainSource);
    assert.strictEqual(initialFuncs.length, 1);
    assert.strictEqual(initialFuncs[0].id, "greet");
    assert.strictEqual(renderTokens(initialFuncs[0].body), "Hello.");

    // 2. Drop closing bracket
    writeFile(appFile, makeApp("imports: [shared", "Hello."));
    assert.throws(
      () => plainFileParser(appFile, [tmpDir]),
      (err: unknown) => {
        assert.ok(err instanceof Error);
        assert.strictEqual(err.name, "PlainSyntaxError");
        assert.match(err.message, /^Plain syntax error: Invalid frontmatter:/);
        return true;
      },
    );
    const brokenMod = readModule("app", appFile, [tmpDir]);
    assert.strictEqual(brokenMod.parsed, undefined);
    assert.deepStrictEqual(brokenMod.definitions, []);
    const brokenConcepts = conceptsOf(appFile, [tmpDir]) as ModuleConcept[];
    assert.deepStrictEqual(nonBuiltins(brokenConcepts), []);
    assert.strictEqual(builtins(brokenConcepts).length, DEFAULT_CONCEPTS.size);

    // 3. Restore bracket and change greet to Welcome.
    writeFile(appFile, makeApp("imports: [shared]", "Welcome."));
    const repairedConcepts = conceptsOf(appFile, [tmpDir]) as ModuleConcept[];
    assert.deepStrictEqual(
      nonBuiltins(repairedConcepts).map((c) => [c.concept, c.module]),
      [
        [":Token:", "shared"],
        [":Local:", "app"],
      ],
    );
    const repairedMod = readModule("app", appFile, [tmpDir]);
    assert.ok(repairedMod.parsed);
    const repairedFuncs = functionalitiesOf(repairedMod.parsed.plainSource);
    assert.strictEqual(repairedFuncs.length, 1);
    assert.strictEqual(repairedFuncs[0].id, "greet");
    assert.strictEqual(renderTokens(repairedFuncs[0].body), "Welcome.");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// acceptance scenario unreadable-local-section of plain:inspect-concepts
test("acceptance scenario unreadable-local-section of plain:inspect-concepts", () => {
  const tmpDir = makeTempDir("turri-inspect-unreadable-local-");
  try {
    writeFile(
      path.join(tmpDir, "shared.plain"),
      "***definitions***\n\n- :Token: is a token.\n",
    );
    const appFile = path.join(tmpDir, "app.plain");
    const makeApp = (heading: string) =>
      [
        "---",
        "imports: [shared]",
        "---",
        "",
        "***implementation reqs***",
        "",
        "- App impl.",
        "",
        "***functional specs***",
        "",
        `# ${heading}`,
        "",
        "Hello.",
        "",
      ].join("\n");

    writeFile(appFile, makeApp("Bad_ID"));
    assert.throws(
      () => plainFileParser(appFile, [tmpDir]),
      (err: unknown) => {
        assert.ok(err instanceof Error);
        assert.strictEqual(err.name, "PlainSyntaxError");
        assert.match(err.message, /Invalid func-id/);
        assert.match(err.message, /Bad_ID/);
        return true;
      },
    );

    const brokenMod = readModule("app", appFile, [tmpDir]);
    assert.strictEqual(brokenMod.parsed, undefined);
    const brokenConcepts = conceptsOf(appFile, [tmpDir]) as ModuleConcept[];
    assert.deepStrictEqual(
      nonBuiltins(brokenConcepts).map((c) => [c.concept, c.module]),
      [[":Token:", "shared"]],
    );
    assert.strictEqual(builtins(brokenConcepts).length, DEFAULT_CONCEPTS.size);

    writeFile(appFile, makeApp("greet"));
    const repairedMod = readModule("app", appFile, [tmpDir]);
    assert.ok(repairedMod.parsed);
    const funcs = functionalitiesOf(repairedMod.parsed.plainSource);
    assert.strictEqual(funcs.length, 1);
    assert.strictEqual(funcs[0].id, "greet");
    assert.strictEqual(renderTokens(funcs[0].body), "Hello.");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// acceptance scenario absent-base-only of plain:inspect-concepts
test("acceptance scenario absent-base-only of plain:inspect-concepts", () => {
  const tmpDir = makeTempDir("turri-inspect-absent-base-");
  try {
    const appFile = path.join(tmpDir, "app.plain");
    writeFile(
      appFile,
      [
        "---",
        "base: [missing]",
        "---",
        "",
        "***definitions***",
        "",
        "- :Local: is local.",
        "",
        "***implementation reqs***",
        "",
        "- App impl.",
        "",
        "***functional specs***",
        "",
        "# greet",
        "",
        "Hello.",
        "",
      ].join("\n"),
    );

    assert.throws(
      () => plainFileParser(appFile, [tmpDir]),
      (err: unknown) => {
        assert.ok(err instanceof Error);
        assert.strictEqual(err.name, "ModuleDoesNotExistError");
        assert.strictEqual(err.message, "Module does not exist (missing).");
        return true;
      },
    );

    const concepts = conceptsOf(appFile, [tmpDir]) as ModuleConcept[];
    assert.deepStrictEqual(
      nonBuiltins(concepts).map((c) => [c.concept, c.module]),
      [[":Local:", "app"]],
    );

    const mod = readModule("app", appFile, [tmpDir]);
    assert.ok(mod.parsed);
    assert.strictEqual(mod.definitions.length, 1);
    assert.strictEqual(mod.definitions[0].module, "app");
    const funcs = functionalitiesOf(mod.parsed.plainSource);
    assert.strictEqual(funcs.length, 1);
    assert.strictEqual(funcs[0].id, "greet");
    assert.strictEqual(renderTokens(funcs[0].body), "Hello.");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// acceptance scenario recover-export-order of plain:inspect-concepts
test("acceptance scenario recover-export-order of plain:inspect-concepts", () => {
  const tmpDir = makeTempDir("turri-inspect-recover-export-");
  try {
    writeFile(
      path.join(tmpDir, "base.plain"),
      [
        "---",
        "exported_concepts: [':Order:']",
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
        "- Base impl.",
        "",
        "***functional specs***",
        "",
        "# pay",
        "",
        "Pay :Order: and :Secret:.",
        "",
      ].join("\n"),
    );
    writeFile(
      path.join(tmpDir, "shared.plain"),
      "***definitions***\n\n- :Money: is money.\n",
    );
    const brokenFile = path.join(tmpDir, "broken.plain");
    writeFile(
      brokenFile,
      [
        "---",
        "imports: [missing, shared]",
        "base: [base, nowhere]",
        "---",
        "",
        "***definitions***",
        "",
        "- :Thing: is a thing.",
        "",
        "***implementation reqs***",
        "",
        "- Broken impl.",
        "",
        "***functional specs***",
        "",
        "# run",
        "",
        "Run :Thing:.",
        "",
      ].join("\n"),
    );

    const list = conceptsOf(brokenFile, [tmpDir]) as ModuleConcept[];
    assert.deepStrictEqual(
      nonBuiltins(list).map((c) => [c.concept, c.module]),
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
    assert.strictEqual(builtins(list).length, DEFAULT_CONCEPTS.size);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// acceptance scenario unresolved-guide of plain:inspect-concepts
test("acceptance scenario unresolved-guide of plain:inspect-concepts", () => {
  const tmpDir = makeTempDir("turri-inspect-unresolved-guide-");
  try {
    const viewFile = path.join(tmpDir, "view.plain");
    // Line 1: ***implementation reqs***
    // Line 2: (blank)
    // Line 3: - View impl.
    // Line 4: (blank)
    // Line 5: ***functional specs***
    // Line 6: (blank)
    // Line 7: # show
    // Line 8: See [Guide](guide.md).
    writeFile(
      viewFile,
      [
        "***implementation reqs***",
        "",
        "- View impl.",
        "",
        "***functional specs***",
        "",
        "# show",
        "See [Guide](guide.md).",
        "",
      ].join("\n"),
    );

    assert.throws(
      () => plainFileParser(viewFile, [tmpDir]),
      (err: unknown) => {
        assert.ok(err instanceof Error);
        assert.match(err.message, /guide\.md/);
        return true;
      },
    );
    assert.strictEqual(resourceFile("guide.md", [tmpDir]), null);

    const mod = readModule("view", viewFile, [tmpDir]);
    assert.ok(mod.parsed);
    const funcs = functionalitiesOf(mod.parsed.plainSource);
    assert.strictEqual(funcs.length, 1);
    assert.strictEqual(funcs[0].id, "show");
    assert.strictEqual(funcs[0].lineNumber, 7);
    assert.strictEqual(funcs[0].body.length, 1);

    const paragraph = funcs[0].body[0];
    assert.strictEqual(paragraph.type, "paragraph");
    assert.strictEqual(lineNumber(paragraph), 8);
    assert.ok(Array.isArray(paragraph.children));
    assert.strictEqual(paragraph.children[0].value, "See ");
    assert.strictEqual(paragraph.children[2].value, ".");

    const foundLinks = linksIn(paragraph);
    assert.strictEqual(foundLinks.length, 1);
    assert.strictEqual(foundLinks[0].text, "Guide");
    assert.strictEqual(foundLinks[0].target, "guide.md");
    assert.strictEqual(lineNumber(foundLinks[0].node), 8);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// acceptance scenario guide-lifecycle of plain:inspect-concepts
test("acceptance scenario guide-lifecycle of plain:inspect-concepts", () => {
  const tmpDir = makeTempDir("turri-inspect-guide-lifecycle-");
  try {
    const viewFile = path.join(tmpDir, "view.plain");
    const guideFile = path.join(tmpDir, "guide.md");
    writeFile(
      viewFile,
      [
        "***implementation reqs***",
        "",
        "- View impl.",
        "",
        "***functional specs***",
        "",
        "# show",
        "See [Guide](guide.md).",
        "",
      ].join("\n"),
    );

    const assertInspect = () => {
      const mod = readModule("view", viewFile, [tmpDir]);
      assert.ok(mod.parsed);
      const funcs = functionalitiesOf(mod.parsed.plainSource);
      assert.strictEqual(funcs.length, 1);
      assert.strictEqual(funcs[0].id, "show");
      assert.strictEqual(renderTokens(funcs[0].body), "See `[resource]Guide`.");
      const foundLinks = linksIn(funcs[0].body[0]);
      assert.strictEqual(foundLinks.length, 1);
      assert.strictEqual(foundLinks[0].text, "Guide");
      assert.strictEqual(foundLinks[0].target, "guide.md");
      assert.strictEqual(lineNumber(foundLinks[0].node), 8);
    };

    const assertMissingGuide = () => {
      assert.throws(
        () => plainFileParser(viewFile, [tmpDir]),
        (err: unknown) => {
          assert.ok(err instanceof Error);
          assert.strictEqual(err.name, "PlainSyntaxError");
          assert.match(err.message, /guide\.md/);
          return true;
        },
      );
    };

    // 1. Target absent -> full parse fails, inspection retains body and link
    assertMissingGuide();
    assertInspect();

    // 2. Create guide.md -> full parse succeeds, inspection retains body and link
    writeFile(guideFile, "Help\n");
    const [name] = plainFileParser(viewFile, [tmpDir]);
    assert.strictEqual(name, "view");
    assertInspect();

    // 3. Delete guide.md -> full parse fails, inspection retains body and link
    fs.rmSync(guideFile);
    assertMissingGuide();
    assertInspect();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// acceptance scenario unresolved-import of plain:inspect-concepts
test("acceptance scenario unresolved-import of plain:inspect-concepts", () => {
  const tmpDir = makeTempDir("turri-inspect-unresolved-import-");
  try {
    const viewFile = path.join(tmpDir, "view.plain");
    writeFile(
      viewFile,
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
        "- View impl.",
        "",
        "***functional specs***",
        "",
        "# show",
        "",
        "Display local.",
        "",
      ].join("\n"),
    );

    assert.throws(
      () => plainFileParser(viewFile, [tmpDir]),
      (err: unknown) => {
        assert.ok(err instanceof Error);
        assert.match(err.message, /absent/);
        return true;
      },
    );

    const mod = readModule("view", viewFile, [tmpDir]);
    assert.ok(mod.parsed);
    const defsSection = sectionOf(mod.parsed.plainSource, DEFINITIONS);
    assert.ok(defsSection);
    assert.strictEqual(defsSection.children.length, 1);
    assert.strictEqual(
      renderTokens(defsSection.children),
      "- :Local: is local.",
    );

    const funcs = functionalitiesOf(mod.parsed.plainSource);
    assert.strictEqual(funcs.length, 1);
    assert.strictEqual(funcs[0].id, "show");
    assert.strictEqual(renderTokens(funcs[0].body), "Display local.");

    assert.strictEqual(mod.definitions.length, 1);
    assert.strictEqual(mod.definitions[0].module, "view");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
