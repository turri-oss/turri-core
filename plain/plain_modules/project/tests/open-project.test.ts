// conformance tests of project:open-project
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { withTempDir, writeFixture } from "./support/plain.ts";
import { assertSamePath, loadProject, withEnv } from "./support/project.ts";

// conformance scenario new-capture of project:open-project
void test("new-capture: sets up plain/ capturing parent with capture-conformance off and pulse-mode module", async () => {
  const { openProject, readConfigFile } = await loadProject();
  await withTempDir("project-open-new-capture-", async (dir) => {
    const turriHome = path.join(dir, "home");
    const repo = path.join(dir, "repo");
    writeFixture(turriHome, "config.turri.yaml", "harness-model: p/h:medium\ncoding-model: p/c:low\n");
    writeFixture(repo, "app.txt", "hello\n");

    await withEnv({ TURRI_HOME: turriHome }, async () => {
      const opened = await openProject(repo, { captureConformance: false, pulseMode: "module" });
      assert.strictEqual(opened.found, "set-up");
      assertSamePath(opened.dir, path.join(repo, "plain"));
      assertSamePath(opened.codebase, repo);
      assert.strictEqual(opened.buildsInto, false);

      const cfg = readConfigFile(path.join(repo, "plain", "config.turri.yaml"));
      assert.strictEqual(cfg.captureFrom, "..");
      assert.strictEqual(cfg.buildInto, undefined);
      assert.strictEqual(cfg.captureConformance, false);
      assert.strictEqual(cfg.pulseMode, "module");
    });
  });
});

// conformance scenario unrelated-yaml-survives-setup of project:open-project
void test("unrelated-yaml-survives-setup: leaves parent config.yaml intact, sets up plain/ and reopens as plain-folder", async () => {
  const { openProject, readConfigFile } = await loadProject();
  await withTempDir("project-open-unrelated-yaml-", async (dir) => {
    const turriHome = path.join(dir, "home");
    const repo = path.join(dir, "repo");
    writeFixture(turriHome, "config.turri.yaml", "harness-model: p/h:medium\ncoding-model: p/c:low\n");
    const original = "port: 4000\napp: custom\n";
    const parentYaml = writeFixture(repo, "config.yaml", original);

    await withEnv({ TURRI_HOME: turriHome }, async () => {
      const first = await openProject(repo);
      assert.strictEqual(first.found, "set-up");
      assertSamePath(first.dir, path.join(repo, "plain"));
      assertSamePath(first.codebase, repo);
      assert.strictEqual(first.buildsInto, false);

      const childCfg = readConfigFile(path.join(repo, "plain", "config.turri.yaml"));
      assert.strictEqual(childCfg.captureFrom, "..");
      assert.strictEqual(childCfg.buildInto, undefined);
      assert.strictEqual(readFileSync(parentYaml, "utf8"), original);
      assert.strictEqual(existsSync(path.join(repo, "config.turri.yaml")), false);

      const second = await openProject(repo);
      assert.strictEqual(second.found, "plain-folder");
      assertSamePath(second.dir, path.join(repo, "plain"));
      assertSamePath(second.codebase, repo);
      assert.strictEqual(second.buildsInto, false);
      assert.strictEqual(readFileSync(parentYaml, "utf8"), original);
    });
  });
});

// conformance scenario open-legacy-module of project:open-project
void test("open-legacy-module: opens legacy folder with direct memento at start without migrating or creating plain/", async () => {
  const { openProject } = await loadProject();
  await withTempDir("project-open-legacy-module-", async (dir) => {
    const turriHome = path.join(dir, "home");
    const repo = path.join(dir, "repo");
    const legacyYaml = "capture-from: src\n";
    const legacyPath = writeFixture(repo, "config.yaml", legacyYaml);
    writeFixture(repo, "app.plain", "***implementation reqs***\n- Node\n\n***functional specs***\n# s\nS.\n");

    await withEnv({ TURRI_HOME: turriHome }, async () => {
      const opened = await openProject(repo);
      assert.strictEqual(opened.found, "project");
      assertSamePath(opened.dir, repo);
      assertSamePath(opened.codebase, path.join(repo, "src"));
      assert.strictEqual(opened.buildsInto, false);

      assert.strictEqual(readFileSync(legacyPath, "utf8"), legacyYaml);
      assert.strictEqual(existsSync(path.join(repo, "plain")), false);
      assert.strictEqual(existsSync(path.join(repo, "config.turri.yaml")), false);
    });
  });
});
