// conformance tests of project:write-starter-settings
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { withTempDir, writeFixture } from "./support/plain.ts";
import { loadProject, withEnv } from "./support/project.ts";

// conformance scenario fresh-native-settings of project:write-starter-settings
void test("fresh-native-settings: writes native compact-at 0 and commented memento-search for project and global", async () => {
  const { readConfigFile, writeQuickStartConfig } = await loadProject();
  await withTempDir("project-write-starter-fresh-", async (dir) => {
    const turriHome = path.join(dir, "home");
    const project = path.join(dir, "proj");
    writeFixture(project, ".keep", "");

    await withEnv({ TURRI_HOME: turriHome }, () => {
      const models = { harness: "p/h", coding: "p/c", strong: "p/s" };
      const projRes = writeQuickStartConfig(project, models, {});
      const globRes = writeQuickStartConfig(project, models, { global: true });

      for (const filePath of [projRes.path, globRes.path]) {
        const text = readFileSync(filePath, "utf8");
        const activeCompact = text.split("\n").filter((line) => /^compact-at:/.test(line));
        assert.deepStrictEqual(activeCompact, ["compact-at: 0"]);
        assert.ok(text.includes("native compaction"), `Expected native compaction explanation in ${filePath}`);
        assert.ok(
          text.includes("#   memento-search: false") && text.includes("focused task prompts") && text.includes("read-only searchable memento snapshots"),
          `Expected commented memento-search example in ${filePath}`,
        );
        const cfg = readConfigFile(filePath);
        assert.strictEqual(cfg.compactAt, 0);
        assert.strictEqual(cfg.experimental, undefined);
      }
    });
  });
});

// conformance scenario keep-explicit-settings of project:write-starter-settings
void test("keep-explicit-settings: carries explicit compact-at and experimental flags from config.yaml and preserves on reuse", async () => {
  const { readConfigFile, writeQuickStartConfig } = await loadProject();
  await withTempDir("project-write-starter-keep-", (dir) => {
    writeFixture(dir, "config.yaml", "compact-at: 100000\nexperimental:\n  minimal: false\n  agent-testing: true\n  memento-search: true\n");

    const models = { harness: "p/h", coding: "p/c", strong: "p/s" };
    const first = writeQuickStartConfig(dir, models, {});
    assert.strictEqual(first.existing, false);

    const text = readFileSync(first.path, "utf8");
    const activeCompact = text.split("\n").filter((line) => /^compact-at:/.test(line));
    assert.deepStrictEqual(activeCompact, ["compact-at: 100000"]);

    const parsed = readConfigFile(first.path);
    assert.strictEqual(parsed.compactAt, 100000);
    assert.deepStrictEqual(parsed.experimental, {
      minimal: false,
      agentTesting: true,
      mementoSearch: true,
    });

    const reused = writeQuickStartConfig(dir, models, {});
    assert.strictEqual(reused.existing, true);
    const parsedReused = readConfigFile(reused.path);
    assert.strictEqual(parsedReused.compactAt, 100000);
    assert.deepStrictEqual(parsedReused.experimental, {
      minimal: false,
      agentTesting: true,
      mementoSearch: true,
    });
  });
});

// conformance scenario carry-shared of project:write-starter-settings
void test("carry-shared: carries recognized underscore settings and reports skipped unknown keys", async () => {
  const { readConfigFile, writeQuickStartConfig } = await loadProject();
  await withTempDir("project-write-starter-carry-", (dir) => {
    writeFixture(dir, "config.yaml", "test_dir: checks\nodd: 7\n");

    const res = writeQuickStartConfig(dir, { harness: "p/h", coding: "p/c", strong: "p/s" }, {});
    assert.strictEqual(res.existing, false);
    assert.deepStrictEqual(res.shared.carried, [["test-dir", "checks"]]);
    assert.deepStrictEqual(res.shared.left, ["odd"]);
    assert.strictEqual(readConfigFile(res.path).testDir, "checks");
  });
});

