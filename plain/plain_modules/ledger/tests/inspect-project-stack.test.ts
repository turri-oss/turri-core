// conformance tests of project:inspect-project-stack
import assert from "node:assert/strict";
import test from "node:test";
import { requireDefined, withTempDir, writeFixture } from "./support/plain.ts";
import { loadProject } from "./support/project.ts";

// conformance scenario older-go of project:inspect-project-stack
void test("older-go: sync and async stack reports identify outdated Go 1.24.3 when Go 1.25 is required", async () => {
  const { stackOnMachine, stackOnMachineAsync } = await loadProject();
  await withTempDir("project-inspect-stack-", async (dir) => {
    writeFixture(dir, "tidy.plain", "***implementation reqs***\n- Use Go 1.25.\n\n***functional specs***\n# run\nRun.\n");

    const syncReport = stackOnMachine(
      dir,
      (cmd) => cmd === "go",
      () => true,
      (toolchain) => (toolchain === "Go" ? "1.24.3" : undefined),
    );
    const asyncReport = await stackOnMachineAsync(
      dir,
      (cmd) => cmd === "go",
      async () => true,
      async (toolchain) => (toolchain === "Go" ? "1.24.3" : undefined),
    );

    for (const report of [syncReport, asyncReport]) {
      assert.strictEqual(report.length, 1);
      const mod = requireDefined(report[0], "Expected tidy module report");
      assert.strictEqual(mod.module, "tidy");
      assert.deepStrictEqual(mod.missing, []);
      assert.strictEqual(mod.older.length, 1);
      assert.strictEqual(mod.older[0]?.toolchain, "Go");
      assert.strictEqual(mod.older[0]?.version, "1.25");
      assert.strictEqual(mod.older[0]?.found, "1.24.3");
    }
  });
});
