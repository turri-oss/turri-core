// conformance tests of project:inspect-setting
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { withTempDir, writeFixture } from "./support/plain.ts";
import { loadProject, withEnv } from "./support/project.ts";

// conformance scenario separate-limit of project:inspect-setting
void test("separate-limit: reads coding role model and turn-limit separately and displays raw limit", async () => {
  const { currentValue, readSetting, shownValue } = await loadProject();
  await withTempDir("project-inspect-separate-limit-", (dir) => {
    const yaml = "models:\n  coding:\n    model: p/c\n    thinking: low\n    turn-limit: 5\n";
    writeFixture(dir, "config.turri.yaml", yaml);

    assert.strictEqual(readSetting(dir, "models.coding"), "p/c:low");
    assert.strictEqual(readSetting(dir, "models.coding.turn-limit"), 5);
    assert.strictEqual(shownValue(currentValue(yaml, "models.coding.turn-limit")), "5");
  });
});

// conformance scenario explicit-search-and-zero of project:inspect-setting
void test("explicit-search-and-zero: reads explicit false and zero per scope without inheritance", async () => {
  const { currentValue, readSetting, shownValue } = await loadProject();
  await withTempDir("project-inspect-search-zero-", async (dir) => {
    const turriHome = path.join(dir, "home");
    const project = path.join(dir, "proj");
    writeFixture(turriHome, "config.turri.yaml", "experimental:\n  memento-search: true\ncompact-at: 100000\n");
    const projYaml = "experimental:\n  memento-search: false\ncompact-at: 0\n";
    writeFixture(project, "config.turri.yaml", projYaml);
    writeFixture(project, "config.turri.app.yaml", "experimental:\n  minimal: true\n");

    await withEnv({ TURRI_HOME: turriHome }, () => {
      assert.strictEqual(readSetting(project, "experimental.memento-search", { global: true }), true);
      assert.strictEqual(readSetting(project, "compact-at", { global: true }), 100000);

      assert.strictEqual(readSetting(project, "experimental.memento-search"), false);
      assert.strictEqual(readSetting(project, "compact-at"), 0);

      assert.strictEqual(readSetting(project, "experimental.memento-search", { module: "app" }), undefined);
      assert.strictEqual(readSetting(project, "compact-at", { module: "app" }), undefined);

      assert.strictEqual(shownValue(currentValue(projYaml, "experimental.memento-search")), "false");
      assert.strictEqual(shownValue(currentValue(projYaml, "compact-at")), "0");
    });
  });
});

// conformance scenario compaction-inspection of project:inspect-setting
void test("compaction-inspection: returns undefined for empty project despite global and exact valid numbers", async () => {
  const { currentValue, readSetting } = await loadProject();
  await withTempDir("project-inspect-compaction-", async (dir) => {
    const turriHome = path.join(dir, "home");
    const project = path.join(dir, "proj");
    writeFixture(turriHome, "config.turri.yaml", "compact-at: 100000\n");
    writeFixture(project, "config.turri.yaml", "{}\n");

    await withEnv({ TURRI_HOME: turriHome }, () => {
      assert.strictEqual(currentValue("{}\n", "compact-at"), undefined);
      assert.strictEqual(readSetting(project, "compact-at"), undefined);

      for (const value of [0, 1000, 100000, 200000]) {
        const text = `compact-at: ${String(value)}\n`;
        writeFixture(project, "config.turri.yaml", text);
        assert.strictEqual(currentValue(text, "compact-at"), value);
        assert.strictEqual(readSetting(project, "compact-at"), value);
      }
    });
  });
});

