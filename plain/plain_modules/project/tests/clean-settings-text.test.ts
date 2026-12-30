// conformance tests of project:clean-settings-text
import assert from "node:assert/strict";
import test from "node:test";
import { loadProject } from "./support/project.ts";

// conformance scenario remove-obsolete-comment of project:clean-settings-text
void test("remove-obsolete-comment: drops unknown key with its comment and renames release-after-pulse", async () => {
  const { withKeysTurriReads } = await loadProject();

  const input = "# unused\nodd: 7\nrelease-after-pulse: true\n";
  assert.strictEqual(withKeysTurriReads(input), "launch-after-pulse: true\n");
});
