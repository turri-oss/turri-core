// conformance tests of project:layer-settings
import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { withTempDir, writeFixture } from "./support/plain.ts";
import { assertSamePath, loadProject, withEnv } from "./support/project.ts";

// conformance scenario combine-grants of project:layer-settings
void test("combine-grants: accumulates toolchains, resists module debug override and resolves test-dir under project", async () => {
  const { configForPlainFile, readProjectConfig, testDirOf } = await loadProject();
  await withTempDir("project-layer-grants-", async (dir) => {
    const turriHome = path.join(dir, "home");
    const project = path.join(dir, "proj");
    writeFixture(turriHome, "config.turri.yaml", "toolchains:\n  - a\n");
    writeFixture(project, "config.turri.yaml", "toolchains:\n  - a\n  - b\ndebug: false\n");
    writeFixture(project, "config.turri.app.yaml", "toolchains:\n  - c\ndebug: true\ntest-dir: checks\n");
    const appPlain = writeFixture(project, "app.plain", "***implementation reqs***\n- Node\n\n***functional specs***\n# s\nS.\n");

    await withEnv({ TURRI_HOME: turriHome }, () => {
      const cfg = readProjectConfig(project, "app");
      assert.deepStrictEqual(cfg.toolchains, ["a", "b", "c"]);
      assert.strictEqual(cfg.debug, false);
      assert.strictEqual(configForPlainFile(appPlain).testDir, "checks");
      assertSamePath(testDirOf(appPlain), path.join(project, "checks"));
    });
  });
});

// conformance scenario empty-grants of project:layer-settings
void test("empty-grants: keeps explicit empty toolchains list and accumulates across layers", async () => {
  const { readProjectConfig } = await loadProject();
  await withTempDir("project-layer-empty-grants-", async (dir) => {
    const turriHome = path.join(dir, "home");
    const project = path.join(dir, "proj");
    writeFixture(project, "config.turri.yaml", "toolchains: []\n");

    await withEnv({ TURRI_HOME: turriHome }, () => {
      assert.deepStrictEqual(readProjectConfig(project).toolchains, []);
      assert.deepStrictEqual(readProjectConfig(project, "app").toolchains, []);

      writeFixture(turriHome, "config.turri.yaml", "toolchains:\n  - sdk\n");
      writeFixture(project, "config.turri.app.yaml", "toolchains: []\n");
      assert.deepStrictEqual(readProjectConfig(project).toolchains, ["sdk"]);
      assert.deepStrictEqual(readProjectConfig(project, "app").toolchains, ["sdk"]);

      writeFixture(project, "config.turri.app.yaml", "toolchains:\n  - sdk\n  - tools\n");
      assert.deepStrictEqual(readProjectConfig(project, "app").toolchains, ["sdk", "tools"]);
    });
  });
});

// conformance scenario default-experiments of project:layer-settings
void test("default-experiments: defaults all experimental flags off and keeps minimal independent of agent testing", async () => {
  const { agentTestingFor, configForPlainFile } = await loadProject();
  await withTempDir("project-layer-default-exp-", async (dir) => {
    const turriHome = path.join(dir, "home");
    const project = path.join(dir, "proj");
    writeFixture(project, "config.turri.yaml", "{}\n");
    const appPlain = writeFixture(project, "app.plain", "***implementation reqs***\n- Node\n\n***functional specs***\n# s\nS.\n");

    await withEnv({ TURRI_HOME: turriHome }, () => {
      assert.strictEqual(configForPlainFile(appPlain).experimental, undefined);
      assert.strictEqual(agentTestingFor(appPlain), false);

      writeFixture(project, "config.turri.yaml", "experimental:\n  minimal: true\n");
      assert.deepStrictEqual(configForPlainFile(appPlain).experimental, { minimal: true });
      assert.strictEqual(agentTestingFor(appPlain), false);
    });
  });
});

