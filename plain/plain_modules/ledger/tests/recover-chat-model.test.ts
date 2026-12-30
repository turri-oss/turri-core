// conformance tests of project:recover-chat-model
import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { withTempDir, writeFixture } from "./support/plain.ts";
import { loadProject, withEnv } from "./support/project.ts";

// conformance scenario recover-distinct-key of project:recover-chat-model
void test("recover-distinct-key: recovers unambiguous harness-model alongside duplicate-key problem", async () => {
  const { chatHarnessModel } = await loadProject();
  await withTempDir("project-recover-chat-model-", async (dir) => {
    const turriHome = path.join(dir, "home");
    const project = path.join(dir, "proj");
    writeFixture(project, "config.turri.yaml", "harness-model: p/h:high\nreview: true\nreview: false\n");

    await withEnv({ TURRI_HOME: turriHome }, () => {
      const recovered = chatHarnessModel(project);
      assert.strictEqual(recovered.modelId, "p/h:high");
      assert.strictEqual(recovered.problem, "config.turri.yaml, line 3: review is set twice");
    });
  });
});
