// conformance tests of project:plan-scenarios
import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { loadPlain, withTempDir, writeFixture } from "./support/plain.ts";
import { loadProject, withEnv } from "./support/project.ts";

// conformance scenario plan-first-scenario of project:plan-scenarios
void test("plan-first-scenario: plans all three steps and directs scenarios to tests/core/<func-id>.plain", async () => {
  const { plainFileParser, resolveTemplateDirs } = await loadPlain();
  const { stepsToScenarios } = await loadProject();
  await withTempDir("project-plan-first-", async (dir) => {
    const turriHome = path.join(dir, "home");
    const project = path.join(dir, "proj");
    writeFixture(project, "config.turri.yaml", "conformance-tests: false\nexperimental:\n  agent-testing: false\n");
    const core = writeFixture(project, "core.plain", "***implementation reqs***\n- Node\n\n***functional specs***\n# start\nStart.\n");

    await withEnv({ TURRI_HOME: turriHome }, () => {
      const [, tree] = plainFileParser(core, resolveTemplateDirs(core));
      const plan = stepsToScenarios({ moduleName: "core", plainFile: core, tree });
      assert.deepStrictEqual(plan.steps, ["test reqs", "conformance testing script", "scenarios"]);
      assert.ok(plan.text.startsWith("Adding tests is three steps"), `Unexpected guidance:\n${plan.text}`);
      assert.ok(plan.text.includes("tests/core/<func-id>.plain"), `Expected target folder in:\n${plan.text}`);
      assert.ok(plan.text.includes("implement-conformance-testing-script"), `Expected script skill in:\n${plan.text}`);
    });
  });
});

// conformance scenario script-prerequisites of project:plan-scenarios
void test("script-prerequisites: plans only missing prerequisites in script mode", async () => {
  const { plainFileParser, resolveTemplateDirs } = await loadPlain();
  const { stepsToScenarios } = await loadProject();
  await withTempDir("project-plan-prereqs-", async (dir) => {
    const turriHome = path.join(dir, "home");
    const project = path.join(dir, "proj");
    writeFixture(project, "config.turri.yaml", "conformance-tests: true\nexperimental:\n  agent-testing: false\n");
    const core = writeFixture(
      project,
      "core.plain",
      "***implementation reqs***\n- Node\n\n***test reqs***\n- Use Node test runner.\n\n***functional specs***\n# start\nStart.\n",
    );

    await withEnv({ TURRI_HOME: turriHome }, () => {
      const withReqsOnly = stepsToScenarios({
        moduleName: "core",
        plainFile: core,
        tree: plainFileParser(core, resolveTemplateDirs(core))[1],
      });
      assert.deepStrictEqual(withReqsOnly.steps, ["conformance testing script", "scenarios"]);

      writeFixture(project, "run_conformance_tests_demo.sh", "#!/bin/sh\nexit 0\n");
      writeFixture(project, "core.plain", "***implementation reqs***\n- Node\n\n***functional specs***\n# start\nStart.\n");
      const withScriptOnly = stepsToScenarios({
        moduleName: "core",
        plainFile: core,
        tree: plainFileParser(core, resolveTemplateDirs(core))[1],
      });
      assert.deepStrictEqual(withScriptOnly.steps, ["test reqs", "scenarios"]);
      assert.strictEqual(withScriptOnly.text.includes("implement-conformance-testing-script"), false);

      writeFixture(
        project,
        "core.plain",
        "***implementation reqs***\n- Node\n\n***test reqs***\n- Use Node test runner.\n\n***functional specs***\n# start\nStart.\n",
      );
      const withBoth = stepsToScenarios({
        moduleName: "core",
        plainFile: core,
        tree: plainFileParser(core, resolveTemplateDirs(core))[1],
      });
      assert.deepStrictEqual(withBoth.steps, ["scenarios"]);
      assert.ok(withBoth.text.startsWith("Next step: write the scenarios"), `Unexpected guidance:\n${withBoth.text}`);
    });
  });
});

// conformance scenario inherited-agent-plan of project:plan-scenarios
void test("inherited-agent-plan: omits script step when base config enables agent-testing and inherits test-dir", async () => {
  const { plainFileParser, resolveTemplateDirs } = await loadPlain();
  const { stepsToScenarios } = await loadProject();
  await withTempDir("project-plan-inherited-agent-", async (dir) => {
    const turriHome = path.join(dir, "home");
    const project = path.join(dir, "proj");
    writeFixture(project, "config.turri.core.yaml", "experimental:\n  agent-testing: true\ntest-dir: checks\n");
    writeFixture(project, "core.plain", "***implementation reqs***\n- Node\n\n***functional specs***\n# start\nStart.\n");
    const app = writeFixture(project, "app.plain", "---\nbase: core\n---\n***implementation reqs***\n- Node\n\n***functional specs***\n# open\nOpen.\n");

    await withEnv({ TURRI_HOME: turriHome }, () => {
      for (const conformanceOn of [false, true]) {
        writeFixture(project, "config.turri.yaml", `conformance-tests: ${String(conformanceOn)}\nexperimental:\n  agent-testing: false\n`);

        writeFixture(project, "app.plain", "---\nbase: core\n---\n***implementation reqs***\n- Node\n\n***functional specs***\n# open\nOpen.\n");
        const noReqs = stepsToScenarios({
          moduleName: "app",
          plainFile: app,
          tree: plainFileParser(app, resolveTemplateDirs(app))[1],
        });
        assert.deepStrictEqual(noReqs.steps, ["test reqs", "scenarios"]);
        assert.ok(noReqs.text.startsWith("Next step:"));
        assert.ok(noReqs.text.includes("checks/app/<func-id>.plain, then regenerate"));
        assert.strictEqual(noReqs.text.toLowerCase().includes("script"), false);
        assert.strictEqual(noReqs.text.includes("three steps"), false);

        writeFixture(
          project,
          "app.plain",
          "---\nbase: core\n---\n***implementation reqs***\n- Node\n\n***test reqs***\n- Use Node test runner.\n\n***functional specs***\n# open\nOpen.\n",
        );
        const withReqs = stepsToScenarios({
          moduleName: "app",
          plainFile: app,
          tree: plainFileParser(app, resolveTemplateDirs(app))[1],
        });
        assert.deepStrictEqual(withReqs.steps, ["scenarios"]);
        assert.ok(withReqs.text.startsWith("Next step:"));
        assert.ok(withReqs.text.includes("checks/app/<func-id>.plain, then regenerate"));
        assert.strictEqual(withReqs.text.toLowerCase().includes("script"), false);
        assert.strictEqual(withReqs.text.includes("three steps"), false);

        writeFixture(project, "run_conformance_tests_demo.sh", "#!/bin/sh\nexit 0\n");
        const withReqsAndScript = stepsToScenarios({
          moduleName: "app",
          plainFile: app,
          tree: plainFileParser(app, resolveTemplateDirs(app))[1],
        });
        assert.deepStrictEqual(withReqsAndScript, withReqs);
      }
    });
  });
});
