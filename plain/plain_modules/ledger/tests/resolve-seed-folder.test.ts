// conformance tests of project:resolve-seed-folder
import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { requireDefined, withTempDir, writeFixture } from "./support/plain.ts";
import { assertSamePath, loadProject } from "./support/project.ts";

// conformance scenario relative-seed of project:resolve-seed-folder
void test("relative-seed: returns configured seed name and project-relative absolute path even before folder exists", async () => {
  const { baseFolderOf } = await loadProject();
  await withTempDir("project-resolve-seed-folder-", (dir) => {
    writeFixture(dir, "config.turri.yaml", "base-folder: seed\n");
    const apiPlain = writeFixture(dir, "api.plain", "***implementation reqs***\n- Node\n\n***functional specs***\n# s\nS.\n");

    const seed = requireDefined(baseFolderOf(apiPlain), "Expected baseFolderOf result");
    assert.strictEqual(seed.named, "seed");
    assertSamePath(seed.path, path.join(dir, "seed"));
  });
});