// conformance scenario legacy-script-order of project:write-starter-settings
void test("legacy-script-order: preserves source order for carried scripts and skipped keys without touching config.yaml", async () => {
  const { formatModelChoice, readConfigFile, writeQuickStartConfig } = await loadProject();
  await withTempDir("project-write-starter-script-order-", (dir) => {
    const legacyYaml = [
      "template_dir: template",
      "prepare-environment-script: test_scripts/prepare_environment_java.sh",
      "unittests-script: test_scripts/run_unittests.sh",
      "conformance-tests-script: test_scripts/run_conformance_tests.sh",
      "verbose: true",
      "api: https://api.example.com",
      "coding-model: somebody/else",
      "",
    ].join("\n");
    const legacyPath = writeFixture(dir, "config.yaml", legacyYaml);

    const res = writeQuickStartConfig(dir, { harness: "p/h", coding: "p/c", strong: "p/s" }, {});
    assert.strictEqual(readFileSync(legacyPath, "utf8"), legacyYaml);
    assert.strictEqual(res.existing, false);
    assert.strictEqual(path.basename(res.path), "config.turri.yaml");
    assert.deepStrictEqual(res.shared.carried, [
      ["prepare-environment-script", "test_scripts/prepare_environment_java.sh"],
      ["unittests-script", "test_scripts/run_unittests.sh"],
      ["conformance-tests-script", "test_scripts/run_conformance_tests.sh"],
    ]);
    assert.deepStrictEqual(res.shared.left, ["template_dir", "verbose", "api"]);

    const writtenText = readFileSync(res.path, "utf8");
    for (const [key, val] of [
      ["prepare-environment-script", "test_scripts/prepare_environment_java.sh"],
      ["unittests-script", "test_scripts/run_unittests.sh"],
      ["conformance-tests-script", "test_scripts/run_conformance_tests.sh"],
    ] as const) {
      const lines = writtenText.split("\n");
      const activeMatches = lines.filter((line) => line.startsWith(`${key}:`));
      assert.deepStrictEqual(activeMatches, [`${key}: ${val}`]);
      const commentIdx = lines.findIndex((line) => line.startsWith(`# ${key}:`));
      const activeIdx = lines.indexOf(`${key}: ${val}`);
      assert.ok(commentIdx !== -1 && activeIdx > commentIdx, `Expected ${key} below its commented example`);
    }

    assert.strictEqual(writtenText.includes("somebody/else"), false);
    assert.strictEqual(writtenText.includes("template_dir"), false);
    assert.strictEqual(writtenText.includes("verbose:"), false);
    assert.strictEqual(writtenText.includes("api.example.com"), false);

    const cfg = readConfigFile(res.path);
    assert.strictEqual(cfg.prepareEnvironmentScript, "test_scripts/prepare_environment_java.sh");
    assert.strictEqual(cfg.unittestsScript, "test_scripts/run_unittests.sh");
    assert.strictEqual(cfg.conformanceTestsScript, "test_scripts/run_conformance_tests.sh");
    assert.strictEqual(formatModelChoice(cfg.codingModel), "p/c:low");
  });
});

