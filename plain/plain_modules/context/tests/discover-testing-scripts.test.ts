// conformance tests of project:discover-testing-scripts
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
