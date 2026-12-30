// conformance tests of project:read-settings-file
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { withTempDir, writeFixture } from "./support/plain.ts";
import { loadProject } from "./support/project.ts";

// conformance scenario independent-read of project:read-settings-file
void test("independent-read: rounds turn_limit, trims toolchains and isolates returned arrays", async () => {
  const { readConfigFile } = await loadProject();
  await withTempDir("project-read-independent-", (dir) => {
    const file = writeFixture(dir, "config.turri.yaml", "turn_limit: 2.6\ntoolchains: [' sdk ', 9]\n");

    const first = readConfigFile(file);
    assert.strictEqual(first.turnLimit, 3);
    assert.deepStrictEqual(first.toolchains, ["sdk"]);

    first.toolchains?.push("extra");

    const second = readConfigFile(file);
    assert.deepStrictEqual(second.toolchains, ["sdk"]);
  });
});

// conformance scenario empty-toolchains of project:read-settings-file
void test("empty-toolchains: preserves explicit empty toolchains list distinct from absence", async () => {
  const { readConfigFile } = await loadProject();
  await withTempDir("project-read-empty-toolchains-", (dir) => {
    const emptyList = writeFixture(dir, "empty.yaml", "toolchains: []\n");
    const filteredList = writeFixture(dir, "filtered.yaml", "toolchains: [' ', 9]\n");
    const absent = writeFixture(dir, "absent.yaml", "{}\n");

    assert.deepStrictEqual(readConfigFile(emptyList).toolchains, []);
    assert.deepStrictEqual(readConfigFile(filteredList).toolchains, []);
    assert.strictEqual(readConfigFile(absent).toolchains, undefined);
  });
});

// conformance scenario optional-experiments of project:read-settings-file
void test("optional-experiments: returns undefined for empty experimental and exact single boolean flag", async () => {
  const { readConfigFile } = await loadProject();
  await withTempDir("project-read-opt-exp-", (dir) => {
    assert.strictEqual(readConfigFile(writeFixture(dir, "a.yaml", "{}\n")).experimental, undefined);
    assert.strictEqual(readConfigFile(writeFixture(dir, "b.yaml", "experimental: {}\n")).experimental, undefined);

    const cases: Array<{ yamlKey: string; prop: "minimal" | "agentTesting" | "mementoSearch" }> = [
      { yamlKey: "minimal", prop: "minimal" },
      { yamlKey: "agent-testing", prop: "agentTesting" },
      { yamlKey: "memento-search", prop: "mementoSearch" },
    ];
    for (const { yamlKey, prop } of cases) {
      for (const value of [true, false]) {
        const file = writeFixture(dir, `${yamlKey}-${String(value)}.yaml`, `experimental:\n  ${yamlKey}: ${String(value)}\n`);
        assert.deepStrictEqual(readConfigFile(file).experimental, { [prop]: value });
      }
    }
  });
});

// conformance scenario independent-experiments of project:read-settings-file
void test("independent-experiments: preserves all four combinations of minimal and agent-testing", async () => {
  const { readConfigFile } = await loadProject();
  await withTempDir("project-read-indep-exp-", (dir) => {
    const pairs: Array<[boolean, boolean]> = [
      [false, false],
      [false, true],
      [true, false],
      [true, true],
    ];
    for (const [minimal, agentTesting] of pairs) {
      const file = writeFixture(
        dir,
        `pair-${String(minimal)}-${String(agentTesting)}.yaml`,
        `experimental:\n  minimal: ${String(minimal)}\n  agent-testing: ${String(agentTesting)}\n`,
      );
      assert.deepStrictEqual(readConfigFile(file).experimental, { minimal, agentTesting });
    }
  });
});

// conformance scenario three-experiments of project:read-settings-file
void test("three-experiments: preserves all eight combinations of the three experimental flags", async () => {
  const { readConfigFile } = await loadProject();
  await withTempDir("project-read-three-exp-", (dir) => {
    for (const minimal of [false, true]) {
      for (const agentTesting of [false, true]) {
        for (const mementoSearch of [false, true]) {
          const file = writeFixture(
            dir,
            `tri-${String(minimal)}-${String(agentTesting)}-${String(mementoSearch)}.yaml`,
            `experimental:\n  minimal: ${String(minimal)}\n  agent-testing: ${String(agentTesting)}\n  memento-search: ${String(mementoSearch)}\n`,
          );
          assert.deepStrictEqual(readConfigFile(file).experimental, {
            minimal,
            agentTesting,
            mementoSearch,
          });
        }
      }
    }
  });
});

