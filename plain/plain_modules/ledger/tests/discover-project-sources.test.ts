// conformance tests of project:discover-project-sources
import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { withTempDir, writeFixture } from "./support/plain.ts";
import { assertSamePath, loadProject } from "./support/project.ts";

// conformance scenario split-sources of project:discover-project-sources
void test("split-sources: separates root modules from imported templates and excludes test files", async () => {
  const { projectPlainFiles, projectSources } = await loadProject();
  await withTempDir("project-discover-sources-", (dir) => {
    const core = writeFixture(dir, "core.plain", "***implementation reqs***\n- Node\n\n***functional specs***\n# start\nStart.\n");
    const shared = writeFixture(dir, "template/shared.plain", "***definitions***\n- :Item: an item.\n");
    const app = writeFixture(
      dir,
      "app.plain",
      "---\nimports: [shared]\n---\n***implementation reqs***\n- Node\n\n***functional specs***\n# open\nOpen :Item:.\n",
    );
    writeFixture(dir, "tests/app/open.plain", "---\nmodule: app\nfunc_id: open\n---\n***conformance tests***\n# works\nWorks.\n");

    const sources = projectSources(dir);
    assert.strictEqual(sources.modules.length, 2);
    assertSamePath(sources.modules[0], app);
    assertSamePath(sources.modules[1], core);
    assert.strictEqual(sources.imports.length, 1);
    assertSamePath(sources.imports[0], shared);

    const plainFiles = projectPlainFiles(dir);
    assert.strictEqual(plainFiles.length, 2);
    assertSamePath(plainFiles[0], path.resolve(app));
    assertSamePath(plainFiles[1], path.resolve(core));
  });
});
