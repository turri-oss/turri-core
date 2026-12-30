// conformance tests of project:edit-settings-text
import assert from "node:assert/strict";
import test from "node:test";
import { loadProject } from "./support/project.ts";

// conformance scenario compact-role of project:edit-settings-text
void test("compact-role: removing turn-limit compacts role to inline model:thinking string", async () => {
  const { withSetting } = await loadProject();

  const input = "models: {coding: {model: p/c, thinking: low, turn-limit: 5}}\n";
  const output = withSetting(input, "models.coding.turn-limit", undefined);
  assert.strictEqual(output, "models:\n  coding: p/c:low\n");
});

// conformance scenario unset-experiments of project:edit-settings-text
void test("unset-experiments: updates experimental block and removes block when last flag is unset", async () => {
  const { withSetting } = await loadProject();

  const step1 = withSetting("experimental: {minimal: true}\n", "experimental.agent-testing", false);
  assert.strictEqual(step1, "experimental:\n  minimal: true\n  agent-testing: false\n");

  const step2 = withSetting(step1, "experimental.minimal", undefined);
  assert.strictEqual(step2, "experimental:\n  agent-testing: false\n");

  const step3 = withSetting(step2, "experimental.agent-testing", undefined);
  assert.strictEqual(step3.trim(), "");
});

// conformance scenario preserve-two-siblings of project:edit-settings-text
void test("preserve-two-siblings: inverting and removing each experimental flag preserves both siblings", async () => {
  const { currentValue, withSetting } = await loadProject();

  const start = "experimental: {minimal: false, agent-testing: true, memento-search: false}\n";
  const initial: Record<string, boolean> = {
    "experimental.minimal": false,
    "experimental.agent-testing": true,
    "experimental.memento-search": false,
  };
  const keys = Object.keys(initial);

  for (const key of keys) {
    const inverted = withSetting(start, key, !initial[key]);
    assert.strictEqual(currentValue(inverted, key), !initial[key]);
    for (const sibling of keys) {
      if (sibling !== key) {
        assert.strictEqual(currentValue(inverted, sibling), initial[sibling]);
      }
    }

    const removed = withSetting(inverted, key, undefined);
    assert.strictEqual(currentValue(removed, key), undefined);
    for (const sibling of keys) {
      if (sibling !== key) {
        assert.strictEqual(currentValue(removed, sibling), initial[sibling]);
      }
    }
  }
});

// conformance scenario normalize-on-block-edit of project:edit-settings-text
void test("normalize-on-block-edit: rewrites legacy minimal switches into minimal or removes them on block edit", async () => {
  const { currentValue, withSetting } = await loadProject();

  const original = "experimental: {minimal-chat: false, minimal-harness: true, agent-testing: false}\n";

  const edited = withSetting(original, "experimental.agent-testing", true);
  assert.strictEqual(currentValue(edited, "experimental.minimal"), true);
  assert.strictEqual(currentValue(edited, "experimental.agent-testing"), true);
  assert.strictEqual(edited.includes("minimal-chat"), false);
  assert.strictEqual(edited.includes("minimal-harness"), false);

  const withExplicitFalse = "experimental: {minimal-chat: false, minimal-harness: true, minimal: false, agent-testing: false}\n";
  const editedExplicit = withSetting(withExplicitFalse, "experimental.agent-testing", true);
  assert.strictEqual(currentValue(editedExplicit, "experimental.minimal"), false);
  assert.strictEqual(currentValue(editedExplicit, "experimental.agent-testing"), true);
  assert.strictEqual(editedExplicit.includes("minimal-chat"), false);
  assert.strictEqual(editedExplicit.includes("minimal-harness"), false);

  const removedMinimal = withSetting(original, "experimental.minimal", undefined);
  assert.strictEqual(currentValue(removedMinimal, "experimental.minimal"), undefined);
  assert.strictEqual(currentValue(removedMinimal, "experimental.agent-testing"), false);
  assert.strictEqual(removedMinimal.includes("minimal-chat"), false);
  assert.strictEqual(removedMinimal.includes("minimal-harness"), false);
});
