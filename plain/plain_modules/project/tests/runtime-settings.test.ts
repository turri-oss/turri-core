// conformance tests of project:runtime-settings
import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { withTempDir, writeFixture } from "./support/plain.ts";
import { loadProject, withEnv } from "./support/project.ts";

// conformance scenario environment-first of project:runtime-settings
void test("environment-first: environment overrides command timeout and debug while returning effective skill model", async () => {
  const { commandTimeoutMs, debugMode, skillModel } = await loadProject();
  await withTempDir("project-runtime-settings-", async (dir) => {
    const turriHome = path.join(dir, "home");
    const project = path.join(dir, "proj");
    writeFixture(project, "config.turri.yaml", "harness-model: p/h:high\ncommand-timeout: 20\ndebug: true\n");

    await withEnv({ TURRI_HOME: turriHome, TURRI_COMMAND_TIMEOUT: "1.5", TURRI_DEBUG: "False" }, () => {
      assert.strictEqual(commandTimeoutMs(project), 1500);
      assert.strictEqual(debugMode(project), false);
      assert.strictEqual(skillModel(project), "p/h:high");
    });
  });
});
