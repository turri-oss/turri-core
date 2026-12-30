// conformance tests of project:migrate-settings
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { withTempDir, writeFixture } from "./support/plain.ts";
import { loadProject } from "./support/project.ts";

// conformance scenario preserve-legacy of project:migrate-settings
void test("preserve-legacy: copies legacy files on write, renames launch switch and leaves originals intact", async () => {
  const { writeSetting } = await loadProject();
  await withTempDir("project-migrate-settings-", (dir) => {
    const legacyProject = "release-after-pulse: false # old\n";
    const legacyMod = "debug: true\n";
    writeFixture(dir, "config.yaml", legacyProject);
    writeFixture(dir, "config.z.yaml", legacyMod);

    writeSetting(dir, "review", true);

    assert.strictEqual(readFileSync(path.join(dir, "config.yaml"), "utf8"), legacyProject);
    assert.strictEqual(readFileSync(path.join(dir, "config.z.yaml"), "utf8"), legacyMod);

    const newProject = readFileSync(path.join(dir, "config.turri.yaml"), "utf8");
    assert.ok(newProject.startsWith("launch-after-pulse: false # old\n"), `Expected new project file to start with renamed key, got:\n${newProject}`);
    assert.match(newProject, /^review:\s*true$/m);

    const newMod = readFileSync(path.join(dir, "config.turri.z.yaml"), "utf8");
    assert.ok(newMod.includes("debug: true"), `Expected new module file to contain debug: true, got:\n${newMod}`);
  });
});
