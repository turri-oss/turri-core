// conformance tests of project:guard-module-inputs
import assert from "node:assert/strict";
import test from "node:test";
import { requireDefined, withTempDir, writeFixture } from "./support/plain.ts";
import { loadProject } from "./support/project.ts";

// conformance scenario direct-to-module of project:guard-module-inputs
void test("direct-to-module: refusal names app.plain and app:open and throwing guard raises the same message", async () => {
  const { refuseTestPlainFile, testPlainFileRefusal } = await loadProject();
  await withTempDir("project-guard-module-inputs-", (dir) => {
    writeFixture(dir, "app.plain", "***implementation reqs***\n- Node\n\n***functional specs***\n# open\nOpen.\n");
    const scenario = writeFixture(dir, "tests/app/open.plain", "---\nmodule: app\nfunc_id: open\n---\n***conformance tests***\n# works\nWorks.\n");

    const refusal = requireDefined(testPlainFileRefusal(scenario), "Expected test plain file refusal");
    assert.ok(refusal.includes("app.plain"), `Expected app.plain in refusal: ${refusal}`);
    assert.ok(refusal.includes("app:open"), `Expected app:open in refusal: ${refusal}`);

    assert.throws(
      () => refuseTestPlainFile(scenario),
      (err: unknown) => err instanceof Error && err.message === refusal,
    );
  });
});
