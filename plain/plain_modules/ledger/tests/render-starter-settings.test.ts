// conformance tests of project:render-starter-settings
import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { requireDefined, withTempDir, writeFixture } from "./support/plain.ts";
import { loadProject, withEnv } from "./support/project.ts";

// conformance scenario starter-levels of project:render-starter-settings
void test("starter-levels: renders harness medium, coding low, commented judge high and 3 jobs for 7 cores", async () => {
  const { defaultParallelJobs, formatQuickStartConfig } = await loadProject();

  const yaml = formatQuickStartConfig({ harness: "p/h", coding: "p/c", strong: "p/s" });
  assert.match(yaml, /^harness-model: p\/h:medium\b/m);
  assert.match(yaml, /^coding-model: p\/c:low\b/m);
  assert.match(yaml, /^# judge-model: p\/s:high$/m);
  assert.strictEqual(defaultParallelJobs(7), 3);
});

// conformance scenario base-folder-example of project:render-starter-settings
void test("base-folder-example: renders exact consecutive commented base-folder block with no active base-folder", async () => {
  const { formatQuickStartConfig, readConfigFile } = await loadProject();
  await withTempDir("project-render-base-folder-", (dir) => {
    const yaml = formatQuickStartConfig({ harness: "p/h", coding: "p/c", strong: "p/s" });
    const expectedBlock = [
      "# Optional: a folder the code starts from - an existing codebase to build on, or files to use, such as images.",
      "# turri never writes to this folder. The ***plain can refer to it and link into it.",
      "# Before the coding agent starts, later code pulses copy new files from the same folder to unused paths.",
      "# They never overwrite existing files or restore previously copied files removed from the codebase.",
      "# Regenerate from scratch to pick up edits, deletions or a different base folder.",
      "# base-folder: existing-app",
    ];
    const lines = yaml.split("\n");
    const startIdx = lines.indexOf(expectedBlock[0] ?? "");
    assert.notStrictEqual(startIdx, -1, `Expected commented base-folder block in:\n${yaml}`);
    assert.deepStrictEqual(lines.slice(startIdx, startIdx + expectedBlock.length), expectedBlock);

    const file = writeFixture(dir, "config.turri.yaml", yaml);
    const parsed = readConfigFile(file);
    assert.strictEqual(parsed.baseFolder, undefined);
  });
});

// conformance scenario optional-experiments of project:render-starter-settings
void test("optional-experiments: renders active empty toolchains and exact commented experimental block", async () => {
  const { formatQuickStartConfig, readConfigFile } = await loadProject();
  await withTempDir("project-render-opt-exp-", (dir) => {
    const yaml = formatQuickStartConfig({ harness: "p/h", coding: "p/c", strong: "p/s" });
    const file = writeFixture(dir, "config.turri.yaml", yaml);
    const parsed = readConfigFile(file);
    assert.deepStrictEqual(parsed.toolchains, []);
    assert.strictEqual(parsed.experimental, undefined);

    const expectedBlock = [
      "# experimental:",
      "#   minimal: false",
      "#   agent-testing: false  # agents run the full suites and report bugs instead of using testing scripts",
      "#   memento-search: false  # focused task prompts and read-only searchable memento snapshots for coding and conformance agents",
    ];
    const lines = yaml.split("\n");
    const startIdx = lines.indexOf(expectedBlock[0] ?? "");
    assert.notStrictEqual(startIdx, -1, `Expected commented experimental block in:\n${yaml}`);
    assert.deepStrictEqual(lines.slice(startIdx, startIdx + expectedBlock.length), expectedBlock);

    const uncommented = expectedBlock.map((line) => line.replace(/^# /, "")).join("\n") + "\n";
    const uncommentedFile = writeFixture(dir, "uncommented.yaml", uncommented);
    assert.deepStrictEqual(readConfigFile(uncommentedFile).experimental, {
      minimal: false,
      agentTesting: false,
      mementoSearch: false,
    });
  });
});

// conformance scenario native-compaction of project:render-starter-settings
void test("native-compaction: publishes compact-at default 0 and renders one active compact-at: 0 under native explanation", async () => {
  const { formatQuickStartConfig, settingOf } = await loadProject();

  const compactSetting = requireDefined(settingOf("compact-at"), "Expected compact-at setting");
  assert.strictEqual(compactSetting.unset, "0");

  const yaml = formatQuickStartConfig({ harness: "p/h", coding: "p/c", strong: "p/s" });
  const activeLines = yaml.split("\n").filter((line) => /^compact-at:/.test(line));
  assert.deepStrictEqual(activeLines, ["compact-at: 0"]);

  const expectedPair = "# Use pi's native compaction (0), or compact earlier between turns after at least 1000 tokens of work.\ncompact-at: 0\n";
  assert.ok(yaml.includes(expectedPair), `Expected native compaction comment immediately above compact-at: 0 in:\n${yaml}`);
});

// conformance scenario global-identifiers of project:render-starter-settings
void test("global-identifiers: returns effective global harness and coding identifiers without thinking levels", async () => {
  const { globalModels } = await loadProject();
  await withTempDir("project-render-global-ids-", async (dir) => {
    const turriHome = path.join(dir, "home");
    writeFixture(
      turriHome,
      "config.turri.yaml",
      ["harness-model: p/h:high", "coding-model: p/c:low", "models:", "  chat: custom/chat", "  coding: custom/code:medium", ""].join("\n"),
    );

    await withEnv({ TURRI_HOME: turriHome }, () => {
      assert.deepStrictEqual(globalModels(), {
        harness: "custom/chat",
        coding: "custom/code",
      });
    });
  });
});
