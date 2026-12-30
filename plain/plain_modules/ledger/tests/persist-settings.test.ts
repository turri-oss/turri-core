// conformance tests of project:persist-settings
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { withTempDir, writeFixture } from "./support/plain.ts";
import { loadProject, withEnv } from "./support/project.ts";

// conformance scenario isolated-writes of project:persist-settings
void test("isolated-writes: writes global and module settings independently while leaving project text empty", async () => {
  const { readConfigText, readGlobalConfigText, readModuleConfigText, writeGlobalSetting, writeSetting } = await loadProject();
  await withTempDir("project-persist-isolated-", async (dir) => {
    const turriHome = path.join(dir, "home");
    const project = path.join(dir, "proj");
    writeFixture(project, "app.plain", "***implementation reqs***\n- Node\n\n***functional specs***\n# s\nS.\n");

    await withEnv({ TURRI_HOME: turriHome }, () => {
      const globalWritten = writeGlobalSetting("review", true);
      assert.strictEqual(globalWritten, "review: true\n");
      assert.strictEqual(readGlobalConfigText(), "review: true\n");

      const modWritten = writeSetting(project, "review", false, "app");
      assert.strictEqual(modWritten, "review: false\n");
      assert.strictEqual(readModuleConfigText(project, "app"), "review: false\n");

      assert.strictEqual(readConfigText(project), "");
    });
  });
});

// conformance scenario save-empty-toolchains of project:persist-settings
void test("save-empty-toolchains: persists empty toolchains list and removes it cleanly", async () => {
  const { readConfigFile, readSetting, writeSetting } = await loadProject();
  await withTempDir("project-persist-toolchains-", async (dir) => {
    const turriHome = path.join(dir, "home");
    const project = path.join(dir, "proj");
    writeFixture(project, "app.plain", "***implementation reqs***\n- Node\n\n***functional specs***\n# s\nS.\n");

    await withEnv({ TURRI_HOME: turriHome }, () => {
      const written = writeSetting(project, "toolchains", []);
      assert.strictEqual(written, "toolchains: []\n");
      assert.strictEqual(readFileSync(path.join(project, "config.turri.yaml"), "utf8"), "toolchains: []\n");
      assert.deepStrictEqual(readSetting(project, "toolchains"), []);
      assert.deepStrictEqual(readConfigFile(path.join(project, "config.turri.yaml")).toolchains, []);

      writeSetting(project, "toolchains", undefined);
      assert.strictEqual(readSetting(project, "toolchains"), undefined);
      assert.strictEqual(readConfigFile(path.join(project, "config.turri.yaml")).toolchains, undefined);
    });
  });
});

// conformance scenario save-experimental-block of project:persist-settings
void test("save-experimental-block: preserves legacy switches on unrelated write, normalizes on block write and removes cleanly", async () => {
  const { readConfigFile, readProjectConfig, writeSetting } = await loadProject();
  await withTempDir("project-persist-exp-block-", async (dir) => {
    const turriHome = path.join(dir, "home");
    const project = path.join(dir, "proj");
    const initial = "experimental: {minimal-harness: false, minimal-chat: true}\n";
    const cfgPath = writeFixture(project, "config.turri.yaml", initial);

    await withEnv({ TURRI_HOME: turriHome }, () => {
      assert.deepStrictEqual(readProjectConfig(project).experimental, { minimal: true });
      assert.strictEqual(readFileSync(cfgPath, "utf8"), initial);

      writeSetting(project, "review", false);
      const afterReview = readFileSync(cfgPath, "utf8");
      assert.ok(afterReview.includes("experimental: {minimal-harness: false, minimal-chat: true}"));

      const afterAgent = writeSetting(project, "experimental.agent-testing", false);
      assert.strictEqual(afterAgent.includes("minimal-harness"), false);
      assert.strictEqual(afterAgent.includes("minimal-chat"), false);
      assert.deepStrictEqual(readConfigFile(cfgPath).experimental, { minimal: true, agentTesting: false });
      assert.strictEqual(readConfigFile(cfgPath).review, false);

      writeSetting(project, "experimental.minimal", undefined);
      assert.deepStrictEqual(readConfigFile(cfgPath).experimental, { agentTesting: false });
      assert.strictEqual(readConfigFile(cfgPath).review, false);

      writeSetting(project, "experimental.agent-testing", undefined);
      assert.strictEqual(readConfigFile(cfgPath).experimental, undefined);
      assert.strictEqual(readConfigFile(cfgPath).review, false);
    });
  });
});

