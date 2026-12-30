// conformance tests of project:inventory-project-files
import assert from "node:assert/strict";
import test from "node:test";
import { requireDefined, withTempDir, writeFixture } from "./support/plain.ts";
import { loadProject } from "./support/project.ts";

// conformance scenario stamp-inventory of project:inventory-project-files
void test("stamp-inventory: project stamp matches ordered filesStamp and test entry belongs to app without problem", async () => {
  const { filesStamp, projectFiles, projectFilesStamp } = await loadProject();
  await withTempDir("project-inventory-files-", (dir) => {
    const cfg = writeFixture(dir, "config.turri.yaml", "review: true\n");
    const core = writeFixture(dir, "core.plain", "***implementation reqs***\n- Node\n\n***functional specs***\n# start\nStart.\n");
    const shared = writeFixture(dir, "template/shared.plain", "***definitions***\n- :Item: an item.\n");
    const app = writeFixture(
      dir,
      "app.plain",
      "---\nimports: [shared]\nbase: core\n---\n***implementation reqs***\n- Node\n\n***functional specs***\n# open\nOpen :Item:.\n",
    );
    const testFile = writeFixture(dir, "tests/app/open.plain", "---\nmodule: app\nfunc_id: open\n---\n***conformance tests***\n# works\nWorks.\n");

    const inventory = projectFiles(dir);
    assert.strictEqual(inventory.testPlainFiles.length, 1);
    const entry = requireDefined(inventory.testPlainFiles[0], "Expected test plain file entry");
    assert.strictEqual(entry.module, "app");
    assert.strictEqual(entry.problem, undefined);

    const expectedStamp = filesStamp([cfg, app, core, shared, testFile]);
    assert.strictEqual(projectFilesStamp(inventory), expectedStamp);
  });
});
