// conformance tests of project:remember-build-place
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { requireDefined, withTempDir, writeFixture } from "./support/plain.ts";
import { assertSamePath, loadProject } from "./support/project.ts";

// conformance scenario reopen-place of project:remember-build-place
void test("reopen-place: persists chosen test folder and last module independently across reopen", async () => {
  const { buildIntoOf, chooseTests, recordTop, recordedTop } = await loadProject();
  await withTempDir("project-remember-build-place-", (dir) => {
    const appDir = path.join(dir, "app");
    const suiteDir = path.join(appDir, "suite");
    mkdirSync(suiteDir, { recursive: true });
    writeFixture(dir, "config.turri.yaml", "build-into: app\n");

    const first = requireDefined(buildIntoOf(dir), "Expected initial build-into place");
    const chosen = chooseTests(first, "suite");
    assertSamePath(chosen, suiteDir);
    assertSamePath(first.tests, suiteDir);
    assert.strictEqual(first.testsChosen, true);

    recordTop(first, "ui");

    const reopened = requireDefined(buildIntoOf(dir), "Expected reopened build-into place");
    assert.strictEqual(reopened.testsChosen, true);
    assertSamePath(reopened.tests, suiteDir);
    assert.strictEqual(recordedTop(reopened), "ui");
  });
});
