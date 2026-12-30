// conformance tests of project:check-plain-targets
import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { withTempDir, writeFixture } from "./support/plain.ts";
import { loadProject } from "./support/project.ts";

// conformance scenario direct-files-only of project:check-plain-targets
void test("direct-files-only: checks only direct .plain modules in sorted order, excluding imports and tests", async () => {
  const { checkPlainTargets } = await loadProject();
  await withTempDir("project-targets-direct-", (dir) => {
    writeFixture(dir, "core.plain", "***implementation reqs***\n- Node\n\n***functional specs***\n# start\nStart.\n");
    writeFixture(dir, "template/shared.plain", "***definitions***\n- :Item: an item.\n");
    writeFixture(
      dir,
      "app.plain",
      "---\nimports: [shared]\nbase: core\n---\n***implementation reqs***\n- Node\n\n***functional specs***\n# open\nOpen :Item:.\n",
    );
    writeFixture(dir, "tests/app/open.plain", "---\nmodule: app\nfunc_id: open\n---\n***conformance tests***\n# works\nWorks.\n");

    const results = checkPlainTargets(dir);
    assert.strictEqual(results.length, 2);
    assert.strictEqual(results[0]?.ok, true);
    assert.strictEqual(path.basename(results[0]?.file ?? ""), "app.plain");
    assert.strictEqual(results[1]?.ok, true);
    assert.strictEqual(path.basename(results[1]?.file ?? ""), "core.plain");
  });
});

// acceptance scenario grouped-placement of project:check-plain-targets
void test("grouped-placement: appends one grouped placement failure with ordered problems after passing modules", async () => {
  const { checkPlainTargets } = await loadProject();
  await withTempDir("project-targets-placement-", (dir) => {
    writeFixture(dir, "app.plain", "***implementation reqs***\n- Node\n\n***functional specs***\n# open\nOpen.\n");
    writeFixture(dir, "todo.plain", "***implementation reqs***\n- Node\n\n***functional specs***\n# add-task\nAdd a task.\n");
    writeFixture(dir, "tests/broken.plain", "---\nmodule: [unclosed\n---\n***conformance tests***\n# x\nX.\n");
    writeFixture(dir, "tests/todos/x.plain", "---\nmodule: todo\nfunc_id: add-task\n---\n***conformance tests***\n# x\nX.\n");

    const results = checkPlainTargets(dir);
    assert.strictEqual(results.length, 3);
    assert.strictEqual(results[0]?.ok, true);
    assert.strictEqual(path.basename(results[0]?.file ?? ""), "app.plain");
    assert.strictEqual(results[1]?.ok, true);
    assert.strictEqual(path.basename(results[1]?.file ?? ""), "todo.plain");

    const placement = results[2];
    assert.strictEqual(placement?.ok, false);
    assert.strictEqual(placement?.file, "tests/");
    assert.strictEqual(placement?.errorType, "2 test plain files outside a module's folder");
    assert.strictEqual(placement?.error, undefined);
    assert.deepStrictEqual(placement?.problems, [
      "tests/broken.plain - move it to the folder of its module, in the test folder",
      "tests/todos/x.plain - no module todos; module: todo is in tests/todo/",
    ]);
  });
});
