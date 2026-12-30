// conformance tests of project:parse-setting-input
import assert from "node:assert/strict";
import test from "node:test";
import { requireDefined } from "./support/plain.ts";
import { loadProject } from "./support/project.ts";

// conformance scenario known-tag of project:parse-setting-input
void test("known-tag: accepts known model identifier with non-thinking colon tag", async () => {
  const { parseValue, settingOf } = await loadProject();

  const codingModel = requireDefined(settingOf("coding-model"), "Expected coding-model setting");
  const parsed = parseValue(codingModel, " p/m:tag ", (model) => model === "p/m:tag");
  assert.deepStrictEqual(parsed, { value: "p/m:tag" });
});

// conformance scenario experimental-booleans of project:parse-setting-input
void test("experimental-booleans: parses On/OFF/unset for all three experimental flags", async () => {
  const { parseValue, settingOf } = await loadProject();

  for (const key of ["experimental.minimal", "experimental.agent-testing", "experimental.memento-search"]) {
    const setting = requireDefined(settingOf(key), `Expected ${key}`);
    assert.deepStrictEqual(parseValue(setting, " On "), { value: true });
    assert.deepStrictEqual(parseValue(setting, "OFF"), { value: false });
    assert.deepStrictEqual(parseValue(setting, " unset "), { unset: true });
  }
});

// conformance scenario compaction-input of project:parse-setting-input
void test("compaction-input: distinguishes unset from zero and accepts valid compaction numbers", async () => {
  const { parseValue, settingOf } = await loadProject();

  const compact = requireDefined(settingOf("compact-at"), "Expected compact-at");
  assert.deepStrictEqual(parseValue(compact, "unset"), { unset: true });
  for (const num of [0, 1000, 100000, 200000]) {
    assert.deepStrictEqual(parseValue(compact, String(num)), { value: num });
  }
});

// acceptance scenario invalid-compaction of project:parse-setting-input
void test("invalid-compaction: rejects out-of-range and fractional compact-at inputs with exact error", async () => {
  const { parseValue, settingOf } = await loadProject();

  const compact = requireDefined(settingOf("compact-at"), "Expected compact-at");
  for (const bad of ["1", "999", "-1", "1.5", "1000.5"]) {
    assert.deepStrictEqual(parseValue(compact, bad), {
      error: "compact-at is 0 or a whole number of at least 1000.",
    });
  }
});

// acceptance scenario edited-choice-list of project:parse-setting-input
void test("edited-choice-list: mutating earlier sentinel options never alters fresh descriptor validation", async () => {
  const { parseValue, settingOf, settings } = await loadProject();

  const firstListSentinel = requireDefined(
    settings().find((item) => item.key === "sentinel"),
    "Expected sentinel in editable catalogue",
  );
  requireDefined(firstListSentinel.options, "Expected sentinel options").push("later");

  const freshLookup = requireDefined(settingOf("sentinel"), "Expected fresh sentinel lookup");
  assert.deepStrictEqual(parseValue(freshLookup, "later"), {
    error: "sentinel is one of ask, true, false.",
  });
  assert.deepStrictEqual(parseValue(freshLookup, "ask"), { value: "ask" });
  assert.deepStrictEqual(parseValue(freshLookup, "false"), { value: false });

  requireDefined(freshLookup.options, "Expected fresh sentinel options").push("later");
  const freshListSentinel = requireDefined(
    settings().find((item) => item.key === "sentinel"),
    "Expected fresh sentinel in catalogue",
  );
  assert.deepStrictEqual(parseValue(freshListSentinel, "later"), {
    error: "sentinel is one of ask, true, false.",
  });
  assert.deepStrictEqual(parseValue(freshListSentinel, "ask"), { value: "ask" });
  assert.deepStrictEqual(parseValue(freshListSentinel, "false"), { value: false });
});

// acceptance scenario invalid-search of project:parse-setting-input
void test("invalid-search: rejects non-boolean inputs for experimental.memento-search", async () => {
  const { parseValue, settingOf } = await loadProject();

  const search = requireDefined(settingOf("experimental.memento-search"), "Expected experimental.memento-search");
  for (const bad of ["1", "0", "sometimes"]) {
    const parsed = parseValue(search, bad);
    assert.ok("error" in parsed && typeof parsed.error === "string" && parsed.error.length > 0);
  }
});
