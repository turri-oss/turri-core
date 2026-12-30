// conformance tests of project:isolate-build-place
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { requireDefined, withTempDir, writeFixture } from "./support/plain.ts";
import { assertSamePath, loadProject } from "./support/project.ts";

// conformance scenario nested-seal of project:isolate-build-place
void test("nested-seal: closes project and state, preserves outer seal after nested release and restores read-only .git", async () => {
  const { buildIntoOf, sealOldCode, walledOff } = await loadProject();
  await withTempDir("project-isolate-build-place-", (dir) => {
    const plainDir = path.join(dir, "plain");
    const distDir = path.join(dir, "dist");
    mkdirSync(path.join(dir, ".git"), { recursive: true });
    mkdirSync(distDir, { recursive: true });
    writeFixture(plainDir, "config.turri.yaml", "build-into: ..\n");

    const place = requireDefined(buildIntoOf(plainDir), "Expected build-into place");

    const initial = walledOff([place.code]);
    assert.strictEqual(initial.closed.length, 2);
    assert.ok(
      initial.closed.some((entry) => path.basename(entry) === "plain"),
      `Expected plain/ in closed: ${JSON.stringify(initial.closed)}`,
    );
    assert.ok(
      initial.closed.some((entry) => path.basename(entry) === ".turri"),
      `Expected .turri/ in closed: ${JSON.stringify(initial.closed)}`,
    );
    assert.strictEqual(initial.readOnly.length, 1);
    assertSamePath(initial.readOnly[0], path.join(place.code, ".git"));
    assert.deepStrictEqual(initial.sealed, []);

    const releaseOuter = sealOldCode(place.code, [distDir]);
    const releaseInner = sealOldCode(place.code, []);
    try {
      releaseInner();

      const stillSealed = walledOff([place.code]);
      assert.deepStrictEqual(stillSealed.readOnly, []);
      assert.strictEqual(stillSealed.sealed.length, 2);
      assert.ok(
        stillSealed.sealed.some((entry) => path.basename(entry) === ".git"),
        `Expected .git in sealed: ${JSON.stringify(stillSealed.sealed)}`,
      );
      assert.ok(
        stillSealed.sealed.some((entry) => path.basename(entry) === "dist"),
        `Expected dist in sealed: ${JSON.stringify(stillSealed.sealed)}`,
      );
    } finally {
      releaseOuter();
    }

    const restored = walledOff([place.code]);
    assert.deepStrictEqual(restored.sealed, []);
    assert.strictEqual(restored.readOnly.length, 1);
    assertSamePath(restored.readOnly[0], path.join(place.code, ".git"));
  });
});
