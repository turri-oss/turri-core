// conformance tests of project:discover-testing-scripts
import assert from "node:assert/strict";
import test from "node:test";
import { withTempDir, writeFixture } from "./support/plain.ts";
import { assertSamePath, loadProject } from "./support/project.ts";

// conformance scenario prefer-root-runner of project:discover-testing-scripts
void test("prefer-root-runner: selects root run_unittests.sh over test_scripts/ copy", async () => {
  const { findTestScripts } = await loadProject();
  await withTempDir("project-discover-scripts-", (dir) => {
    const rootRunner = writeFixture(dir, "run_unittests.sh", "#!/bin/sh\nexit 0\n");
    writeFixture(dir, "test_scripts/run_unittests.sh", "#!/bin/sh\nexit 0\n");

    const found = findTestScripts(dir);
    assertSamePath(found.unit, rootRunner);
  });
});

// conformance scenario missing-project-runner of project:discover-testing-scripts
void test("missing-project-runner: names active project config file directly for missing unit runner and retains note on root fallback", async () => {
  const { findTestScripts } = await loadProject();
  await withTempDir("project-discover-missing-runner-", (dir) => {
    writeFixture(dir, "config.yaml", "unittests-script: test_scripts/run_unittests.sh\n");
    const expectedNote = "config.yaml names test_scripts/run_unittests.sh as the unit testing script, and there is no such file.";

    const first = findTestScripts(dir);
    assert.strictEqual(first.unit, undefined);
    assert.strictEqual(first.notes?.unit, expectedNote);

    const rootRunner = writeFixture(dir, "run_unittests.sh", "#!/bin/sh\nexit 0\n");
    const second = findTestScripts(dir);
    assertSamePath(second.unit, rootRunner);
    assert.strictEqual(second.notes?.unit, expectedNote);
  });
});