// conformance scenario inherited-experiments of project:layer-settings
void test("inherited-experiments: inherits each experimental flag independently through global, project and base chain", async () => {
  const { agentTestingFor, configForPlainFile, readProjectConfig } = await loadProject();
  await withTempDir("project-layer-inherited-exp-", async (dir) => {
    const turriHome = path.join(dir, "home");
    const project = path.join(dir, "proj");
    writeFixture(turriHome, "config.turri.yaml", "experimental:\n  minimal: true\n  agent-testing: true\n");
    writeFixture(project, "config.turri.yaml", "experimental:\n  minimal: false\n");
    writeFixture(project, "config.turri.root.yaml", "experimental:\n  agent-testing: false\n");
    const rootPlain = writeFixture(project, "root.plain", "***implementation reqs***\n- Node\n\n***functional specs***\n# r\nR.\n");
    writeFixture(project, "mid.plain", "---\nbase: root\n---\n***implementation reqs***\n- Node\n\n***functional specs***\n# m\nM.\n");
    const tipPlain = writeFixture(project, "tip.plain", "---\nbase: mid\n---\n***implementation reqs***\n- Node\n\n***functional specs***\n# t\nT.\n");

    await withEnv({ TURRI_HOME: turriHome }, () => {
      assert.deepStrictEqual(readProjectConfig(project).experimental, { minimal: false, agentTesting: true });

      assert.deepStrictEqual(configForPlainFile(rootPlain).experimental, { minimal: false, agentTesting: false });
      assert.strictEqual(agentTestingFor(rootPlain), false);
      assert.deepStrictEqual(configForPlainFile(tipPlain).experimental, { minimal: false, agentTesting: false });
      assert.strictEqual(agentTestingFor(tipPlain), false);

      writeFixture(project, "config.turri.tip.yaml", "experimental:\n  minimal: true\n");
      assert.deepStrictEqual(configForPlainFile(tipPlain).experimental, { minimal: true, agentTesting: true });
      assert.strictEqual(agentTestingFor(tipPlain), true);
      assert.deepStrictEqual(configForPlainFile(rootPlain).experimental, { minimal: false, agentTesting: false });
    });
  });
});

// conformance scenario search-alone of project:layer-settings
void test("search-alone: keeps memento-search independent of pulse-mode, review, mutation-testing and conformance-tests", async () => {
  const { agentTestingFor, configForPlainFile } = await loadProject();
  await withTempDir("project-layer-search-alone-", async (dir) => {
    const turriHome = path.join(dir, "home");
    const project = path.join(dir, "proj");
    const appPlain = writeFixture(project, "app.plain", "***implementation reqs***\n- Node\n\n***functional specs***\n# s\nS.\n");

    await withEnv({ TURRI_HOME: turriHome }, () => {
      for (const mode of ["auto", "module"] as const) {
        writeFixture(project, "config.turri.yaml", `pulse-mode: ${mode}\nexperimental:\n  memento-search: true\n`);
        const initial = configForPlainFile(appPlain);
        assert.strictEqual(initial.pulseMode, mode);
        assert.deepStrictEqual(initial.experimental, { mementoSearch: true });
        assert.strictEqual(agentTestingFor(appPlain), false);

        for (const flag of [false, true]) {
          writeFixture(
            project,
            "config.turri.yaml",
            [
              `pulse-mode: ${mode}`,
              `review: ${String(flag)}`,
              `mutation-testing: ${String(flag)}`,
              `conformance-tests: ${String(flag)}`,
              "experimental:",
              "  memento-search: true",
              "",
            ].join("\n"),
          );
          const next = configForPlainFile(appPlain);
          assert.strictEqual(next.pulseMode, mode);
          assert.deepStrictEqual(next.experimental, { mementoSearch: true });
          assert.strictEqual(agentTestingFor(appPlain), false);
        }
      }
    });
  });
});

// conformance scenario search-across-layers of project:layer-settings
void test("search-across-layers: layers memento-search across global, project, module and session overrides", async () => {
  const { readProjectConfig, setConfigOverrides } = await loadProject();
  await withTempDir("project-layer-search-layers-", async (dir) => {
    const turriHome = path.join(dir, "home");
    const project = path.join(dir, "proj");
    writeFixture(turriHome, "config.turri.yaml", "experimental:\n  memento-search: true\n");
    writeFixture(project, "config.turri.yaml", "experimental:\n  minimal: true\n");
    writeFixture(project, "config.turri.app.yaml", "experimental:\n  agent-testing: true\n");

    await withEnv({ TURRI_HOME: turriHome }, () => {
      try {
        assert.deepStrictEqual(readProjectConfig(project, "app").experimental, {
          minimal: true,
          agentTesting: true,
          mementoSearch: true,
        });

        writeFixture(project, "config.turri.yaml", "experimental:\n  minimal: true\n  memento-search: false\n");
        assert.deepStrictEqual(readProjectConfig(project, "app").experimental, {
          minimal: true,
          agentTesting: true,
          mementoSearch: false,
        });

        writeFixture(project, "config.turri.app.yaml", "experimental:\n  agent-testing: true\n  memento-search: true\n");
        assert.deepStrictEqual(readProjectConfig(project, "app").experimental, {
          minimal: true,
          agentTesting: true,
          mementoSearch: true,
        });

        setConfigOverrides(project, { experimental: { mementoSearch: false } });
        assert.deepStrictEqual(readProjectConfig(project, "app").experimental, {
          minimal: true,
          agentTesting: true,
          mementoSearch: false,
        });

        setConfigOverrides(project, {});
        assert.deepStrictEqual(readProjectConfig(project, "app").experimental, {
          minimal: true,
          agentTesting: true,
          mementoSearch: true,
        });
      } finally {
        setConfigOverrides(project, {});
      }
    });
  });
});

