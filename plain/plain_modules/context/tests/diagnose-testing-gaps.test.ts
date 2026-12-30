// conformance tests of project:diagnose-testing-gaps
import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { loadPlain, requireDefined, withTempDir, writeFixture } from "./support/plain.ts";
import { loadProject, withEnv } from "./support/project.ts";

// conformance scenario first-missing-step of project:diagnose-testing-gaps
void test("first-missing-step: reports test reqs before conformance script when both are missing", async () => {
  const { plainFileParser, resolveTemplateDirs } = await loadPlain();
  const { testingGap } = await loadProject();
  await withTempDir("project-gap-first-", async (dir) => {
    const turriHome = path.join(dir, "home");
    const project = path.join(dir, "proj");
    writeFixture(project, "config.turri.yaml", "conformance-tests: true\nexperimental:\n  agent-testing: false\n");
    const app = writeFixture(project, "app.plain", "***implementation reqs***\n- Node\n\n***functional specs***\n# open\nOpen.\n");
    writeFixture(project, "tests/app/open.plain", "---\nmodule: app\nfunc_id: open\n---\n***conformance tests***\n# works\nWorks.\n");

    await withEnv({ TURRI_HOME: turriHome }, () => {
      const [, tree] = plainFileParser(app, resolveTemplateDirs(app), { testDir: path.join(project, "tests") });
      const gap = requireDefined(testingGap({ moduleName: "app", plainFile: app, tree }), "Expected testing gap");
      assert.strictEqual(gap.step, "test reqs");
      assert.deepStrictEqual(gap.steps, ["test reqs", "conformance testing script"]);
      assert.strictEqual(gap.short, "scenarios not tested: no test reqs");
      assert.ok(gap.text.includes("app:open"), `Expected app:open in:\n${gap.text}`);
      assert.ok(
        gap.text.includes("then write the conformance testing script with the implement-conformance-testing-script skill"),
        `Expected script instruction in:\n${gap.text}`,
      );
    });
  });
});

// conformance scenario no-tests-due of project:diagnose-testing-gaps
void test("no-tests-due: reports no gap when conformance is off or module has no scenarios", async () => {
  const { plainFileParser, resolveTemplateDirs } = await loadPlain();
  const { testingGap } = await loadProject();
  await withTempDir("project-gap-none-", async (dir) => {
    const turriHome = path.join(dir, "home");
    const project = path.join(dir, "proj");
    const app = writeFixture(project, "app.plain", "***implementation reqs***\n- Node\n\n***functional specs***\n# open\nOpen.\n");
    const testRoot = path.join(project, "tests");

    await withEnv({ TURRI_HOME: turriHome }, () => {
      for (const agentTesting of [false, true]) {
        writeFixture(project, "config.turri.yaml", `conformance-tests: false\nexperimental:\n  agent-testing: ${String(agentTesting)}\n`);
        writeFixture(project, "tests/app/open.plain", "---\nmodule: app\nfunc_id: open\n---\n***conformance tests***\n# works\nWorks.\n");
        assert.strictEqual(
          testingGap({
            moduleName: "app",
            plainFile: app,
            tree: plainFileParser(app, resolveTemplateDirs(app), { testDir: testRoot })[1],
          }),
          undefined,
        );

        writeFixture(project, "config.turri.yaml", `conformance-tests: true\nexperimental:\n  agent-testing: ${String(agentTesting)}\n`);
        assert.strictEqual(
          testingGap({
            moduleName: "app",
            plainFile: app,
            tree: plainFileParser(app, resolveTemplateDirs(app))[1],
          }),
          undefined,
        );
      }
    });
  });
});

