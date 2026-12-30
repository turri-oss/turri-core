// conformance tests of plain:list-stacks
import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { loadPlain, requireDefined, withTempDir, writeFixture } from "./support/plain.ts";

// conformance scenario test-partner of plain:list-stacks
await test("test-partner: pairs cli stack with its conformance partner", async () => {
  const { isStack, stdlibTemplates } = await loadPlain();

  await withTempDir("plain-stacks-partner-", (dir) => {
    writeFixture(dir, path.join("cli", "demo.plain"), "---\ndescription: Demo CLI.\n---\n***implementation reqs***\n\n- Demo.\n");
    writeFixture(dir, path.join("cli", "conformance", "demo.plain"), "---\ndescription: Demo CLI conformance.\n---\n***test reqs***\n\n- Test demo.\n");

    const templates = stdlibTemplates(dir);
    assert.strictEqual(templates.length, 2);

    const stacks = templates.filter((t) => isStack(t));
    assert.deepStrictEqual(
      stacks.map((t) => t.name),
      ["stdlib/cli/demo"],
    );

    const demo = requireDefined(
      templates.find((t) => t.name === "stdlib/cli/demo"),
      "Expected stdlib/cli/demo",
    );
    const conf = requireDefined(
      templates.find((t) => t.name === "stdlib/cli/conformance/demo"),
      "Expected stdlib/cli/conformance/demo",
    );
    assert.strictEqual(demo.conformance, "stdlib/cli/conformance/demo");
    assert.strictEqual(conf.tests, "stdlib/cli/demo");
  });
});

// conformance scenario stack-only-links of plain:list-stacks
await test("stack-only-links: links only genuine stacks and same-kind conformance templates", async () => {
  const { isStack, stdlibTemplates } = await loadPlain();

  await withTempDir("plain-stacks-only-links-", (dir) => {
    writeFixture(dir, path.join("lang", "python.plain"), "---\ndescription: Python language.\n---\n***implementation reqs***\n\n- Python.\n");
    writeFixture(dir, path.join("lang", "conformance", "python.plain"), "---\ndescription: Python conformance.\n---\n***test reqs***\n\n- Test Python.\n");

    const pairs: Array<[string, string]> = [
      ["backend", "python-flask"],
      ["frontend", "react-vite"],
      ["cli", "go-cobra"],
      ["library", "rust"],
    ];

    for (const [kind, stack] of pairs) {
      writeFixture(
        dir,
        path.join(kind, `${stack}.plain`),
        `---\ndescription: ${kind} ${stack} stack.\nimports: [stdlib/${kind}/common]\n---\n***implementation reqs***\n\n- ${stack}.\n`,
      );
      writeFixture(
        dir,
        path.join(kind, "conformance", `${stack}.plain`),
        `---\ndescription: ${kind} ${stack} conformance.\n---\n***test reqs***\n\n- Test ${stack}.\n`,
      );
      writeFixture(dir, path.join(kind, "common.plain"), `---\ndescription: Shared ${kind}.\n---\n***implementation reqs***\n\n- Common ${kind}.\n`);
      writeFixture(
        dir,
        path.join(kind, "conformance", "common.plain"),
        `---\ndescription: Shared ${kind} conformance.\n---\n***test reqs***\n\n- Common test ${kind}.\n`,
      );
      writeFixture(
        dir,
        path.join(kind, "solo.plain"),
        `---\ndescription: Solo ${kind} stack.\nimports: [stdlib/${kind}/common]\n---\n***implementation reqs***\n\n- Solo.\n`,
      );
      writeFixture(dir, path.join(kind, "conformance", "other.plain"), `---\ndescription: Orphan ${kind} conformance.\n---\n***test reqs***\n\n- Other.\n`);
    }

    const templates = stdlibTemplates(dir);
    assert.strictEqual(templates.length, 26);

    const byName = new Map(templates.map((t) => [t.name, t]));
    assert.strictEqual(byName.size, 26);

    const expectedStacks = [
      "stdlib/backend/python-flask",
      "stdlib/backend/solo",
      "stdlib/cli/go-cobra",
      "stdlib/cli/solo",
      "stdlib/frontend/react-vite",
      "stdlib/frontend/solo",
      "stdlib/library/rust",
      "stdlib/library/solo",
    ].sort();
    assert.deepStrictEqual(
      templates
        .filter((t) => isStack(t))
        .map((t) => t.name)
        .sort(),
      expectedStacks,
    );

    const pairedStacks = new Map<string, string>(pairs.map(([kind, stack]) => [`stdlib/${kind}/${stack}`, `stdlib/${kind}/conformance/${stack}`]));
    const pairedConfs = new Map<string, string>(pairs.map(([kind, stack]) => [`stdlib/${kind}/conformance/${stack}`, `stdlib/${kind}/${stack}`]));

    for (const template of templates) {
      const expectedKind = template.name.split("/")[1];
      assert.strictEqual(template.kind, expectedKind);

      const expectedConf = pairedStacks.get(template.name);
      const expectedTests = pairedConfs.get(template.name);
      if (expectedConf !== undefined) {
        assert.strictEqual(template.conformance, expectedConf);
        assert.strictEqual("tests" in template, false);
      } else if (expectedTests !== undefined) {
        assert.strictEqual(template.tests, expectedTests);
        assert.strictEqual("conformance" in template, false);
      } else {
        assert.strictEqual("conformance" in template, false, `Unexpected conformance on ${template.name}`);
        assert.strictEqual("tests" in template, false, `Unexpected tests on ${template.name}`);
      }
    }
  });
});
