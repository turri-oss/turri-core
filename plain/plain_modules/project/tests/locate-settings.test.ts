// conformance tests of project:locate-settings
import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { withTempDir, writeFixture } from "./support/plain.ts";
import { loadProject } from "./support/project.ts";

// conformance scenario switch-family of project:locate-settings
void test("switch-family: current config name displaces all legacy names in inventory", async () => {
  const { configFilesOf, moduleConfigsOf, usesLegacyConfig } = await loadProject();
  await withTempDir("project-locate-settings-", (dir) => {
    writeFixture(dir, "config.yaml", "review: true\n");
    writeFixture(dir, "config.z.yaml", "debug: true\n");

    assert.strictEqual(usesLegacyConfig(dir), true);
    assert.deepStrictEqual(moduleConfigsOf(dir), ["z"]);
    assert.deepStrictEqual(configFilesOf(dir), [path.resolve(dir, "config.yaml"), path.resolve(dir, "config.z.yaml")]);

    const currentMod = writeFixture(dir, "config.turri.b.yaml", "review: false\n");

    assert.strictEqual(usesLegacyConfig(dir), false);
    assert.deepStrictEqual(moduleConfigsOf(dir), ["b"]);
    assert.deepStrictEqual(configFilesOf(dir), [path.resolve(currentMod)]);
  });
});