// conformance scenario project-compaction of project:layer-settings
void test("project-compaction: project compact-at overrides global including zero and resists module overrides", async () => {
  const { readProjectConfig } = await loadProject();
  await withTempDir("project-layer-compaction-", async (dir) => {
    const turriHome = path.join(dir, "home");
    const project = path.join(dir, "proj");
    writeFixture(project, "config.turri.yaml", "{}\n");

    await withEnv({ TURRI_HOME: turriHome }, () => {
      assert.strictEqual(readProjectConfig(project).compactAt, undefined);
      assert.strictEqual(readProjectConfig(project, "app").compactAt, undefined);

      writeFixture(turriHome, "config.turri.yaml", "compact-at: 100000\n");
      writeFixture(project, "config.turri.app.yaml", "compact-at: 200000\n");
      assert.strictEqual(readProjectConfig(project).compactAt, 100000);
      assert.strictEqual(readProjectConfig(project, "app").compactAt, 100000);

      writeFixture(project, "config.turri.yaml", "compact-at: 0\n");
      assert.strictEqual(readProjectConfig(project).compactAt, 0);
      assert.strictEqual(readProjectConfig(project, "app").compactAt, 0);

      writeFixture(project, "config.turri.yaml", "{}\n");
      assert.strictEqual(readProjectConfig(project).compactAt, 100000);
      assert.strictEqual(readProjectConfig(project, "app").compactAt, 100000);

      writeFixture(project, "config.turri.yaml", "compact-at: 1000\n");
      assert.strictEqual(readProjectConfig(project).compactAt, 1000);
      assert.strictEqual(readProjectConfig(project, "app").compactAt, 1000);
    });
  });
});

// conformance scenario session-experiments of project:layer-settings
void test("session-experiments: overlays and drops session experimental flags independently over project and module", async () => {
  const { agentTestingFor, dropConfigOverride, readProjectConfig, setConfigOverrides } = await loadProject();
  await withTempDir("project-layer-session-exp-", async (dir) => {
    const turriHome = path.join(dir, "home");
    const project = path.join(dir, "proj");
    writeFixture(project, "config.turri.yaml", "experimental:\n  minimal: true\n");
    writeFixture(project, "config.turri.app.yaml", "experimental:\n  agent-testing: true\n");
    const appPlain = writeFixture(project, "app.plain", "***implementation reqs***\n- Node\n\n***functional specs***\n# s\nS.\n");

    await withEnv({ TURRI_HOME: turriHome }, () => {
      try {
        setConfigOverrides(project, { experimental: { minimal: false } });
        assert.deepStrictEqual(readProjectConfig(project, "app").experimental, { minimal: false, agentTesting: true });

        setConfigOverrides(project, { experimental: { agentTesting: false } });
        assert.deepStrictEqual(readProjectConfig(project, "app").experimental, { minimal: true, agentTesting: false });
        assert.strictEqual(agentTestingFor(appPlain), false);

        setConfigOverrides(project, { experimental: { minimal: false, agentTesting: false } });
        assert.deepStrictEqual(readProjectConfig(project, "app").experimental, { minimal: false, agentTesting: false });

        dropConfigOverride(project, "experimental", "agentTesting");
        assert.deepStrictEqual(readProjectConfig(project, "app").experimental, { minimal: false, agentTesting: true });
        assert.strictEqual(agentTestingFor(appPlain), true);

        dropConfigOverride(project, "experimental", "minimal");
        assert.deepStrictEqual(readProjectConfig(project, "app").experimental, { minimal: true, agentTesting: true });
      } finally {
        setConfigOverrides(project, {});
      }
    });
  });
});
