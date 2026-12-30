// conformance tests of project:discover-project
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { withTempDir, writeFixture } from "./support/plain.ts";
import { assertSamePath, loadProject } from "./support/project.ts";

// conformance scenario preview-capture of project:discover-project
void test("preview-capture: proposes setup without creating plain/ and later discovers plain/ from src/ as built-into", async () => {
  const { projectPlaceFor } = await loadProject();
  await withTempDir("project-discover-preview-", (dir) => {
    const srcDir = path.join(dir, "src");
    mkdirSync(srcDir, { recursive: true });

    const preview = projectPlaceFor(dir);
    assert.strictEqual(preview.found, "set-up");
    assertSamePath(preview.dir, path.join(dir, "plain"));
    assertSamePath(preview.codebase, dir);
    assert.strictEqual(preview.buildsInto, false);
    assert.strictEqual(existsSync(path.join(dir, "plain")), false);

    writeFixture(dir, "plain/config.turri.yaml", "capture-from: ..\n");

    const fromSrc = projectPlaceFor(srcDir);
    assert.strictEqual(fromSrc.found, "built-into");
    assertSamePath(fromSrc.dir, path.join(dir, "plain"));
    assertSamePath(fromSrc.codebase, dir);
    assert.strictEqual(fromSrc.buildsInto, false);
  });
});

// conformance scenario legacy-name-alone of project:discover-project
void test("legacy-name-alone: legacy config.yaml alone proposes set-up in plain/ without modifying files", async () => {
  const { projectPlaceFor } = await loadProject();
  await withTempDir("project-discover-legacy-alone-", (dir) => {
    const content = "port: 4000\napp: custom\n";
    const cfgPath = writeFixture(dir, "config.yaml", content);

    const preview = projectPlaceFor(dir);
    assert.strictEqual(preview.found, "set-up");
    assertSamePath(preview.dir, path.join(dir, "plain"));
    assertSamePath(preview.codebase, dir);
    assert.strictEqual(preview.buildsInto, false);

    assert.deepStrictEqual(readdirSync(dir), ["config.yaml"]);
    assert.strictEqual(readFileSync(cfgPath, "utf8"), content);
  });
});

// conformance scenario legacy-project-with-memento of project:discover-project
void test("legacy-project-with-memento: direct memento identifies legacy project at start without creating files", async () => {
  const { projectPlaceFor } = await loadProject();
  await withTempDir("project-discover-legacy-memento-", (dir) => {
    writeFixture(dir, "config.yaml", "capture-from: src\n");
    writeFixture(dir, "app.plain", "***implementation reqs***\n- Node\n\n***functional specs***\n# s\nS.\n");

    const preview = projectPlaceFor(dir);
    assert.strictEqual(preview.found, "project");
    assertSamePath(preview.dir, dir);
    assertSamePath(preview.codebase, path.join(dir, "src"));
    assert.strictEqual(preview.buildsInto, false);

    assert.strictEqual(existsSync(path.join(dir, "plain")), false);
    assert.strictEqual(existsSync(path.join(dir, "config.turri.yaml")), false);
  });
});