// conformance scenario compaction-values of project:read-settings-file
void test("compaction-values: empty mapping gives undefined and valid compact-at numbers read unchanged", async () => {
  const { readConfigFile } = await loadProject();
  await withTempDir("project-read-compaction-", (dir) => {
    assert.strictEqual(readConfigFile(writeFixture(dir, "empty.yaml", "{}\n")).compactAt, undefined);
    for (const value of [0, 1000, 100000, 200000]) {
      const file = writeFixture(dir, `c-${String(value)}.yaml`, `compact-at: ${String(value)}\n`);
      assert.strictEqual(readConfigFile(file).compactAt, value);
    }
  });
});

// conformance scenario previous-minimal-switches of project:read-settings-file
void test("previous-minimal-switches: normalizes minimal-chat and minimal-harness without modifying file", async () => {
  const { readConfigFile } = await loadProject();
  await withTempDir("project-read-prev-minimal-", (dir) => {
    for (const key of ["minimal-chat", "minimal-harness"]) {
      for (const val of [true, false]) {
        const file = writeFixture(dir, `${key}-${String(val)}.yaml`, `experimental:\n  ${key}: ${String(val)}\n`);
        assert.deepStrictEqual(readConfigFile(file).experimental, { minimal: val });
      }
    }

    const bothPairs: Array<[boolean, boolean, boolean]> = [
      [false, false, false],
      [true, false, true],
      [false, true, true],
      [true, true, true],
    ];
    for (const [chat, harness, expected] of bothPairs) {
      const file = writeFixture(
        dir,
        `both-${String(chat)}-${String(harness)}.yaml`,
        `experimental:\n  minimal-chat: ${String(chat)}\n  minimal-harness: ${String(harness)}\n`,
      );
      assert.deepStrictEqual(readConfigFile(file).experimental, { minimal: expected });
    }

    const explicitContent = "experimental:\n  minimal-chat: true\n  minimal-harness: true\n  minimal: false\n  agent-testing: true\n";
    const explicitFile = writeFixture(dir, "explicit.yaml", explicitContent);
    assert.deepStrictEqual(readConfigFile(explicitFile).experimental, {
      minimal: false,
      agentTesting: true,
    });
    assert.strictEqual(readFileSync(explicitFile, "utf8"), explicitContent);

    const withSearchContent = `${explicitContent}  memento-search: true\n`;
    const withSearchFile = writeFixture(dir, "with-search.yaml", withSearchContent);
    assert.deepStrictEqual(readConfigFile(withSearchFile).experimental, {
      minimal: false,
      agentTesting: true,
      mementoSearch: true,
    });
    assert.strictEqual(readFileSync(withSearchFile, "utf8"), withSearchContent);
  });
});

// acceptance scenario nonboolean-search of project:read-settings-file
void test("nonboolean-search: ignores non-boolean memento-search values alone and alongside valid flags", async () => {
  const { readConfigFile } = await loadProject();
  await withTempDir("project-read-nonbool-search-", (dir) => {
    const rawValues = ['"true"', '"false"', "1", "0", "null", "[]", "{}"];
    for (const [i, raw] of rawValues.entries()) {
      const alone = writeFixture(dir, `alone-${String(i)}.yaml`, `experimental:\n  memento-search: ${raw}\n`);
      assert.strictEqual(readConfigFile(alone).experimental, undefined);

      const mixed = writeFixture(dir, `mixed-${String(i)}.yaml`, `experimental:\n  minimal: false\n  agent-testing: true\n  memento-search: ${raw}\n`);
      assert.deepStrictEqual(readConfigFile(mixed).experimental, {
        minimal: false,
        agentTesting: true,
      });
    }
  });
});

// acceptance scenario invalid-compaction of project:read-settings-file
void test("invalid-compaction: ignores out-of-range, non-integer and non-numeric compact-at values", async () => {
  const { readConfigFile } = await loadProject();
  await withTempDir("project-read-invalid-compact-", (dir) => {
    const rawValues = ["1", "999", "-1", "1.5", "1000.5", '"0"', '"1000"', "false"];
    for (const [i, raw] of rawValues.entries()) {
      const file = writeFixture(dir, `bad-${String(i)}.yaml`, `compact-at: ${raw}\n`);
      assert.strictEqual(readConfigFile(file).compactAt, undefined);
    }
  });
});
