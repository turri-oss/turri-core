// conformance tests of project:switch-in-place
import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { withTempDir, writeFixture } from "./support/plain.ts";
import { assertSamePath, loadProject, withEnv } from "./support/project.ts";

// conformance scenario promote-capture of project:switch-in-place
void test("promote-capture: writes build-into matching capture-from and reports parent as active build target", async () => {
  const { openProject, readConfigFile } = await loadProject();
  await withTempDir("project-switch-in-place-", async (dir) => {
    const turriHome = path.join(dir, "home");
    const repo = path.join(dir, "repo");
    const plainDir = path.join(repo, "plain");
    writeFixture(plainDir, "config.turri.yaml", "capture-from: ..\n");

    await withEnv({ TURRI_HOME: turriHome }, async () => {
      const opened = await openProject(plainDir, { buildInto: true });
      assert.strictEqual(opened.found, "project");
      assertSamePath(opened.dir, plainDir);
      assertSamePath(opened.codebase, repo);
      assert.strictEqual(opened.buildsInto, true);

      const cfg = readConfigFile(path.join(plainDir, "config.turri.yaml"));
      assert.strictEqual(cfg.buildInto, "..");
    });
  });
});
