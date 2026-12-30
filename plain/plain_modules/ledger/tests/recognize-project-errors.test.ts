// conformance tests of project:recognize-project-errors
import assert from "node:assert/strict";
import test from "node:test";
import { loadProject } from "./support/project.ts";

// conformance scenario match-error-code of project:recognize-project-errors
void test("match-error-code: recognizes refused error with cause and rejects non-matching error code", async () => {
  const { TurriError, isTurriError } = await loadProject();

  const err = new TurriError("refused", "halt", { cause: "stop" });
  assert.strictEqual(isTurriError(err), true);
  assert.strictEqual(isTurriError(err, "refused"), true);
  assert.strictEqual(isTurriError(err, "aborted"), false);
  assert.strictEqual(err.message, "halt");
  assert.strictEqual(err.cause, "stop");
});
