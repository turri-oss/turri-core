// conformance tests of project:trace-importers
import assert from "node:assert/strict";
import test from "node:test";
import { withTempDir, writeFixture } from "./support/plain.ts";
import { assertSamePath, loadProject } from "./support/project.ts";

// conformance scenario find-consumer of project:trace-importers
void test("find-consumer: identifies template/shared.plain as import and returns only app.plain as consumer", async () => {
  const { importingModules, isImportModule } = await loadProject();
  await withTempDir("project-trace-importers-", (dir) => {
    const shared = writeFixture(dir, "template/shared.plain", "***definitions***\n- :Item: an item.\n");
    const app = writeFixture(
      dir,
      "app.plain",
      "---\nimports: [shared]\n---\n***implementation reqs***\n- Node\n\n***functional specs***\n# open\nOpen :Item:.\n",
    );
    writeFixture(dir, "other.plain", "***implementation reqs***\n- Node\n\n***functional specs***\n# run\nRun.\n");

    assert.strictEqual(isImportModule(shared), true);
    assert.strictEqual(isImportModule(app), false);

    const consumers = importingModules(shared);
    assert.strictEqual(consumers.length, 1);
    assertSamePath(consumers[0], app);
  });
});
