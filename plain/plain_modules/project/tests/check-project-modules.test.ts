// conformance tests of project:check-project-modules
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { requireDefined, withTempDir, writeFixture } from "./support/plain.ts";
import { loadProject, withEnv } from "./support/project.ts";

// conformance scenario tip-gap-warning of project:check-project-modules
void test("tip-gap-warning: base module reports testing gap from parseable dependent tip", async () => {
  const { checkModule } = await loadProject();
  await withTempDir("project-check-tip-gap-", async (dir) => {
    const turriHome = path.join(dir, "home");
    const project = path.join(dir, "proj");
    writeFixture(project, "config.turri.yaml", "conformance-tests: true\n");
    const core = writeFixture(project, "core.plain", "***implementation reqs***\n- Node\n\n***functional specs***\n# start\nStart.\n");
    writeFixture(project, "app.plain", "---\nbase: core\n---\n***implementation reqs***\n- Node\n\n***functional specs***\n# open\nOpen.\n");
    writeFixture(project, "tests/app/open.plain", "---\nmodule: app\nfunc_id: open\n---\n***conformance tests***\n# works\nWorks.\n");

    await withEnv({ TURRI_HOME: turriHome }, () => {
      const res = checkModule(core);
      assert.strictEqual(res.ok, true);
      const warnings = requireDefined(res.warnings, "Expected warning on base module");
      assert.strictEqual(warnings.length, 1);
      assert.ok(warnings[0]?.includes("app"), `Expected tip name app in: ${String(warnings[0])}`);
      assert.ok(warnings[0]?.includes("app:open"), `Expected app:open in: ${String(warnings[0])}`);
    });
  });
});

// conformance scenario warning-progression of project:check-project-modules
void test("warning-progression: progresses from conformance-off through test-reqs, script, and clean in script mode", async () => {
  const { checkModule, checkModules } = await loadProject();
  await withTempDir("project-check-warning-prog-", async (dir) => {
    const turriHome = path.join(dir, "home");
    const project = path.join(dir, "proj");
    writeFixture(project, "config.turri.yaml", "experimental:\n  agent-testing: false\n");
    const app = writeFixture(project, "app.plain", "***implementation reqs***\n- Node\n\n***functional specs***\n# open\nOpen.\n");
    writeFixture(project, "tests/app/open.plain", "---\nmodule: app\nfunc_id: open\n---\n***conformance tests***\n# works\nWorks.\n");

    const checkBoth = () => {
      const single = checkModule(app);
      const projResults = checkModules(project);
      const projApp = requireDefined(
        projResults.find((r) => r.moduleName === "app"),
        "Expected app result in checkModules",
      );
      assert.strictEqual(single.ok, true);
      assert.strictEqual(projApp.ok, true);
      assert.deepStrictEqual(projApp.warnings, single.warnings);
      return single.warnings ?? [];
    };

    await withEnv({ TURRI_HOME: turriHome }, () => {
      const stage1 = checkBoth();
      assert.deepStrictEqual(stage1, [
        "its scenarios are not tested - app:open: conformance tests are off (conformance-tests: false, or unset). /conform in the chat turns them on, or conformance-tests: true in config.turri.yaml.",
      ]);

      writeFixture(project, "config.turri.yaml", "conformance-tests: true\nexperimental:\n  agent-testing: false\n");
      const stage2 = checkBoth();
      assert.strictEqual(stage2.length, 1);
      assert.ok(stage2[0]?.includes("app:open"));
      assert.ok(stage2[0]?.includes("but no ***test reqs***"));
      assert.ok(stage2[0]?.includes("implement-conformance-testing-script"));

      writeFixture(
        project,
        "app.plain",
        "***implementation reqs***\n- Node\n\n***test reqs***\n- Node test runner.\n\n***functional specs***\n# open\nOpen.\n",
      );
      const stage3 = checkBoth();
      assert.strictEqual(stage3.length, 1);
      assert.ok(stage3[0]?.includes("app:open"));
      assert.ok(stage3[0]?.includes("and ***test reqs*** but no conformance testing script"));

      writeFixture(project, "run_conformance_tests_demo.sh", "#!/bin/sh\nexit 0\n");
      const stage4 = checkBoth();
      assert.deepStrictEqual(stage4, []);
    });
  });
});

// conformance scenario agent-warning-progression of project:check-project-modules
void test("agent-warning-progression: requires only test reqs under agent-testing and respects module override", async () => {
  const { checkModule } = await loadProject();
  await withTempDir("project-check-agent-prog-", async (dir) => {
    const turriHome = path.join(dir, "home");
    const project = path.join(dir, "proj");
    writeFixture(project, "config.turri.yaml", "conformance-tests: false\nexperimental:\n  agent-testing: true\n");
    const app = writeFixture(project, "app.plain", "***implementation reqs***\n- Node\n\n***functional specs***\n# open\nOpen.\n");
    writeFixture(project, "tests/app/open.plain", "---\nmodule: app\nfunc_id: open\n---\n***conformance tests***\n# works\nWorks.\n");

    await withEnv({ TURRI_HOME: turriHome }, () => {
      const stage1 = checkModule(app);
      assert.strictEqual(stage1.ok, true);
      assert.strictEqual(stage1.warnings?.length, 1);
      assert.ok(stage1.warnings?.[0]?.includes("app:open"));
      assert.ok(stage1.warnings?.[0]?.includes("conformance tests are off"));
      assert.strictEqual(stage1.warnings?.[0]?.includes("but no ***test reqs***"), false);

      writeFixture(project, "config.turri.yaml", "conformance-tests: true\nexperimental:\n  agent-testing: true\n");
      const stage2 = checkModule(app);
      assert.strictEqual(stage2.ok, true);
      assert.strictEqual(stage2.warnings?.length, 1);
      assert.ok(stage2.warnings?.[0]?.includes("app:open"));
      assert.ok(stage2.warnings?.[0]?.includes("but no ***test reqs***"));
      assert.strictEqual(stage2.warnings?.[0]?.toLowerCase().includes("script"), false);

      writeFixture(
        project,
        "app.plain",
        "***implementation reqs***\n- Node\n\n***test reqs***\n- Node test runner.\n\n***functional specs***\n# open\nOpen.\n",
      );
      const stage3 = checkModule(app);
      assert.strictEqual(stage3.ok, true);
      assert.deepStrictEqual(stage3.warnings ?? [], []);

      const appCfg = writeFixture(project, "config.turri.app.yaml", "experimental:\n  agent-testing: false\n");
      const stage4 = checkModule(app);
      assert.strictEqual(stage4.ok, true);
      assert.strictEqual(stage4.warnings?.length, 1);
      assert.ok(stage4.warnings?.[0]?.includes("app:open"));
      assert.ok(stage4.warnings?.[0]?.includes("but no conformance testing script"));

      rmSync(appCfg);
      const stage5 = checkModule(app);
      assert.strictEqual(stage5.ok, true);
      assert.deepStrictEqual(stage5.warnings ?? [], []);
    });
  });
});