// conformance scenario inherit-global-pair of project:write-starter-settings
void test("inherit-global-pair: defers top-level models to global config with exact comments and preserves empty toolchains", async () => {
  const { formatModelChoice, projectModels, readProjectConfig, shownGlobalConfigFile, writeQuickStartConfig } = await loadProject();
  await withTempDir("project-write-starter-global-pair-", async (dir) => {
    const turriHome = path.join(dir, "home");
    const project = path.join(dir, "proj");
    writeFixture(turriHome, "config.turri.yaml", "harness-model: anthropic/claude-opus-5-5:high\ncoding-model: anthropic/claude-haiku-5-5:low\n");
    writeFixture(project, ".keep", "");

    await withEnv({ TURRI_HOME: turriHome }, () => {
      const res = writeQuickStartConfig(
        project,
        { harness: "anthropic/claude-opus-5-5", coding: "anthropic/claude-haiku-5-5", strong: "anthropic/claude-opus-5-5" },
        { modelsFromGlobal: true, buildInto: ".." },
      );
      assert.strictEqual(res.fromGlobal, true);

      const text = readFileSync(res.path, "utf8");
      const lines = text.split("\n");
      assert.strictEqual(
        lines.some((line) => /^harness-model:/.test(line)),
        false,
      );
      assert.strictEqual(
        lines.some((line) => /^coding-model:/.test(line)),
        false,
      );

      const shownGlobal = shownGlobalConfigFile();
      assert.ok(
        lines.includes(`# harness-model: your global ${shownGlobal}'s - set it here to override it for this project`),
        `Missing harness-model global comment in:\n${text}`,
      );
      assert.ok(
        lines.includes(`# coding-model: your global ${shownGlobal}'s - set it here to override it for this project`),
        `Missing coding-model global comment in:\n${text}`,
      );

      const layered = readProjectConfig(project);
      const resolved = projectModels(layered);
      assert.strictEqual(formatModelChoice(resolved.harness), "anthropic/claude-opus-5-5:high");
      assert.strictEqual(formatModelChoice(resolved.coding), "anthropic/claude-haiku-5-5:low");
      assert.deepStrictEqual(layered.toolchains, []);
    });
  });
});

// conformance scenario reuse-global-pair of project:write-starter-settings
void test("reuse-global-pair: reuses file with global inheritance, removes active top-level models and follows global updates", async () => {
  const { formatModelChoice, projectModels, readConfigFile, readProjectConfig, shownGlobalConfigFile, writeQuickStartConfig } = await loadProject();
  await withTempDir("project-write-starter-reuse-global-", async (dir) => {
    const turriHome = path.join(dir, "home");
    const project = path.join(dir, "proj");
    writeFixture(turriHome, "config.turri.yaml", "harness-model: p/h:high\ncoding-model: p/c:low\n");
    writeFixture(project, "config.turri.yaml", "harness-model: old/h:medium\ncoding-model: old/c:high\nreview: true\n");

    await withEnv({ TURRI_HOME: turriHome }, () => {
      const res = writeQuickStartConfig(project, { harness: "p/h", coding: "p/c", strong: "p/h" }, { modelsFromGlobal: true });
      assert.strictEqual(res.existing, true);
      assert.strictEqual(res.fromGlobal, true);

      const text = readFileSync(res.path, "utf8");
      const lines = text.split("\n");
      assert.ok(lines.includes("review: true"), `Expected review: true in:\n${text}`);
      assert.strictEqual(
        lines.some((line) => /^harness-model:/.test(line)),
        false,
      );
      assert.strictEqual(
        lines.some((line) => /^coding-model:/.test(line)),
        false,
      );

      const shownGlobal = shownGlobalConfigFile();
      assert.ok(
        lines.includes(`# harness-model: your global ${shownGlobal}'s - set it here to override it for this project`),
        `Missing harness-model global comment in:\n${text}`,
      );
      assert.ok(
        lines.includes(`# coding-model: your global ${shownGlobal}'s - set it here to override it for this project`),
        `Missing coding-model global comment in:\n${text}`,
      );

      const direct = readConfigFile(res.path);
      assert.strictEqual(direct.review, true);
      assert.strictEqual(direct.harnessModel, undefined);
      assert.strictEqual(direct.codingModel, undefined);

      const layered = readProjectConfig(project);
      const resolved = projectModels(layered);
      assert.strictEqual(formatModelChoice(resolved.harness), "p/h:high");
      assert.strictEqual(formatModelChoice(resolved.coding), "p/c:low");
      assert.strictEqual(layered.review, true);

      writeFixture(turriHome, "config.turri.yaml", "harness-model: new/h:low\ncoding-model: new/c:medium\n");
      const updated = readProjectConfig(project);
      const updatedResolved = projectModels(updated);
      assert.strictEqual(formatModelChoice(updatedResolved.harness), "new/h:low");
      assert.strictEqual(formatModelChoice(updatedResolved.coding), "new/c:medium");
      assert.strictEqual(updated.review, true);
    });
  });
});

