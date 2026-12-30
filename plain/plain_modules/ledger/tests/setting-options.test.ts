// conformance tests of project:setting-options
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { withTempDir, writeFixture } from "./support/plain.ts";
import { loadProject } from "./support/project.ts";

// conformance scenario filter-folders of project:setting-options
void test("filter-folders: filters hidden and dependency folders, includes default tests and sorts dotenv files", async () => {
  const { dotenvFiles, pathOptions } = await loadProject();
  await withTempDir("project-setting-options-", (dir) => {
    mkdirSync(path.join(dir, "src"), { recursive: true });
    mkdirSync(path.join(dir, ".tmp"), { recursive: true });
    mkdirSync(path.join(dir, "node_modules"), { recursive: true });
    writeFixture(dir, ".env.dev", "A=1\n");
    writeFixture(dir, ".env", "B=2\n");

    assert.deepStrictEqual(pathOptions(dir, "test-dir"), ["src", "tests"]);
    assert.deepStrictEqual(dotenvFiles(dir), [".env", ".env.dev"]);
  });
});
