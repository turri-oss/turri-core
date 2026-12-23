// conformance tests of plain:recognise-concepts
// conformance tests of plain:order-definitions
// conformance tests of plain:import-templates
// conformance tests of plain:inherit-modules
// conformance tests of plain:inspect-concepts
import assert from "node:assert/strict";
import {
  mkdtempSync,
  realpathSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { plain } from "./support.ts";

type AnyNode = Parameters<typeof plain.renderToMarkdown>[0];

function makeTempDir(prefix: string): string {
  return realpathSync(mkdtempSync(path.join(tmpdir(), prefix)));
}

// conformance scenario closing-colon of plain:recognise-concepts
test("recognise-concepts: closing-colon", () => {
  const input = "a :x_2:";
  assert.deepEqual(plain.findConcepts(input), [
    { concept: ":x_2:", start: 2, end: 7 },
  ]);
  assert.equal(plain.conceptBeingTyped(input), undefined);
});

// conformance scenario definition-body of plain:recognise-concepts
test("recognise-concepts: definition-body", () => {
  assert.equal(
    plain.definitionText("- :User: is a person who signs up."),
    "is a person who signs up.",
  );
  assert.equal(
    plain.definitionText("- :Money: is an amount in euros."),
    "is an amount in euros.",
  );
  assert.equal(
    plain.definitionText("- :Order: is what a :User: pays for."),
    "is what a :User: pays for.",
  );
  assert.equal(
    plain.definitionText(
      "- :Cart: is the :Order: a :User: is making, priced in :Money:.",
    ),
    "is the :Order: a :User: is making, priced in :Money:.",
  );
  assert.equal(
    plain.definitionText("- :Person:, :Buyer: **pays** a :User:."),
    "**pays** a :User:.",
  );
});

// conformance scenario unfinished-concept of plain:recognise-concepts
test("recognise-concepts: unfinished-concept", () => {
  assert.deepEqual(plain.conceptBeingTyped("Then :Us"), {
    typed: ":Us",
    start: 5,
  });
  assert.deepEqual(plain.conceptBeingTyped("Then :"), {
    typed: ":",
    start: 5,
  });
  assert.equal(plain.conceptBeingTyped("Then :User:"), undefined);
  assert.equal(plain.conceptBeingTyped("Then :User: and"), undefined);
  assert.deepEqual(plain.conceptBeingTyped("use :Foo_1"), {
    typed: ":Foo_1",
    start: 4,
  });
});

// conformance scenario nested-reference of plain:order-definitions
test("order-definitions: nested-reference", () => {
  const dir = makeTempDir("plain-order-definitions-");
  try {
    const entry = path.join(dir, "app.plain");
    writeFileSync(
      entry,
      "***definitions***\n- :B: is a thing.\n  - Uses :A:.\n- :A: is another thing.\n\n***implementation reqs***\n- Use TS.\n\n***functional specs***\n\n# s\n\nUse :B:.\n",
    );
    const [, plainSource] = plain.plainFileParser(
      entry,
      plain.resolveTemplateDirs(entry),
    );
    const defs = plainSource[plain.DEFINITIONS] as
      Array<{ markdown: string }> | undefined;
    assert.deepEqual(
      (defs ?? []).map((d) => d.markdown),
      ["- :A: is another thing.", "- :B: is a thing.\n  - Uses :A:."],
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// acceptance scenario closed-cycle of plain:order-definitions
test("order-definitions: closed-cycle", () => {
  const dir = makeTempDir("plain-order-definitions-cycle-");
  try {
    const entry = path.join(dir, "app.plain");
    writeFileSync(
      entry,
      "***definitions***\n- :Language: uses :Directives:.\n- :Directives: uses :Language:.\n\n***implementation reqs***\n- Use TS.\n\n***functional specs***\n\n# s\n\nUse :Language:.\n",
    );
    assert.throws(
      () => plain.plainFileParser(entry, plain.resolveTemplateDirs(entry)),
      (err: unknown) => {
        assert.ok(err instanceof Error && err.name === "PlainSyntaxError");
        assert.equal(
          err.message,
          [
            "Plain syntax error: Found 1 cycle(s) in concept definitions. Cycles are not allowed.",
            "",
            "Cycle 1: :Language: -> :Directives: -> :Language:",
            "- :Language: uses :Directives:.",
            "- :Directives: uses :Language:.",
          ].join("\n"),
        );
        return true;
      },
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// conformance scenario shared-import of plain:import-templates
test("import-templates: shared-import", () => {
  const dir = makeTempDir("plain-import-templates-");
  try {
    writeFileSync(
      path.join(dir, "common.plain"),
      "***implementation reqs***\n- Common\n",
    );
    writeFileSync(
      path.join(dir, "left.plain"),
      "---\nimports: common\n---\n***implementation reqs***\n- Left\n",
    );
    writeFileSync(
      path.join(dir, "right.plain"),
      "---\nimports: common\n---\n***implementation reqs***\n- Right\n",
    );
    const entry = path.join(dir, "app.plain");
    writeFileSync(
      entry,
      "---\nimports:\n  - left\n  - right\n---\n***implementation reqs***\n- Local\n\n***functional specs***\n\n# s\n\nBody.\n",
    );
    const [, plainSource] = plain.plainFileParser(
      entry,
      plain.resolveTemplateDirs(entry),
    );
    const impl = plainSource[plain.NON_FUNCTIONAL_REQUIREMENTS] as
      Array<{ markdown: string }> | undefined;
    assert.deepEqual(
      (impl ?? []).map((item) => item.markdown),
      ["- Common", "- Left", "- Right", "- Local"],
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// conformance scenario repeat-ancestor of plain:inherit-modules
test("inherit-modules: repeat-ancestor", () => {
  const dir = makeTempDir("plain-inherit-modules-");
  try {
    writeFileSync(
      path.join(dir, "bottom.plain"),
      "***implementation reqs***\n- Use TS.\n\n***functional specs***\n\n# a\n\nBottom.\n",
    );
    writeFileSync(
      path.join(dir, "middle.plain"),
      "---\nbase: bottom\n---\n***implementation reqs***\n- Use TS.\n\n***functional specs***\n\n# a\n\nMiddle.\n",
    );
    const top = path.join(dir, "top.plain");
    writeFileSync(
      top,
      "---\nbase:\n  - bottom\n  - middle\n---\n***implementation reqs***\n- Use TS.\n\n***functional specs***\n\n# a\n\nTop.\n",
    );
    const [, topSource] = plain.plainFileParser(
      top,
      plain.resolveTemplateDirs(top),
    );
    const local = plain.getFunctionalSpecs(topSource);
    assert.deepEqual(
      local.map((s) => ({ id: s.id, markdown: s.markdown })),
      [{ id: "a", markdown: "Top." }],
    );
    const inherited = plain.getInheritedFunctionalSpecs(topSource);
    assert.deepEqual(
      inherited.map((s) => ({ module: s.module, funcId: s.funcId })),
      [
        { module: "bottom", funcId: "a" },
        { module: "middle", funcId: "a" },
      ],
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// conformance scenario exported-dependency of plain:inherit-modules
test("inherit-modules: exported-dependency", () => {
  const dir = makeTempDir("plain-inherit-modules-export-");
  try {
    writeFileSync(
      path.join(dir, "common.plain"),
      "***definitions***\n- :Seed: is origin.\n",
    );
    writeFileSync(
      path.join(dir, "b.plain"),
      "---\nimports: common\nexported_concepts: ':Fruit:'\n---\n***definitions***\n- :Fruit: from :Seed:.\n- :Hidden: is hidden.\n\n***implementation reqs***\n- Use TS.\n\n***functional specs***\n\n# s\n\nUse :Fruit:.\n",
    );
    const child = path.join(dir, "child.plain");
    writeFileSync(
      child,
      "---\nbase: b\n---\n***implementation reqs***\n- Use TS.\n\n***functional specs***\n\n# c\n\nUse :Fruit:.\n",
    );
    const [, childSource] = plain.plainFileParser(
      child,
      plain.resolveTemplateDirs(child),
    );
    const defs = childSource[plain.DEFINITIONS] as
      Array<{ markdown: string }> | undefined;
    assert.deepEqual(
      (defs ?? []).map((d) => d.markdown),
      ["- :Seed: is origin.", "- :Fruit: from :Seed:."],
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// acceptance scenario indirect-loop of plain:inherit-modules
test("inherit-modules: indirect-loop", () => {
  const dir = makeTempDir("plain-inherit-modules-loop-");
  try {
    writeFileSync(
      path.join(dir, "n.plain"),
      "---\nbase: m\n---\n***implementation reqs***\n- Use TS.\n\n***functional specs***\n\n# s\n\nN.\n",
    );
    const m = path.join(dir, "m.plain");
    writeFileSync(
      m,
      "---\nbase: n\n---\n***implementation reqs***\n- Use TS.\n\n***functional specs***\n\n# s\n\nM.\n",
    );
    assert.throws(
      () => plain.plainFileParser(m, plain.resolveTemplateDirs(m)),
      (err: unknown) => {
        assert.ok(err instanceof Error && err.name === "PlainSyntaxError");
        assert.equal(
          err.message,
          "Plain syntax error: Circular base module detected: n.",
        );
        return true;
      },
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// acceptance scenario missing-base of plain:inherit-modules
test("inherit-modules: missing-base", () => {
  const dir = makeTempDir("plain-inherit-modules-missing-");
  try {
    const orphan = path.join(dir, "orphan.plain");
    writeFileSync(
      orphan,
      "---\nbase: missing\n---\n***implementation reqs***\n- Use TS.\n\n***functional specs***\n\n# s\n\nOrphan.\n",
    );
    assert.throws(
      () => plain.plainFileParser(orphan, plain.resolveTemplateDirs(orphan)),
      (err: unknown) => {
        assert.ok(
          err instanceof Error && err.name === "ModuleDoesNotExistError",
        );
        assert.equal(err.message, "Module does not exist (missing).");
        return true;
      },
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// conformance scenario origins of plain:inspect-concepts
test("inspect-concepts: origins", () => {
  const dir = makeTempDir("plain-inspect-concepts-");
  try {
    writeFileSync(
      path.join(dir, "shared.plain"),
      "***definitions***\n- :Shared: is shared.\n",
    );
    const view = path.join(dir, "view.plain");
    writeFileSync(
      view,
      "---\nimports: shared\n---\n***definitions***\n- :Local: is local.\n\n***implementation reqs***\n- Use TS.\n\n***functional specs***\n\n# s\n\nUse :Local: and :Shared:.\n",
    );
    const concepts = plain.conceptsOf(view);
    const shared = concepts.find((c) => c.concept === ":Shared:");
    const local = concepts.find((c) => c.concept === ":Local:");
    const builtin = concepts.find((c) => c.concept === ":Implementation:");
    assert.equal(shared?.module, "shared");
    assert.equal(local?.module, "view");
    assert.ok(builtin);
    assert.equal(builtin.module, null);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// conformance scenario base-origins of plain:inspect-concepts
test("inspect-concepts: base-origins", () => {
  const dir = makeTempDir("plain-inspect-concepts-base-");
  try {
    writeFileSync(
      path.join(dir, "common.plain"),
      "***definitions***\n- :Seed: is origin.\n",
    );
    writeFileSync(
      path.join(dir, "b.plain"),
      "---\nimports: common\nexported_concepts: ':Fruit:'\n---\n***definitions***\n- :Fruit: is from :Seed:.\n- :Hidden: is hidden.\n\n***implementation reqs***\n- Use TS.\n\n***functional specs***\n\n# s\n\nUse :Fruit:.\n",
    );
    const child = path.join(dir, "child.plain");
    writeFileSync(
      child,
      "---\nbase: b\n---\n***implementation reqs***\n- Use TS.\n\n***functional specs***\n\n# c\n\nUse :Fruit:.\n",
    );
    const concepts = plain.conceptsOf(child);
    assert.equal(
      concepts.find((c) => c.concept === ":Hidden:"),
      undefined,
    );
    const nonBuiltins = concepts.filter((c) => c.module !== null);
    assert.deepEqual(
      nonBuiltins.map((c) => [c.concept, c.module, c.definition]),
      [
        [":Fruit:", "b", "is from :Seed:."],
        [":Seed:", "common", "is origin."],
      ],
    );
    const firstBuiltinIdx = concepts.findIndex((c) => c.module === null);
    assert.equal(firstBuiltinIdx, nonBuiltins.length);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// conformance scenario visible-bodies of plain:inspect-concepts
test("inspect-concepts: visible-bodies", () => {
  const dir = makeTempDir("plain-inspect-concepts-visible-");
  try {
    writeFileSync(
      path.join(dir, "shared.plain"),
      "***definitions***\n- :Money: is an amount in euros.\n",
    );
    writeFileSync(
      path.join(dir, "base.plain"),
      "---\nexported_concepts: ':Order:'\n---\n***definitions***\n- :User: is a person who signs up.\n- :Order: is what a :User: pays for.\n\n***implementation reqs***\n- Use TS.\n\n***functional specs***\n\n# b\n\nUse :Order:.\n",
    );
    const app = path.join(dir, "app.plain");
    writeFileSync(
      app,
      "---\nimports: shared\nbase: base\n---\n***definitions***\n- :Cart: is the :Order: a :User: is making, priced in :Money:.\n\n***implementation reqs***\n- Use TS.\n\n***functional specs***\n\n# a\n\nUse :Cart:.\n",
    );
    const concepts = plain.conceptsOf(app);
    const nonBuiltins = concepts.filter((c) => c.module !== null);
    assert.deepEqual(
      nonBuiltins.map((c) => [c.concept, c.module, c.definition]),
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
    const [, parsed] = plain.plainFileParser(
      app,
      plain.resolveTemplateDirs(app),
    );
    assert.deepEqual(
      (parsed[plain.DEFINITIONS] as Array<{ markdown: string }>)?.map(
        (d) => d.markdown,
      ),
      [
        "- :Money: is an amount in euros.",
        "- :User: is a person who signs up.",
        "- :Order: is what a :User: pays for.",
        "- :Cart: is the :Order: a :User: is making, priced in :Money:.",
      ],
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// conformance scenario shared-body of plain:inspect-concepts
test("inspect-concepts: shared-body", () => {
  const dir = makeTempDir("plain-inspect-concepts-shared-");
  try {
    const view = path.join(dir, "view.plain");
    writeFileSync(
      view,
      "***definitions***\n- :User: is a person.\n- :Person:, :Buyer: **pays** a :User:.\n\n***implementation reqs***\n- Use TS.\n\n***functional specs***\n\n# v\n\nUse :Person: and :Buyer:.\n",
    );
    const concepts = plain.conceptsOf(view);
    const person = concepts.find((c) => c.concept === ":Person:");
    const buyer = concepts.find((c) => c.concept === ":Buyer:");
    assert.equal(person?.module, "view");
    assert.equal(person?.definition, "**pays** a :User:.");
    assert.equal(buyer?.module, "view");
    assert.equal(buyer?.definition, "**pays** a :User:.");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// acceptance scenario recover-export-order of plain:inspect-concepts
test("inspect-concepts: recover-export-order", () => {
  const dir = makeTempDir("plain-inspect-concepts-recover-");
  try {
    writeFileSync(
      path.join(dir, "shared.plain"),
      "***definitions***\n- :Money: is money.\n",
    );
    writeFileSync(
      path.join(dir, "base.plain"),
      "---\nexported_concepts: ':Order:'\n---\n***definitions***\n- :User: is a person who signs up.\n- :Order: is what a :User: pays for.\n- :Secret: is kept to itself.\n\n***implementation reqs***\n- Use TS.\n\n***functional specs***\n\n# b\n\nUse :Order:.\n",
    );
    const broken = path.join(dir, "broken.plain");
    writeFileSync(
      broken,
      "---\nimports:\n  - missing\n  - shared\nbase:\n  - base\n  - nowhere\n---\n***definitions***\n- :Thing: is a thing.\n\n***implementation reqs***\n- Use TS.\n\n***functional specs***\n\n# s\n\nUse :Thing:.\n",
    );
    const concepts = plain.conceptsOf(broken);
    assert.equal(
      concepts.find((c) => c.concept === ":Secret:"),
      undefined,
    );
    const nonBuiltins = concepts.filter((c) => c.module !== null);
    assert.deepEqual(
      nonBuiltins.map((c) => [c.concept, c.module]),
      [
        [":Money:", "shared"],
        [":Thing:", "broken"],
        [":Order:", "base"],
        [":User:", "base"],
      ],
    );
    const firstBuiltinIdx = concepts.findIndex((c) => c.module === null);
    assert.equal(firstBuiltinIdx, nonBuiltins.length);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// conformance scenario imported-items-only of plain:import-templates
test("import-templates: imported-items-only", () => {
  const dir = makeTempDir("plain-import-templates-origins-");
  try {
    writeFileSync(
      path.join(dir, "common.plain"),
      "***definitions***\n- :Common: is common.\n\n***implementation reqs***\n- Common impl.\n\n***test reqs***\n- Common test.\n",
    );
    writeFileSync(
      path.join(dir, "shared.plain"),
      "---\nimports: common\n---\n***definitions***\n- :Shared: is shared.\n\n***implementation reqs***\n- Shared impl.\n\n***test reqs***\n- Shared test.\n",
    );
    const main = path.join(dir, "main.plain");
    writeFileSync(
      main,
      "---\nimports: shared\n---\n***definitions***\n- :Main: is main.\n\n***implementation reqs***\n- Main impl.\n\n***test reqs***\n- Main test.\n\n***functional specs***\n\n# s\n\nUse :Main:.\n",
    );
    const parsed = plain.sharedPlainFileParse(
      "main",
      plain.resolveTemplateDirs(main),
    );
    const ps = parsed.plainSource;
    const origins = parsed.importedFrom;
    assert.equal(origins.size, 6);
    for (const key of [
      plain.DEFINITIONS,
      plain.NON_FUNCTIONAL_REQUIREMENTS,
      plain.TEST_REQUIREMENTS,
    ]) {
      const section = ps[key] as { children?: AnyNode[] } | undefined;
      const items = section?.children ?? [];
      assert.equal(items.length, 3);
      const getText = (n: AnyNode) => plain.renderToMarkdown(n);
      const commonItem = items.find((i) => getText(i).includes("Common"));
      const sharedItem = items.find((i) => getText(i).includes("Shared"));
      const mainItem = items.find((i) => getText(i).includes("Main"));
      assert.ok(commonItem && sharedItem && mainItem);
      assert.equal(origins.get(commonItem), "common");
      assert.equal(origins.get(sharedItem), "shared");
      assert.equal(origins.has(mainItem), false);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// conformance scenario unlisted-grandparent of plain:inherit-modules
test("inherit-modules: unlisted-grandparent", () => {
  const dir = makeTempDir("plain-inherit-modules-grandparent-");
  try {
    writeFileSync(
      path.join(dir, "bottom.plain"),
      "---\nexported_concepts: ':Tally:'\n---\n***definitions***\n- :Tally: is a count.\n\n***implementation reqs***\n- Bottom impl.\n\n***functional specs***\n\n# count\n\nCount :Tally:.\n",
    );
    writeFileSync(
      path.join(dir, "middle.plain"),
      "---\nbase: bottom\n---\n***implementation reqs***\n- Middle impl.\n\n***functional specs***\n\n# sum\n\nSum :Tally:.\n",
    );
    writeFileSync(
      path.join(dir, "labels.plain"),
      "***definitions***\n- :Label: is a label.\n",
    );
    const top = path.join(dir, "top.plain");
    writeFileSync(
      top,
      "---\nbase: middle\nimports: labels\n---\n***implementation reqs***\n- Top impl.\n\n***functional specs***\n\n# show\n\nShow :Label:.\n",
    );
    const [, topTree] = plain.plainFileParser(
      top,
      plain.resolveTemplateDirs(top),
    );
    const inherited = plain.getInheritedFunctionalSpecs(topTree);
    assert.deepEqual(
      inherited.map((s) => `${s.module}:${s.funcId}`),
      ["bottom:count", "middle:sum"],
    );
    const topDefs = topTree[plain.DEFINITIONS] as
      Array<{ markdown: string }> | undefined;
    assert.deepEqual(
      (topDefs ?? []).map((d) => d.markdown),
      ["- :Label: is a label."],
    );
    const [selected] = plain.mementoForFunction(topTree, "show");
    assert.deepEqual(selected[plain.DEFINITIONS], ["- :Label: is a label."]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// acceptance scenario unresolved-guide of plain:inspect-concepts
test("inspect-concepts: unresolved-guide", () => {
  const dir = makeTempDir("plain-inspect-concepts-guide-");
  try {
    const view = path.join(dir, "view.plain");
    writeFileSync(
      view,
      [
        "***implementation reqs***",
        "- Use TS.",
        "",
        "***functional specs***",
        "",
        "",
        "# show",
        "See [Guide](guide.md).",
      ].join("\n"),
    );
    const dirs = plain.resolveTemplateDirs(view);
    assert.throws(
      () => plain.plainFileParser(view, dirs),
      (err: unknown) =>
        err instanceof Error && err.message.includes("guide.md"),
    );
    assert.equal(plain.resourceFile("guide.md", dirs), null);
    const inspected = plain.readModule("view", view, dirs);
    assert.ok(inspected.parsed);
    const specs = inspected.parsed.plainSource[
      plain.FUNCTIONAL_REQUIREMENTS
    ] as Array<{ id: string; body: AnyNode[] }>;
    assert.equal(specs.length, 1);
    assert.equal(specs[0]?.id, "show");
    assert.equal(specs[0]?.body.length, 1);
    const para = specs[0]?.body[0];
    assert.equal(para?.type, "paragraph");
    assert.equal(para?.position?.start.line, 8);
    assert.deepEqual(
      para?.children?.map((c) => ({
        type: c.type,
        value: c.value,
        url: c.url,
        line: c.position?.start.line,
        children: c.children?.map((gc) => gc.value),
      })),
      [
        {
          type: "text",
          value: "See ",
          url: undefined,
          line: 8,
          children: undefined,
        },
        {
          type: "link",
          value: undefined,
          url: "guide.md",
          line: 8,
          children: ["Guide"],
        },
        {
          type: "text",
          value: ".",
          url: undefined,
          line: 8,
          children: undefined,
        },
      ],
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// acceptance scenario guide-lifecycle of plain:inspect-concepts
test("inspect-concepts: guide-lifecycle", () => {
  const dir = makeTempDir("plain-inspect-concepts-lifecycle-");
  try {
    const view = path.join(dir, "view.plain");
    const guide = path.join(dir, "guide.md");
    writeFileSync(
      view,
      [
        "***implementation reqs***",
        "- Use TS.",
        "",
        "***functional specs***",
        "",
        "",
        "# show",
        "See [Guide](guide.md).",
      ].join("\n"),
    );
    const dirs = plain.resolveTemplateDirs(view);
    const checkInspect = () => {
      const inspected = plain.readModule("view", view, dirs);
      const specs = inspected.parsed?.plainSource[
        plain.FUNCTIONAL_REQUIREMENTS
      ] as Array<{ id: string; body: AnyNode[] }> | undefined;
      const spec = specs?.[0];
      assert.equal(spec?.id, "show");
      const para = spec?.body[0];
      const link = para?.children?.find((c) => c.type === "link");
      assert.equal(link?.url, "guide.md");
      assert.equal(link?.position?.start.line, 8);
      assert.deepEqual(
        link?.children?.map((c) => c.value),
        ["Guide"],
      );
    };

    assert.throws(() => plain.plainFileParser(view, dirs));
    checkInspect();

    writeFileSync(guide, "Help\n");
    const [, parsed] = plain.plainFileParser(view, dirs);
    assert.equal(plain.getFunctionalSpecs(parsed)[0]?.id, "show");
    checkInspect();

    unlinkSync(guide);
    assert.throws(() => plain.plainFileParser(view, dirs));
    checkInspect();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// acceptance scenario unresolved-import of plain:inspect-concepts
test("inspect-concepts: unresolved-import", () => {
  const dir = makeTempDir("plain-inspect-concepts-import-");
  try {
    const view = path.join(dir, "view.plain");
    writeFileSync(
      view,
      [
        "---",
        "imports: [absent]",
        "---",
        "***definitions***",
        "- :Local: is local.",
        "",
        "***implementation reqs***",
        "- Use TS.",
        "",
        "***functional specs***",
        "",
        "# show",
        "Display :Local:.",
      ].join("\n"),
    );
    const dirs = plain.resolveTemplateDirs(view);
    assert.throws(
      () => plain.plainFileParser(view, dirs),
      (err: unknown) => err instanceof Error && err.message.includes("absent"),
    );
    const inspected = plain.readModule("view", view, dirs);
    assert.ok(inspected.parsed);
    const defsSection = inspected.parsed.plainSource[plain.DEFINITIONS] as
      { children?: AnyNode[] } | undefined;
    assert.equal(defsSection?.children?.length, 1);
    const specs = inspected.parsed.plainSource[
      plain.FUNCTIONAL_REQUIREMENTS
    ] as Array<{ id: string; body: AnyNode[] }>;
    assert.equal(specs[0]?.id, "show");
    assert.equal(
      plain.renderToMarkdown(specs[0]?.body[0] as AnyNode),
      "Display :Local:.",
    );
    const concepts = plain.conceptsOf(view);
    assert.equal(concepts.find((c) => c.concept === ":Local:")?.module, "view");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
