// conformance tests of project:settings-banner
import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { withTempDir, writeFixture } from "./support/plain.ts";
import { loadProject, withEnv } from "./support/project.ts";

// conformance scenario notice-order of project:settings-banner
void test("notice-order: returns renamed notice followed by unknown notice naming odd", async () => {
  const { configLines } = await loadProject();
  await withTempDir("project-settings-banner-", async (dir) => {
    const turriHome = path.join(dir, "home");
    const project = path.join(dir, "proj");
    writeFixture(project, "config.turri.yaml", "release-after-pulse: true\nodd: true\n");

    await withEnv({ TURRI_HOME: turriHome }, () => {
      const lines = configLines(project);
      assert.strictEqual(lines.length, 2);
      assert.strictEqual(lines[0]?.kind, "renamed");
      assert.strictEqual(lines[0]?.file, "config.turri.yaml");
      assert.strictEqual(lines[1]?.kind, "unknown");
      assert.strictEqual(lines[1]?.file, "config.turri.yaml");
      assert.ok(lines[1]?.text.includes("odd"), `Expected unknown notice to name odd, got: ${String(lines[1]?.text)}`);
    });
  });
});
