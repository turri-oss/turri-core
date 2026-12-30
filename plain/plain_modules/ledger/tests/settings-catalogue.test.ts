// conformance tests of project:settings-catalogue
import assert from "node:assert/strict";
import test from "node:test";
import { requireDefined } from "./support/plain.ts";
import { loadProject } from "./support/project.ts";

// conformance scenario normalize-lookup of project:settings-catalogue
void test("normalize-lookup: normalizes RULES_OFF and reports list hint for supplied rules", async () => {
  const { settingOf, settingTakes } = await loadProject();

  const entry = requireDefined(settingOf(" RULES_OFF ", ["a", "b"]), "Expected rules-off setting");
  assert.strictEqual(entry.key, "rules-off");
  assert.strictEqual(settingTakes(entry), "a list of a, b");
});

// conformance scenario base-folder-help of project:settings-catalogue
void test("base-folder-help: both catalogues and base-folder lookup return exact seedHelp metadata", async () => {
  const { configSettings, settingOf, settings } = await loadProject();

  const expectedSeedHelp =
    "a project-relative folder that supplies the initial files of a codebase with no base module. Before the coding agent starts, later code pulses copy new files from the same folder to unused paths. They never overwrite files, restore removed copies or write to the base folder. Regenerate from scratch to pick up edits, deletions or a different base folder.";

  const editable = requireDefined(
    settings().find((item) => item.key === "base-folder"),
    "Expected base-folder in editable catalogue",
  );
  const host = requireDefined(
    configSettings().find((item) => item.key === "base-folder"),
    "Expected base-folder in host catalogue",
  );
  const single = requireDefined(settingOf("base-folder"), "Expected base-folder setting");

  for (const entry of [editable, host, single]) {
    assert.strictEqual(entry.key, "base-folder");
    assert.strictEqual(entry.about, expectedSeedHelp);
    assert.strictEqual(entry.kind, "path");
    assert.strictEqual(entry.unset, "none: it starts empty");
    assert.strictEqual(entry.effect, "next-pulse");
  }
});

// conformance scenario independent-settings of project:settings-catalogue
void test("independent-settings: mutating returned descriptors and options never leaks to other calls", async () => {
  const { configSettings, settingOf, settings } = await loadProject();

  const expectedAbout =
    "whether a chat of its own checks every finished pulse, tests what is launched, and tells you what is wrong - ask: you are asked before it first opens";
  const expectedOptions = ["ask", "true", "false"];

  const editable = settings();
  const host = configSettings();
  const single = requireDefined(settingOf("sentinel"), "Expected sentinel setting");
  const editableSentinel = requireDefined(
    editable.find((item) => item.key === "sentinel"),
    "Expected sentinel in editable catalogue",
  );
  const hostSentinel = requireDefined(
    host.find((item) => item.key === "sentinel"),
    "Expected sentinel in host catalogue",
  );

  editableSentinel.about = "changed";
  requireDefined(editableSentinel.options, "Expected sentinel options").push("later");

  for (const other of [hostSentinel, single]) {
    assert.strictEqual(other.about, expectedAbout);
    assert.strictEqual(other.kind, "choice");
    assert.deepStrictEqual(other.options, expectedOptions);
  }

  requireDefined(single.options, "Expected single sentinel options").shift();
  requireDefined(hostSentinel.options, "Expected host sentinel options").length = 0;

  const freshEditable = requireDefined(
    settings().find((item) => item.key === "sentinel"),
    "Expected fresh editable sentinel",
  );
  const freshHost = requireDefined(
    configSettings().find((item) => item.key === "sentinel"),
    "Expected fresh host sentinel",
  );
  const freshSingle = requireDefined(settingOf("sentinel"), "Expected fresh single sentinel");

  for (const fresh of [freshEditable, freshHost, freshSingle]) {
    assert.strictEqual(fresh.about, expectedAbout);
    assert.deepStrictEqual(fresh.options, expectedOptions);
  }

  const firstOptions = requireDefined(editableSentinel.options, "Expected mutated sentinel options");
  assert.strictEqual(firstOptions[firstOptions.length - 1], "later");
});

// conformance scenario independent-roles of project:settings-catalogue
void test("independent-roles: mutating role and turn-limit descriptors never leaks to fresh calls", async () => {
  const { settingOf, settings } = await loadProject();

  const expectedTurnOptions = ["0", "60", "120", "180", "300"];

  const sentinelRole = requireDefined(settingOf("models.sentinel"), "Expected models.sentinel");
  const originalAbout = sentinelRole.about;
  const sentinelLimit = requireDefined(settingOf("models.sentinel.turn-limit"), "Expected models.sentinel.turn-limit");

  sentinelRole.about = "changed";
  sentinelLimit.min = 99;
  const limitOptions = requireDefined(sentinelLimit.options, "Expected sentinel turn-limit options");
  limitOptions[0] = "99";

  const freshList = settings();
  const listSentinel = requireDefined(
    freshList.find((item) => item.key === "models.sentinel"),
    "Expected models.sentinel in fresh list",
  );
  const listLimit = requireDefined(
    freshList.find((item) => item.key === "models.sentinel.turn-limit"),
    "Expected models.sentinel.turn-limit in fresh list",
  );
  const freshSentinel = requireDefined(settingOf("models.sentinel"), "Expected fresh models.sentinel");
  const freshLimit = requireDefined(settingOf("models.sentinel.turn-limit"), "Expected fresh models.sentinel.turn-limit");
  const defaultLimit = requireDefined(settingOf("models.default.turn-limit"), "Expected models.default.turn-limit");

  assert.strictEqual(listSentinel.about, originalAbout);
  assert.strictEqual(freshSentinel.about, originalAbout);

  for (const lim of [listLimit, freshLimit, defaultLimit]) {
    assert.strictEqual(lim.min, 0);
    assert.deepStrictEqual(lim.options, expectedTurnOptions);
  }
});