// conformance scenario experiments-by-scope of project:inspect-setting
void test("experiments-by-scope: inspects minimal and agent-testing per scope and normalizes minimal-chat without editing", async () => {
  const { currentValue, readSetting, shownValue } = await loadProject();
  await withTempDir("project-inspect-exp-scope-", async (dir) => {
    const turriHome = path.join(dir, "home");
    const project = path.join(dir, "proj");
    writeFixture(turriHome, "config.turri.yaml", "experimental:\n  minimal: true\n  agent-testing: false\n");
    const projYaml = "experimental:\n  minimal-chat: false\n";
    const projFile = writeFixture(project, "config.turri.yaml", projYaml);
    writeFixture(project, "config.turri.app.yaml", "experimental:\n  agent-testing: true\n");

    await withEnv({ TURRI_HOME: turriHome }, () => {
      assert.strictEqual(readSetting(project, "experimental.minimal", { global: true }), true);
      assert.strictEqual(readSetting(project, "experimental.agent-testing", { global: true }), false);

      assert.strictEqual(readSetting(project, "experimental.minimal"), false);
      assert.strictEqual(readSetting(project, "experimental.agent-testing"), undefined);

      assert.strictEqual(readSetting(project, "experimental.minimal", { module: "app" }), undefined);
      assert.strictEqual(readSetting(project, "experimental.agent-testing", { module: "app" }), true);

      const rawMinimal = currentValue(projYaml, "experimental.minimal");
      assert.strictEqual(rawMinimal, false);
      assert.strictEqual(shownValue(rawMinimal), "false");
      assert.strictEqual(currentValue(projYaml, "experimental.minimal-chat"), undefined);
      assert.strictEqual(readFileSync(projFile, "utf8"), projYaml);
    });
  });
});

// acceptance scenario invalid-compaction-inspection of project:inspect-setting
void test("invalid-compaction-inspection: raw keeps YAML value and typed throws config-invalid naming file, key, value and accepted input", async () => {
  const { currentValue, isTurriError, readSetting } = await loadProject();
  await withTempDir("project-inspect-invalid-compact-", (dir) => {
    const cases: Array<{ yaml: string; expectedRaw: unknown; valueFragment: string }> = [
      { yaml: "1", expectedRaw: 1, valueFragment: "1" },
      { yaml: "999", expectedRaw: 999, valueFragment: "999" },
      { yaml: "-1", expectedRaw: -1, valueFragment: "-1" },
      { yaml: "1.5", expectedRaw: 1.5, valueFragment: "1.5" },
      { yaml: "1000.5", expectedRaw: 1000.5, valueFragment: "1000.5" },
      { yaml: '"0"', expectedRaw: "0", valueFragment: "0" },
      { yaml: '"1000"', expectedRaw: "1000", valueFragment: "1000" },
      { yaml: "false", expectedRaw: false, valueFragment: "false" },
      { yaml: "null", expectedRaw: null, valueFragment: "null" },
    ];

    for (const { yaml, expectedRaw, valueFragment } of cases) {
      const text = `compact-at: ${yaml}\n`;
      writeFixture(dir, "config.turri.yaml", text);
      assert.strictEqual(currentValue(text, "compact-at"), expectedRaw);

      let caught: unknown;
      try {
        readSetting(dir, "compact-at");
      } catch (err: unknown) {
        caught = err;
      }
      assert.strictEqual(isTurriError(caught, "config-invalid"), true, `Expected config-invalid for ${yaml}`);
      assert.ok(caught instanceof Error);
      assert.ok(caught.message.includes("config.turri.yaml"), `Expected filename in: ${caught.message}`);
      assert.ok(caught.message.includes("compact-at"), `Expected key in: ${caught.message}`);
      assert.ok(caught.message.includes(valueFragment), `Expected offending value in: ${caught.message}`);
      assert.ok(caught.message.includes("1000"), `Expected accepted input in: ${caught.message}`);
    }
  });
});

// acceptance scenario other-number-inspection of project:inspect-setting
void test("other-number-inspection: typed inspection of parallel-jobs returns finite fractional number", async () => {
  const { readSetting } = await loadProject();
  await withTempDir("project-inspect-other-num-", (dir) => {
    writeFixture(dir, "config.turri.yaml", "parallel-jobs: 1.5\n");
    assert.strictEqual(readSetting(dir, "parallel-jobs"), 1.5);
  });
});

// acceptance scenario quoted-search of project:inspect-setting
void test("quoted-search: rejects quoted boolean string for experimental.memento-search with config-invalid", async () => {
  const { isTurriError, readSetting } = await loadProject();
  await withTempDir("project-inspect-quoted-search-", (dir) => {
    writeFixture(dir, "config.turri.yaml", 'experimental:\n  memento-search: "false"\n');

    let caught: unknown;
    try {
      readSetting(dir, "experimental.memento-search");
    } catch (err: unknown) {
      caught = err;
    }
    assert.strictEqual(isTurriError(caught, "config-invalid"), true);
    assert.ok(caught instanceof Error);
    assert.ok(caught.message.includes("config.turri.yaml"), `Expected filename in: ${caught.message}`);
  });
});