// conformance scenario replace-bedrock-roles of project:write-starter-settings
void test("replace-bedrock-roles: reuses file, replaces active chat and coding roles with thinking levels and preserves reviewer", async () => {
  const { configFileProblem, formatModelChoice, readConfigFile, writeQuickStartConfig } = await loadProject();
  await withTempDir("project-write-starter-bedrock-", (dir) => {
    const input = [
      "models:",
      "  capture: { turn-limit: 280 }",
      "#   default: custom/default",
      "",
      "  chat: custom/chat",
      "  coding: { model: custom/code, turn-limit: 180 }",
      "  reviewer: custom/reviewer:high",
      "",
    ].join("\n");
    writeFixture(dir, "config.turri.yaml", input);

    const res = writeQuickStartConfig(
      dir,
      {
        harness: "amazon-bedrock/eu.anthropic.claude-opus-5-5",
        strong: "amazon-bedrock/eu.anthropic.claude-opus-5-5",
        coding: "amazon-bedrock/eu.anthropic.claude-haiku-5-5",
      },
      {},
    );
    assert.strictEqual(res.existing, true);
    assert.strictEqual(configFileProblem(res.path), undefined);

    const text = readFileSync(res.path, "utf8");
    const lines = text.split("\n");
    assert.strictEqual(lines.filter((line) => /^  chat:/.test(line)).length, 1);
    assert.strictEqual(lines.filter((line) => /^  coding:/.test(line)).length, 1);
    assert.strictEqual(lines.filter((line) => /^  reviewer:/.test(line)).length, 1);

    const cfg = readConfigFile(res.path);
    const models = cfg.models ?? {};
    assert.deepStrictEqual(Object.keys(models).sort(), ["chat", "coding", "reviewer"]);
    assert.strictEqual(formatModelChoice(models.chat), "amazon-bedrock/eu.anthropic.claude-opus-5-5:medium");
    assert.strictEqual(formatModelChoice(models.coding), "amazon-bedrock/eu.anthropic.claude-haiku-5-5:low");
    assert.strictEqual(models.coding?.turnLimit, 180);
    assert.strictEqual(formatModelChoice(models.reviewer), "custom/reviewer:high");
  });
});

// conformance scenario replace-explicit-thinking of project:write-starter-settings
void test("replace-explicit-thinking: replaces top-level block and active roles while preserving unrelated settings", async () => {
  const { formatModelChoice, readConfigFile, writeQuickStartConfig } = await loadProject();
  await withTempDir("project-write-starter-thinking-", (dir) => {
    const input = [
      "module: app.plain",
      "mutation-testing: false",
      "harness-model:",
      "  model: old/one",
      "  thinking: high",
      "models:",
      "  chat: old/chat:low",
      "  coding: old/code:high",
      "",
    ].join("\n");
    writeFixture(dir, "config.turri.yaml", input);

    const res = writeQuickStartConfig(
      dir,
      {
        harness: "openai/gpt-6-astra",
        strong: "openai/gpt-6-astra",
        coding: "openai/gpt-6-luna",
      },
      {},
    );
    assert.strictEqual(res.existing, true);

    const cfg = readConfigFile(res.path);
    assert.strictEqual(cfg.module, "app.plain");
    assert.strictEqual(cfg.mutationTesting, false);
    assert.strictEqual(formatModelChoice(cfg.harnessModel), "openai/gpt-6-astra:medium");
    assert.strictEqual(formatModelChoice(cfg.codingModel), "openai/gpt-6-luna:low");
    assert.strictEqual(formatModelChoice(cfg.models?.chat), "openai/gpt-6-astra:medium");
    assert.strictEqual(formatModelChoice(cfg.models?.coding), "openai/gpt-6-luna:low");
  });
});
