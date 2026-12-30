// conformance tests of project:setting-overrides
import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { requireDefined, withTempDir, writeFixture } from "./support/plain.ts";
import { loadProject, withEnv } from "./support/project.ts";

// conformance scenario role-then-module of project:setting-overrides
void test("role-then-module: reports models.coding before config.turri.app.yaml for project coding-model edit", async () => {
  const { overriddenBy, readConfigText, settingOf } = await loadProject();
  await withTempDir("project-overrides-role-mod-", (dir) => {
    writeFixture(dir, "config.turri.yaml", "models:\n  coding: p/c\n");
    writeFixture(dir, "config.turri.app.yaml", "coding-model: p/a\n");

    const setting = requireDefined(settingOf("coding-model"), "Expected coding-model");
    const notices = overriddenBy(dir, readConfigText(dir), setting);
    assert.strictEqual(notices.length, 2);
    assert.ok(notices[0]?.includes("models.coding"), `Expected models.coding first, got: ${String(notices[0])}`);
    assert.ok(notices[1]?.includes("config.turri.app.yaml"), `Expected app config second, got: ${String(notices[1])}`);
  });
});

// conformance scenario search-advice of project:setting-overrides
void test("search-advice: names only files setting experimental.memento-search in project-then-module order", async () => {
  const { overriddenBy, readConfigText, readGlobalConfigText, readModuleConfigText, settingOf } = await loadProject();
  await withTempDir("project-overrides-search-", async (dir) => {
    const turriHome = path.join(dir, "home");
    const project = path.join(dir, "proj");
    writeFixture(turriHome, "config.turri.yaml", "experimental:\n  memento-search: true\n");
    writeFixture(project, "config.turri.yaml", "experimental:\n  minimal: true\n");
    writeFixture(project, "config.turri.app.yaml", "experimental:\n  agent-testing: true\n");
    writeFixture(project, "config.turri.web.yaml", "experimental:\n  memento-search: false\n");

    await withEnv({ TURRI_HOME: turriHome }, () => {
      const searchSetting = requireDefined(settingOf("experimental.memento-search"), "Expected memento-search");

      const globalNotices = overriddenBy(project, readGlobalConfigText(), searchSetting, undefined, { global: true });
      assert.strictEqual(globalNotices.length, 1);
      assert.ok(
        globalNotices[0]?.includes("config.turri.web.yaml") && globalNotices[0]?.includes("experimental.memento-search"),
        `Unexpected global notice: ${String(globalNotices[0])}`,
      );

      const projectNotices = overriddenBy(project, readConfigText(project), searchSetting);
      assert.strictEqual(projectNotices.length, 1);
      assert.ok(
        projectNotices[0]?.includes("config.turri.web.yaml") && projectNotices[0]?.includes("experimental.memento-search"),
        `Unexpected project notice: ${String(projectNotices[0])}`,
      );

      const webNotices = overriddenBy(project, readModuleConfigText(project, "web"), searchSetting, "web");
      assert.deepStrictEqual(webNotices, []);

      writeFixture(project, "config.turri.yaml", "experimental:\n  minimal: true\n  memento-search: false\n");
      const updatedGlobal = overriddenBy(project, readGlobalConfigText(), searchSetting, undefined, { global: true });
      assert.strictEqual(updatedGlobal.length, 2);
      assert.ok(
        updatedGlobal[0]?.includes("config.turri.yaml") && updatedGlobal[0]?.includes("experimental.memento-search"),
        `Unexpected first notice: ${String(updatedGlobal[0])}`,
      );
      assert.ok(
        updatedGlobal[1]?.includes("config.turri.web.yaml") && updatedGlobal[1]?.includes("experimental.memento-search"),
        `Unexpected second notice: ${String(updatedGlobal[1])}`,
      );
    });
  });
});

// conformance scenario experiment-advice of project:setting-overrides
void test("experiment-advice: matches only the same experimental flag including normalized minimal-chat", async () => {
  const { overriddenBy, readConfigText, readGlobalConfigText, readModuleConfigText, settingOf } = await loadProject();
  await withTempDir("project-overrides-exp-", async (dir) => {
    const turriHome = path.join(dir, "home");
    const project = path.join(dir, "proj");
    writeFixture(project, "config.turri.yaml", "experimental:\n  minimal: false\n");
    writeFixture(project, "config.turri.app.yaml", "experimental:\n  agent-testing: true\n");

    await withEnv({ TURRI_HOME: turriHome }, () => {
      const minimal = requireDefined(settingOf("experimental.minimal"), "Expected experimental.minimal");
      const agentTesting = requireDefined(settingOf("experimental.agent-testing"), "Expected experimental.agent-testing");
      const mementoSearch = requireDefined(settingOf("experimental.memento-search"), "Expected experimental.memento-search");

      const globalMinimal = overriddenBy(project, readGlobalConfigText(), minimal, undefined, { global: true });
      assert.strictEqual(globalMinimal.length, 1);
      assert.ok(
        globalMinimal[0]?.includes("config.turri.yaml") && globalMinimal[0]?.includes("experimental.minimal"),
        `Unexpected notice: ${String(globalMinimal[0])}`,
      );
      assert.deepStrictEqual(overriddenBy(project, readConfigText(project), minimal), []);

      const globalAgent = overriddenBy(project, readGlobalConfigText(), agentTesting, undefined, { global: true });
      assert.strictEqual(globalAgent.length, 1);
      assert.ok(
        globalAgent[0]?.includes("config.turri.app.yaml") && globalAgent[0]?.includes("experimental.agent-testing"),
        `Unexpected notice: ${String(globalAgent[0])}`,
      );

      const projAgent = overriddenBy(project, readConfigText(project), agentTesting);
      assert.strictEqual(projAgent.length, 1);
      assert.ok(
        projAgent[0]?.includes("config.turri.app.yaml") && projAgent[0]?.includes("experimental.agent-testing"),
        `Unexpected notice: ${String(projAgent[0])}`,
      );
      assert.deepStrictEqual(overriddenBy(project, readModuleConfigText(project, "app"), agentTesting, "app"), []);

      writeFixture(project, "config.turri.app.yaml", "experimental:\n  agent-testing: true\n  minimal-chat: false\n");
      const globalMinimalAfter = overriddenBy(project, readGlobalConfigText(), minimal, undefined, { global: true });
      assert.strictEqual(globalMinimalAfter.length, 2);
      assert.ok(
        globalMinimalAfter[0]?.includes("config.turri.yaml") && globalMinimalAfter[0]?.includes("experimental.minimal"),
        `Unexpected first notice: ${String(globalMinimalAfter[0])}`,
      );
      assert.ok(
        globalMinimalAfter[1]?.includes("config.turri.app.yaml") && globalMinimalAfter[1]?.includes("experimental.minimal"),
        `Unexpected second notice: ${String(globalMinimalAfter[1])}`,
      );

      assert.deepStrictEqual(overriddenBy(project, readGlobalConfigText(), mementoSearch, undefined, { global: true }), []);
    });
  });
});
