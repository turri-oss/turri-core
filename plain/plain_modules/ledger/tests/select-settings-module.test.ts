// conformance tests of project:select-settings-module
import assert from "node:assert/strict";
import test from "node:test";
import { withTempDir, writeFixture } from "./support/plain.ts";
import { loadProject } from "./support/project.ts";

// conformance scenario suspend-inheritance of project:select-settings-module
void test("suspend-inheritance: lists transitive bases, selects sole configured base and honors async pin scope", async () => {
  const { baseModulesOf, configModuleFor, withConfigModule } = await loadProject();
  await withTempDir("project-select-settings-module-", async (dir) => {
    writeFixture(dir, "config.turri.yaml", "review: true\n");
    writeFixture(dir, "config.turri.root.yaml", "test-dir: checks\n");
    writeFixture(dir, "root.plain", "***implementation reqs***\n- Node\n\n***functional specs***\n# r\nR.\n");
    writeFixture(dir, "mid.plain", "---\nbase: root\n---\n***implementation reqs***\n- Node\n\n***functional specs***\n# m\nM.\n");
    const tip = writeFixture(dir, "tip.plain", "---\nbase: mid\n---\n***implementation reqs***\n- Node\n\n***functional specs***\n# t\nT.\n");

    assert.deepStrictEqual(baseModulesOf(tip), ["mid", "root"]);
    assert.strictEqual(configModuleFor(tip), "root");

    await withConfigModule(undefined, async () => {
      assert.strictEqual(configModuleFor(tip), undefined);
      await new Promise((resolve) => setTimeout(resolve, 10));
      assert.strictEqual(configModuleFor(tip), undefined);
    });

    assert.strictEqual(configModuleFor(tip), "root");
  });
});
