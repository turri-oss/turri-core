// conformance tests of context:describe-work
import assert from "node:assert/strict";
import test from "node:test";
import { loadContext } from "./support/context.ts";

// conformance scenario describe-test-work of context:describe-work
void test("describe-test-work: formats functional spec label, shortens module read path, and describes numeric test failure", async () => {
  const { describeToolCall, describeToolResult, unitOf } = await loadContext();

  assert.strictEqual(unitOf("app", "save"), "functional spec app:save");
  assert.strictEqual(describeToolCall("read", { path: "/p/plain_modules/app/code/a" }), "○ read app/code/a");
  assert.strictEqual(describeToolResult("run_unit_tests", { details: { exitCode: 2 } }, false), "  ✗ failing (exit 2)");
});
