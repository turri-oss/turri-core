// conformance tests of project:diagnose-settings
import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { withTempDir, writeFixture } from "./support/plain.ts";
import { loadProject, withEnv } from "./support/project.ts";

// conformance scenario duplicate-location of project:diagnose-settings
void test("duplicate-location: reports duplicate key line as sole problem and start of combined refusal", async () => {
  const { brokenConfig, configProblems } = await loadProject();
  await withTempDir("project-diagnose-settings-", async (dir) => {
    const turriHome = path.join(dir, "home");
    const project = path.join(dir, "proj");
    writeFixture(project, "config.turri.yaml", "review: true\nreview: false\n");

    await withEnv({ TURRI_HOME: turriHome }, () => {
      const problems = configProblems(project);
      assert.strictEqual(problems.length, 1);
      assert.strictEqual(problems[0]?.text, "config.turri.yaml, line 2: review is set twice");

      const refusal = brokenConfig(project);
      assert.ok(
        typeof refusal === "string" && refusal.startsWith("config.turri.yaml, line 2: review is set twice"),
        `Expected refusal to start with problem, got: ${String(refusal)}`,
      );
    });
  });
});
