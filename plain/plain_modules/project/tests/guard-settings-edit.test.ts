// conformance tests of project:guard-settings-edit
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import test from "node:test";
import { withTempDir, writeFixture } from "./support/plain.ts";
import { loadProject } from "./support/project.ts";

// conformance scenario restore-mapping of project:guard-settings-edit
void test("restore-mapping: guard matches proposal refusal and restores original file text", async () => {
  const { configEditGuard, configWriteRefusal } = await loadProject();
  await withTempDir("project-guard-settings-edit-", (dir) => {
    const original = "review: true\n";
    const file = writeFixture(dir, "config.turri.yaml", original);

    const expectedRefusal = configWriteRefusal(file, "[]\n", original);
    assert.strictEqual(typeof expectedRefusal, "string");

    const checkAfterEdit = configEditGuard(file);
    writeFileSync(file, "[]\n", "utf8");
    const actualRefusal = checkAfterEdit();

    assert.strictEqual(actualRefusal, expectedRefusal);
    assert.strictEqual(readFileSync(file, "utf8"), original);
  });
});
