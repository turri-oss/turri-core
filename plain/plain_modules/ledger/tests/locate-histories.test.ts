// conformance tests of project:locate-histories
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { requireDefined, withTempDir, writeFixture } from "./support/plain.ts";
import { loadProject } from "./support/project.ts";

// conformance scenario two-histories of project:locate-histories
void test("two-histories: returns code then record histories with trees, excludes and HEAD^{tree} for target", async () => {
  const { buildIntoOf, chooseTests, historiesOf, historyOf, treeAt } = await loadProject();
  await withTempDir("project-locate-histories-", (dir) => {
    const plainDir = path.join(dir, "plain");
    const suiteDir = path.join(dir, "suite");
    mkdirSync(suiteDir, { recursive: true });
    writeFixture(plainDir, "config.turri.yaml", "build-into: ..\n");

    const place = requireDefined(buildIntoOf(plainDir), "Expected build-into place");
    chooseTests(place, "suite");

    const histories = historiesOf(place.tests);
    assert.strictEqual(histories.length, 2);

    const codeHistory = requireDefined(histories[0], "Expected code history");
    const recordHistory = requireDefined(histories[1], "Expected record history");

    assert.strictEqual(treeAt(codeHistory, "HEAD"), "HEAD:suite");
    assert.strictEqual(treeAt(recordHistory, "HEAD"), "HEAD:tests");
    assert.ok(codeHistory.excludes.includes("/.git/"), `Expected /.git/ exclude in ${JSON.stringify(codeHistory.excludes)}`);
    assert.ok(codeHistory.excludes.includes("/plain/"), `Expected /plain/ exclude in ${JSON.stringify(codeHistory.excludes)}`);

    const targetHistory = historyOf(place.code);
    assert.strictEqual(treeAt(targetHistory, "HEAD"), "HEAD^{tree}");
  });
});
