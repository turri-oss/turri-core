// conformance tests of project:prepare-scratch
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { withTempDir, writeFixture } from "./support/plain.ts";
import { assertSamePath, loadProject } from "./support/project.ts";

// conformance scenario working-directories of project:prepare-scratch
void test("working-directories: creates sessions and skill dirs without overwriting custom ignore and creates module scratch with ignore", async () => {
  const { ensureInModulesScratch, modulesRoot, modulesScratchDir, sessionsDir, skillRunDir } = await loadProject();
  await withTempDir("project-prepare-scratch-", (dir) => {
    writeFixture(dir, "config.turri.yaml", "review: true\n");
    const customIgnore = writeFixture(dir, ".turri/.gitignore", "logs/\n");

    const sessions = sessionsDir(dir);
    assertSamePath(sessions, path.join(dir, ".turri", "sessions"));
    assert.strictEqual(existsSync(sessions), true);

    const skillDir = skillRunDir(dir, "lint");
    assertSamePath(skillDir, path.join(dir, ".turri", "runs", "lint"));
    assert.strictEqual(existsSync(skillDir), true);
    assert.strictEqual(readFileSync(customIgnore, "utf8"), "logs/\n");

    const modRoot = modulesRoot(dir);
    const targetTmp = path.join(modulesScratchDir(modRoot), "tmp");
    const modTmp = ensureInModulesScratch(modRoot, targetTmp);
    assertSamePath(modTmp, path.join(dir, "plain_modules", ".turri", "tmp"));
    assert.strictEqual(existsSync(modTmp), true);
    assert.strictEqual(existsSync(path.join(dir, "plain_modules", ".turri", ".gitignore")), true);
  });
});
