// conformance tests of project:switch-conformance
import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { withTempDir, writeFixture } from "./support/plain.ts";
import { loadProject, withEnv } from "./support/project.ts";
import { loadPrompts } from "./support/prompts.ts";

// conformance scenario enable-project of project:switch-conformance
void test("enable-project: enables conformance in project config when no module override exists", async () => {
  const { conformanceTestsOn, conformanceTestsOnIn, turnOnConformanceTests } = await loadProject();
  await withTempDir("project-switch-enable-proj-", async (dir) => {
    const turriHome = path.join(dir, "home");
    const project = path.join(dir, "proj");
    writeFixture(project, "config.turri.yaml", "conformance-tests: false\n");
    const app = writeFixture(project, "app.plain", "***implementation reqs***\n- Node\n\n***functional specs***\n# open\nOpen.\n");

    await withEnv({ TURRI_HOME: turriHome }, () => {
      assert.strictEqual(conformanceTestsOn(app), false);
      assert.strictEqual(conformanceTestsOnIn(project), false);

      const written = turnOnConformanceTests(project, app);
      assert.strictEqual(written, "config.turri.yaml");
      assert.strictEqual(conformanceTestsOn(app), true);
      assert.strictEqual(conformanceTestsOnIn(project), true);
    });
  });
});

// conformance scenario enable-inherited-switch of project:switch-conformance
void test("enable-inherited-switch: enables conformance in inherited core module config while preserving agent-testing", async () => {
  const { agentTestingFor, conformanceTestsOn, conformanceTestsOnIn, turnOnConformanceTests } = await loadProject();
  await withTempDir("project-switch-inherited-", async (dir) => {
    const turriHome = path.join(dir, "home");
    const project = path.join(dir, "proj");
    writeFixture(project, "config.turri.yaml", "experimental:\n  agent-testing: false\n");
    writeFixture(project, "config.turri.core.yaml", "conformance-tests: false\nexperimental:\n  agent-testing: true\n");
    writeFixture(project, "core.plain", "***implementation reqs***\n- Node\n\n***functional specs***\n# start\nStart.\n");
    const app = writeFixture(project, "app.plain", "---\nbase: core\n---\n***implementation reqs***\n- Node\n\n***functional specs***\n# open\nOpen.\n");
    const other = writeFixture(project, "other.plain", "***implementation reqs***\n- Node\n\n***functional specs***\n# run\nRun.\n");

    await withEnv({ TURRI_HOME: turriHome }, () => {
      assert.strictEqual(conformanceTestsOn(app), false);
      assert.strictEqual(conformanceTestsOnIn(project), false);

      const written = turnOnConformanceTests(project, app);
      assert.strictEqual(written, "config.turri.core.yaml");
      assert.strictEqual(conformanceTestsOn(app), true);
      assert.strictEqual(conformanceTestsOnIn(project), true);
      assert.strictEqual(agentTestingFor(app), true);
      assert.strictEqual(agentTestingFor(other), false);
    });
  });
});

// conformance scenario script-guidance of project:switch-conformance
void test("script-guidance: matches bundled prompt with on=true and agentTesting=false", async () => {
  const { conformanceBlock } = await loadProject();
  const { formatPrompt } = await loadPrompts();

  const expected = formatPrompt("chat/conformance-switch", { on: true, agentTesting: false });
  const omitted = conformanceBlock(true);
  const explicitFalse = conformanceBlock(true, false);

  assert.strictEqual(omitted, explicitFalse);
  assert.strictEqual(omitted, expected);
  assert.ok(omitted.includes("They are on here (conformance-tests: true)"));
  assert.ok(omitted.includes("write it first, in that order - the test reqs, then the script with"));
  assert.ok(omitted.includes("implement-conformance-testing-script"));
  assert.strictEqual(omitted.includes("Agents run the suites without testing scripts."), false);
});

// conformance scenario agent-guidance of project:switch-conformance
void test("agent-guidance: matches bundled prompt with on=true and agentTesting=true", async () => {
  const { conformanceBlock } = await loadProject();
  const { formatPrompt } = await loadPrompts();

  const expected = formatPrompt("chat/conformance-switch", { on: true, agentTesting: true });
  const actual = conformanceBlock(true, true);

  assert.strictEqual(actual, expected);
  assert.ok(actual.includes("They are on here (conformance-tests: true)"));
  assert.ok(actual.includes("Write test reqs before scenarios. Agents run the suites without testing scripts."));
  assert.strictEqual(actual.includes("implement-conformance-testing-script"), false);
  assert.strictEqual(actual.includes("then the script with"), false);
});

// conformance scenario disabled-guidance of project:switch-conformance
void test("disabled-guidance: returns identical disabled prompt regardless of agentTesting flag", async () => {
  const { conformanceBlock } = await loadProject();
  const { formatPrompt } = await loadPrompts();

  const expected = formatPrompt("chat/conformance-switch", { on: false, agentTesting: false });
  for (const actual of [conformanceBlock(false), conformanceBlock(false, false), conformanceBlock(false, true)]) {
    assert.strictEqual(actual, expected);
    assert.ok(actual.includes("They are off here"));
    assert.ok(actual.includes("turning them on is theirs alone"));
    assert.ok(actual.includes("They decide, and turn them on with /conform"));
    assert.strictEqual(actual.includes("implement-conformance-testing-script"), false);
    assert.strictEqual(actual.includes("Write test reqs before scenarios."), false);
  }
});
