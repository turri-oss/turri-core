// conformance tests of project:classify-testing-scripts
import assert from "node:assert/strict";
import test from "node:test";
import { loadProject } from "./support/project.ts";

// conformance scenario recognize-unit-run of project:classify-testing-scripts
void test("recognize-unit-run: classifies RUN_UNIT_TESTS.sh, maps skills bidirectionally and recognizes exit 80", async () => {
  const { STATIC_CHECKS_FAILED, scriptKind, scriptKindOfSkill, staticChecksOnly, testingScriptSkill } = await loadProject();

  assert.strictEqual(scriptKind("RUN_UNIT_TESTS.sh"), "unit");
  assert.strictEqual(testingScriptSkill("unit").skill, "implement-unit-testing-script");
  assert.strictEqual(scriptKindOfSkill("implement-unit-testing-script"), "unit");
  assert.strictEqual(STATIC_CHECKS_FAILED, 80);
  assert.strictEqual(staticChecksOnly({ exitCode: 80 }), true);
  assert.strictEqual(staticChecksOnly({ exitCode: 80, timedOut: true }), false);
});