// conformance scenario search-inheritance of project:persist-settings
void test("search-inheritance: saves project memento-search override and restores global on unset", async () => {
  const { readConfigFile, readProjectConfig, writeGlobalSetting, writeSetting } = await loadProject();
  await withTempDir("project-persist-search-inherit-", async (dir) => {
    const turriHome = path.join(dir, "home");
    const project = path.join(dir, "proj");
    const cfgPath = writeFixture(project, "config.turri.yaml", "experimental:\n  minimal: true\n  agent-testing: false\n");

    await withEnv({ TURRI_HOME: turriHome }, () => {
      writeGlobalSetting("experimental.memento-search", true);
      const written = writeSetting(project, "experimental.memento-search", false);
      assert.ok(written.includes("memento-search: false"));
      assert.deepStrictEqual(readProjectConfig(project).experimental, {
        minimal: true,
        agentTesting: false,
        mementoSearch: false,
      });

      writeSetting(project, "experimental.memento-search", undefined);
      assert.deepStrictEqual(readProjectConfig(project).experimental, {
        minimal: true,
        agentTesting: false,
        mementoSearch: true,
      });
      assert.deepStrictEqual(readConfigFile(cfgPath).experimental, {
        minimal: true,
        agentTesting: false,
      });
    });
  });
});

// conformance scenario project-search-release of project:persist-settings
void test("project-search-release: file writes keep session overrides until caller drops the specific flag", async () => {
  const { configOverrides, dropConfigOverride, readConfigFile, readProjectConfig, setConfigOverrides, writeSetting } = await loadProject();
  await withTempDir("project-persist-search-release-", async (dir) => {
    const turriHome = path.join(dir, "home");
    const project = path.join(dir, "proj");
    writeFixture(project, "config.turri.yaml", "");

    await withEnv({ TURRI_HOME: turriHome }, () => {
      try {
        setConfigOverrides(project, {
          experimental: { minimal: true, agentTesting: true, mementoSearch: true },
        });

        writeSetting(project, "experimental.memento-search", false, "app");
        assert.deepStrictEqual(readConfigFile(path.join(project, "config.turri.app.yaml")).experimental, {
          mementoSearch: false,
        });
        assert.deepStrictEqual(readProjectConfig(project, "app").experimental, {
          minimal: true,
          agentTesting: true,
          mementoSearch: true,
        });

        writeSetting(project, "experimental.memento-search", false);
        assert.deepStrictEqual(configOverrides(project).experimental, {
          minimal: true,
          agentTesting: true,
          mementoSearch: true,
        });

        dropConfigOverride(project, "experimental", "mementoSearch");
        assert.deepStrictEqual(configOverrides(project).experimental, {
          minimal: true,
          agentTesting: true,
        });
        assert.deepStrictEqual(readProjectConfig(project).experimental, {
          minimal: true,
          agentTesting: true,
          mementoSearch: false,
        });
        assert.deepStrictEqual(readProjectConfig(project, "app").experimental, {
          minimal: true,
          agentTesting: true,
          mementoSearch: false,
        });
        assert.deepStrictEqual(readConfigFile(path.join(project, "config.turri.yaml")).experimental, {
          mementoSearch: false,
        });
        assert.deepStrictEqual(readConfigFile(path.join(project, "config.turri.app.yaml")).experimental, {
          mementoSearch: false,
        });
      } finally {
        setConfigOverrides(project, {});
      }
    });
  });
});

// conformance scenario module-edit-keeps-session of project:persist-settings
void test("module-edit-keeps-session: saving module and project flags leaves session intact until explicit drop", async () => {
  const { configOverrides, dropConfigOverride, readProjectConfig, readSetting, setConfigOverrides, writeSetting } = await loadProject();
  await withTempDir("project-persist-mod-session-", async (dir) => {
    const turriHome = path.join(dir, "home");
    const project = path.join(dir, "proj");
    writeFixture(project, "config.turri.yaml", "");

    await withEnv({ TURRI_HOME: turriHome }, () => {
      try {
        setConfigOverrides(project, {
          experimental: { minimal: true, agentTesting: true },
        });

        writeSetting(project, "experimental.minimal", false, "app");
        writeSetting(project, "experimental.agent-testing", false, "app");
        assert.strictEqual(readSetting(project, "experimental.minimal", { module: "app" }), false);
        assert.strictEqual(readSetting(project, "experimental.agent-testing", { module: "app" }), false);
        assert.deepStrictEqual(configOverrides(project).experimental, { minimal: true, agentTesting: true });
        assert.deepStrictEqual(readProjectConfig(project, "app").experimental, { minimal: true, agentTesting: true });

        writeSetting(project, "experimental.minimal", false);
        assert.deepStrictEqual(configOverrides(project).experimental, { minimal: true, agentTesting: true });

        dropConfigOverride(project, "experimental", "minimal");
        assert.deepStrictEqual(readProjectConfig(project, "app").experimental, { minimal: false, agentTesting: true });
        assert.strictEqual(readSetting(project, "experimental.minimal", { module: "app" }), false);
        assert.strictEqual(readSetting(project, "experimental.agent-testing", { module: "app" }), false);
      } finally {
        setConfigOverrides(project, {});
      }
    });
  });
});
