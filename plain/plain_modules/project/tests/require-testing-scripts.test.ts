// conformance tests of project:require-testing-scripts
import assert from "node:assert/strict";
import test from "node:test";
import { loadProject } from "./support/project.ts";

// conformance scenario unit-only-copy of project:require-testing-scripts
void test("unit-only-copy: withoutConformance strips conformance and prepare on copy while leaving original intact", async () => {
  const { requireTestScripts, withoutConformance } = await loadProject();

  const original = { unit: "u", conformance: "c", prepare: "p" };
  const copy = withoutConformance(original);

  assert.deepStrictEqual(copy, { unit: "u", conformanceOff: true });
  assert.deepStrictEqual(original, { unit: "u", conformance: "c", prepare: "p" });

  assert.doesNotThrow(() => requireTestScripts("app", copy, { conformance: false }));
  assert.doesNotThrow(() => requireTestScripts("app", original, { conformance: true }));
});

// acceptance scenario unit-first of project:require-testing-scripts
void test("unit-first: direct script validation checks unit first with module name, note and skill even under agent testing", async () => {
  const { requireTestScripts } = await loadProject();

  const scripts = { notes: { unit: "unit missing" } };
  for (const conformance of [true, false]) {
    assert.throws(
      () => requireTestScripts("app", scripts, { conformance }),
      (err: unknown) => {
        assert.ok(err instanceof Error);
        assert.strictEqual(err.name, "MissingTestScriptError");
        assert.ok(err.message.includes("app"), `Expected module app in: ${err.message}`);
        assert.ok(err.message.includes("unit missing"), `Expected note in: ${err.message}`);
        assert.ok(err.message.includes("implement-unit-testing-script"), `Expected unit skill in: ${err.message}`);
        return true;
      },
    );
  }
});

// acceptance scenario explicit-conformance-request of project:require-testing-scripts
void test("explicit-conformance-request: direct validation requiring conformance fails on conformance-disabled copy", async () => {
  const { requireTestScripts, withoutConformance } = await loadProject();

  const copy = withoutConformance({ unit: "u", conformance: "c", prepare: "p" });
  assert.throws(
    () => requireTestScripts("app", copy, { conformance: true }),
    (err: unknown) => {
      assert.ok(err instanceof Error);
      assert.strictEqual(err.name, "MissingTestScriptError");
      assert.ok(err.message.includes("app"), `Expected module app in: ${err.message}`);
      assert.ok(err.message.includes("implement-conformance-testing-script"), `Expected conformance skill in: ${err.message}`);
      return true;
    },
  );
});