// conformance scenario script-only-gap of project:diagnose-testing-gaps
void test("script-only-gap: reports missing conformance script, clears when added and reports only test reqs when reqs removed", async () => {
  const { plainFileParser, resolveTemplateDirs } = await loadPlain();
  const { testingGap } = await loadProject();
  await withTempDir("project-gap-script-only-", async (dir) => {
    const turriHome = path.join(dir, "home");
    const project = path.join(dir, "proj");
    writeFixture(project, "config.turri.yaml", "conformance-tests: true\nexperimental:\n  agent-testing: false\n");
    const app = writeFixture(
      project,
      "app.plain",
      "***implementation reqs***\n- Node\n\n***test reqs***\n- Node test runner.\n\n***functional specs***\n# open\nOpen.\n",
    );
    writeFixture(project, "tests/app/open.plain", "---\nmodule: app\nfunc_id: open\n---\n***conformance tests***\n# works\nWorks.\n");
    const testRoot = path.join(project, "tests");

    await withEnv({ TURRI_HOME: turriHome }, () => {
      const firstGap = requireDefined(
        testingGap({
          moduleName: "app",
          plainFile: app,
          tree: plainFileParser(app, resolveTemplateDirs(app), { testDir: testRoot })[1],
        }),
        "Expected script gap",
      );
      assert.strictEqual(firstGap.step, "conformance testing script");
      assert.deepStrictEqual(firstGap.steps, ["conformance testing script"]);
      assert.strictEqual(firstGap.short, "scenarios not tested: no conformance testing script");
      assert.ok(firstGap.text.includes("app:open"));
      assert.ok(firstGap.text.includes("implement-conformance-testing-script"));

      writeFixture(project, "run_conformance_tests_demo.sh", "#!/bin/sh\nexit 0\n");
      assert.strictEqual(
        testingGap({
          moduleName: "app",
          plainFile: app,
          tree: plainFileParser(app, resolveTemplateDirs(app), { testDir: testRoot })[1],
        }),
        undefined,
      );

      writeFixture(project, "app.plain", "***implementation reqs***\n- Node\n\n***functional specs***\n# open\nOpen.\n");
      const reqsOnlyGap = requireDefined(
        testingGap({
          moduleName: "app",
          plainFile: app,
          tree: plainFileParser(app, resolveTemplateDirs(app), { testDir: testRoot })[1],
        }),
        "Expected test reqs gap",
      );
      assert.strictEqual(reqsOnlyGap.step, "test reqs");
      assert.deepStrictEqual(reqsOnlyGap.steps, ["test reqs"]);
      assert.strictEqual(reqsOnlyGap.text.includes("implement-conformance-testing-script"), false);
    });
  });
});

// conformance scenario inherited-agent-gap of project:diagnose-testing-gaps
void test("inherited-agent-gap: diagnoses inherited scenario under inherited agent-testing without script requirement", async () => {
  const { plainFileParser, resolveTemplateDirs } = await loadPlain();
  const { testingGap } = await loadProject();
  await withTempDir("project-gap-inherited-agent-", async (dir) => {
    const turriHome = path.join(dir, "home");
    const project = path.join(dir, "proj");
    writeFixture(project, "config.turri.yaml", "conformance-tests: true\nexperimental:\n  agent-testing: false\n");
    writeFixture(project, "config.turri.core.yaml", "experimental:\n  agent-testing: true\n");
    writeFixture(project, "core.plain", "***implementation reqs***\n- Node\n\n***functional specs***\n# open\nOpen.\n");
    const app = writeFixture(project, "app.plain", "---\nbase: core\n---\n***implementation reqs***\n- Node\n\n***functional specs***\n# run\nRun.\n");
    writeFixture(project, "tests/core/open.plain", "---\nmodule: core\nfunc_id: open\n---\n***conformance tests***\n# works\nWorks.\n");
    const testRoot = path.join(project, "tests");

    await withEnv({ TURRI_HOME: turriHome }, () => {
      const gap = requireDefined(
        testingGap({
          moduleName: "app",
          plainFile: app,
          tree: plainFileParser(app, resolveTemplateDirs(app), { testDir: testRoot })[1],
        }),
        "Expected test reqs gap",
      );
      assert.strictEqual(gap.step, "test reqs");
      assert.deepStrictEqual(gap.steps, ["test reqs"]);
      assert.strictEqual(gap.short, "scenarios not tested: no test reqs");
      assert.ok(gap.text.includes("app"));
      assert.ok(gap.text.includes("core:open"));
      assert.strictEqual(gap.text.toLowerCase().includes("script"), false);

      writeFixture(
        project,
        "app.plain",
        "---\nbase: core\n---\n***implementation reqs***\n- Node\n\n***test reqs***\n- Node test runner.\n\n***functional specs***\n# run\nRun.\n",
      );
      assert.strictEqual(
        testingGap({
          moduleName: "app",
          plainFile: app,
          tree: plainFileParser(app, resolveTemplateDirs(app), { testDir: testRoot })[1],
        }),
        undefined,
      );

      writeFixture(project, "run_conformance_tests_demo.sh", "#!/bin/sh\nexit 0\n");
      assert.strictEqual(
        testingGap({
          moduleName: "app",
          plainFile: app,
          tree: plainFileParser(app, resolveTemplateDirs(app), { testDir: testRoot })[1],
        }),
        undefined,
      );

      writeFixture(project, "app.plain", "---\nbase: core\n---\n***implementation reqs***\n- Node\n\n***functional specs***\n# run\nRun.\n");
      const gapWithScript = requireDefined(
        testingGap({
          moduleName: "app",
          plainFile: app,
          tree: plainFileParser(app, resolveTemplateDirs(app), { testDir: testRoot })[1],
        }),
        "Expected test reqs gap with script present",
      );
      assert.deepStrictEqual(gapWithScript, gap);
    });
  });
});
