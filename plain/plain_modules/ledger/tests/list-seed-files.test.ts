// conformance tests of project:list-seed-files
import assert from "node:assert/strict";
import test from "node:test";
import { withTempDir, writeFixture } from "./support/plain.ts";
import { loadProject } from "./support/project.ts";

// conformance scenario plain-seed of project:list-seed-files
void test("plain-seed: lists sorted relative seed files sync and async, omitting notes and node_modules", async () => {
  const { baseFiles, baseFilesAsync } = await loadProject();
  await withTempDir("project-list-seed-files-", async (dir) => {
    writeFixture(dir, "z", "z\n");
    writeFixture(dir, "a/b", "ab\n");
    writeFixture(dir, ".turri-notes.md", "notes\n");
    writeFixture(dir, "node_modules/x", "dep\n");

    assert.deepStrictEqual(baseFiles(dir), ["a/b", "z"]);
    assert.deepStrictEqual(await baseFilesAsync(dir), ["a/b", "z"]);
  });
});
