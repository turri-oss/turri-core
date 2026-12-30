// conformance tests of project:register-build-place
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { requireDefined, withTempDir, writeFixture } from "./support/plain.ts";
import { assertSamePath, loadProject } from "./support/project.ts";

// conformance scenario external-target of project:register-build-place
void test("external-target: registers app/ target, maps app/src to project and puts records and provisional tests in state", async () => {
  const { buildIntoOf, placeContaining, recordDirOf, testsDirOf } = await loadProject();
  await withTempDir("project-register-build-place-", (dir) => {
    const appDir = path.join(dir, "app");
    const appSrc = path.join(appDir, "src");
    mkdirSync(appSrc, { recursive: true });
    writeFixture(dir, "config.turri.yaml", "build-into: app\n");

    const place = requireDefined(buildIntoOf(dir), "Expected build-into place");
    assertSamePath(place.code, appDir);
    assertSamePath(place.project, dir);
    assertSamePath(place.state, path.join(dir, ".turri", "build-into"));
    assertSamePath(place.tests, path.join(dir, ".turri", "build-into", "tests"));
    assert.strictEqual(place.testsChosen, false);

    const containing = requireDefined(placeContaining(appSrc), "Expected placeContaining for app/src");
    assertSamePath(containing.project, dir);

    assertSamePath(recordDirOf(place.code), path.join(dir, ".turri", "build-into", "code"));
    assertSamePath(testsDirOf(place.code), path.join(dir, ".turri", "build-into", "tests"));
  });
});
