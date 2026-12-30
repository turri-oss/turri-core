// conformance tests of project:resolve-models
import assert from "node:assert/strict";
import test from "node:test";
import { withTempDir, writeFixture } from "./support/plain.ts";
import { loadProject } from "./support/project.ts";

// conformance scenario separate-judge-thinking of project:resolve-models
void test("separate-judge-thinking: judge inherits coding id without thinking and zero role limit overrides default", async () => {
  const { formatModelChoice, projectModels, readConfigFile, roleTurnLimitMs } = await loadProject();
  await withTempDir("project-resolve-models-judge-", (dir) => {
    const file = writeFixture(
      dir,
      "config.turri.yaml",
      ["harness-model: p/h:high", "models:", "  coding: p/c:low", "  default:", "    turn-limit: 9", "  reviewer:", "    turn-limit: 0", ""].join("\n"),
    );

    const cfg = readConfigFile(file);
    const resolved = projectModels(cfg);
    assert.strictEqual(formatModelChoice(resolved.coding), "p/c:low");
    assert.strictEqual(formatModelChoice(resolved.judge), "p/c");
    assert.strictEqual(resolved.judge?.thinking, undefined);
    assert.strictEqual(roleTurnLimitMs(cfg, "reviewer"), 0);
  });
});

// conformance scenario direct-and-effective-choices of project:resolve-models
void test("direct-and-effective-choices: distinguishes direct top-level choices from effective role overrides", async () => {
  const { configuredModel, formatModelChoice, projectModels, readConfigFile, roleModel, roleTurnLimitMs } = await loadProject();
  await withTempDir("project-resolve-models-direct-", (dir) => {
    const file = writeFixture(
      dir,
      "config.turri.yaml",
      [
        "harness-model: p/h:medium",
        "coding-model: p/c:low",
        "models:",
        "  chat: custom/chat",
        "  coding: { model: custom/code, turn-limit: 180 }",
        "  reviewer: custom/reviewer:high",
        "",
      ].join("\n"),
    );

    const cfg = readConfigFile(file);
    assert.strictEqual(formatModelChoice(configuredModel(cfg, "harness-model")), "p/h:medium");
    assert.strictEqual(formatModelChoice(configuredModel(cfg, "coding-model")), "p/c:low");

    const resolved = projectModels(cfg);
    assert.strictEqual(formatModelChoice(resolved.harness), "custom/chat:medium");
    assert.strictEqual(formatModelChoice(resolved.coding), "custom/code:low");
    assert.strictEqual(roleTurnLimitMs(cfg, "coding"), 180_000);
    assert.strictEqual(formatModelChoice(roleModel(cfg, "reviewer")), "custom/reviewer:high");
  });
});
