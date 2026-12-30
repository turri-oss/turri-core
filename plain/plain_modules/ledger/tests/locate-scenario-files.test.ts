// conformance tests of project:locate-scenario-files
import assert from "node:assert/strict";
import test from "node:test";
import { requireDefined, withTempDir, writeFixture } from "./support/plain.ts";
import { assertSamePath, loadProject } from "./support/project.ts";

// conformance scenario scenario-owner of project:locate-scenario-files
void test("scenario-owner: lists test plain files for app.plain and identifies test file owner", async () => {
  const { moduleOfTestPlainFile, testPlainFilesOf } = await loadProject();
  await withTempDir("project-locate-scenario-files-", (dir) => {
    const app = writeFixture(dir, "app.plain", "***implementation reqs***\n- Node\n\n***functional specs***\n# open\nOpen.\n");
    const scenario = writeFixture(dir, "tests/app/open.plain", "---\nmodule: app\nfunc_id: open\n---\n***conformance tests***\n# works\nWorks.\n");

    const files = testPlainFilesOf(app);
    assert.strictEqual(files.length, 1);
    assertSamePath(files[0], scenario);

    const owner = requireDefined(moduleOfTestPlainFile(scenario), "Expected module owner");
    assert.strictEqual(owner.module, "app");
    assertSamePath(owner.plainFile, app);
  });
});
