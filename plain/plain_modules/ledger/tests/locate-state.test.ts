// conformance tests of project:locate-state
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { withTempDir, writeFixture } from "./support/plain.ts";
import { assertSamePath, loadProject } from "./support/project.ts";

// conformance scenario merge-state of project:locate-state
void test("merge-state: moves non-colliding entries to ancestor .turri and keeps original state when build-into collides", async () => {
  const { turriDirOf } = await loadProject();
  await withTempDir("project-locate-state-merge-", (dir) => {
    const plainDir = path.join(dir, "plain");
    writeFixture(plainDir, "config.turri.yaml", "build-into: ..\n");
    writeFixture(plainDir, ".turri/log", "moved-log\n");
    writeFixture(plainDir, ".turri/build-into/plain-marker", "plain\n");
    writeFixture(dir, ".turri/build-into/parent-marker", "parent\n");

    const resolved = turriDirOf(plainDir);
    assertSamePath(resolved, path.join(plainDir, ".turri"));

    assert.strictEqual(existsSync(path.join(plainDir, ".turri", "log")), false);
    assert.strictEqual(readFileSync(path.join(dir, ".turri", "log"), "utf8"), "moved-log\n");
    assert.strictEqual(readFileSync(path.join(plainDir, ".turri", "build-into", "plain-marker"), "utf8"), "plain\n");
    assert.strictEqual(readFileSync(path.join(dir, ".turri", "build-into", "parent-marker"), "utf8"), "parent\n");
  });
});

// conformance scenario explicit-project-state of project:locate-state
void test("explicit-project-state: resolves each explicit project to its own .turri and relocates strict-ancestor build-into", async () => {
  const { turriDirOf } = await loadProject();
  await withTempDir("project-locate-state-explicit-", (dir) => {
    const projA = path.join(dir, "A");
    const projB = path.join(dir, "B");
    const childA = path.join(projA, "child");
    const codeDir = path.join(dir, "code");
    const codePlain = path.join(codeDir, "plain");

    writeFixture(projA, "config.turri.yaml", "review: true\n");
    writeFixture(projB, "config.turri.yaml", "review: true\n");
    writeFixture(childA, "config.turri.yaml", "review: true\n");
    writeFixture(codePlain, "config.turri.yaml", "build-into: ..\n");

    assertSamePath(turriDirOf(projA), path.join(projA, ".turri"));
    assertSamePath(turriDirOf(projB), path.join(projB, ".turri"));
    assertSamePath(turriDirOf(childA), path.join(childA, ".turri"));
    assertSamePath(turriDirOf(codePlain), path.join(codeDir, ".turri"));
  });
});