// conformance scenario independent-rule-names of project:settings-catalogue
void test("independent-rule-names: copies supplied rule names without sharing mutable arrays", async () => {
  const { settingOf, settings } = await loadProject();

  const supplied = ["zeta", "alpha"];
  const listEntry = requireDefined(
    settings(supplied).find((item) => item.key === "rules-off"),
    "Expected rules-off in settings",
  );
  const lookupEntry = requireDefined(settingOf("rules-off", supplied), "Expected rules-off lookup");

  requireDefined(listEntry.options, "Expected rules-off options").push("beta");
  assert.deepStrictEqual(supplied, ["zeta", "alpha"]);
  assert.deepStrictEqual(lookupEntry.options, ["zeta", "alpha"]);

  supplied.reverse();
  assert.deepStrictEqual(lookupEntry.options, ["zeta", "alpha"]);

  requireDefined(lookupEntry.options, "Expected lookup options").length = 0;

  const reversedLookup = requireDefined(settingOf("rules-off", supplied), "Expected reversed rules-off lookup");
  assert.deepStrictEqual(reversedLookup.options, ["alpha", "zeta"]);

  const emptyLookup = requireDefined(settingOf("rules-off"), "Expected default rules-off lookup");
  assert.deepStrictEqual(emptyLookup.options, []);
});

// conformance scenario experimental-controls of project:settings-catalogue
void test("experimental-controls: lists the three experimental controls in order with person-only boolean metadata", async () => {
  const { configSettings, settingOf, settings, settingTakes } = await loadProject();

  const expectedKeys = ["experimental.agent-testing", "experimental.minimal", "experimental.memento-search"];
  for (const list of [settings(), configSettings()]) {
    const expKeys: string[] = list.map((item) => item.key).filter((key) => key.startsWith("experimental."));
    assert.deepStrictEqual(expKeys, expectedKeys);
    assert.strictEqual(expKeys.includes("experimental.minimal-chat"), false);
    assert.strictEqual(expKeys.includes("experimental.minimal-harness"), false);
    for (const key of expectedKeys) {
      const entry = requireDefined(
        list.find((item) => item.key === key),
        `Expected ${key} in catalogue`,
      );
      assert.strictEqual(entry.personOnly, true);
      assert.strictEqual(entry.kind, "boolean");
      assert.notStrictEqual(entry.projectOnly, true);
      assert.strictEqual(entry.unset, "false");
      assert.strictEqual(settingTakes(entry), "true or false");
    }
  }

  const agentTesting = requireDefined(settingOf(" EXPERIMENTAL.AGENT_TESTING "), "Expected agent-testing");
  assert.strictEqual(agentTesting.key, "experimental.agent-testing");
  assert.strictEqual(agentTesting.effect, "next-pulse");

  const minimal = requireDefined(settingOf("experimental.minimal"), "Expected minimal");
  assert.strictEqual(minimal.key, "experimental.minimal");
  assert.strictEqual(minimal.effect, "next-message");

  const mementoSearch = requireDefined(settingOf(" EXPERIMENTAL.MEMENTO_SEARCH "), "Expected memento-search");
  assert.strictEqual(mementoSearch.key, "experimental.memento-search");
  assert.strictEqual(mementoSearch.effect, "next-pulse");
  assert.ok(mementoSearch.about.includes("focused task prompts"), `Unexpected help: ${mementoSearch.about}`);
  assert.ok(mementoSearch.about.includes("read-only searchable memento snapshots"), `Unexpected help: ${mementoSearch.about}`);
  assert.ok(mementoSearch.about.includes("coding and conformance agents"), `Unexpected help: ${mementoSearch.about}`);
});

// conformance scenario native-compaction of project:settings-catalogue
void test("native-compaction: both catalogues describe compact-at as project-only native compaction threshold", async () => {
  const { configSettings, settings } = await loadProject();

  for (const list of [settings(), configSettings()]) {
    const compact = requireDefined(
      list.find((item) => item.key === "compact-at"),
      "Expected compact-at in catalogue",
    );
    assert.strictEqual(compact.projectOnly, true);
    assert.strictEqual(compact.kind, "number");
    assert.strictEqual(compact.effect, "next-pulse");
    assert.strictEqual(compact.min, 1000);
    assert.strictEqual(compact.unset, "0");
    assert.ok(compact.about.includes("0") && compact.about.includes("native"), `Unexpected compact-at help: ${compact.about}`);
    assert.deepStrictEqual(compact.options, ["0", "50000", "100000", "150000", "200000"]);
  }
});
