// conformance tests of project:check-build-place
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { withTempDir, writeFixture } from "./support/plain.ts";
import { loadProject } from "./support/project.ts";

// conformance scenario shared-source of project:check-build-place
void test("shared-source: suppresses seed folder conflict when build-into and capture-from resolve to the same folder", async () => {
  const { buildIntoProblem, buildsIntoCapturedCodebase } = await loadProject();
  await withTempDir("project-check-build-place-", (dir) => {
    mkdirSync(path.join(dir, "app"), { recursive: true });
    writeFixture(dir, "config.turri.yaml", "build-into: app\ncapture-from: ./app\nbase-folder: base\n");

    assert.strictEqual(buildsIntoCapturedCodebase(dir), true);
    assert.strictEqual(buildIntoProblem(dir), undefined);
  });
});
