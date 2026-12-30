// conformance tests of project:format-plain-checks
import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { requireDefined, withTempDir, writeFixture } from "./support/plain.ts";
import { loadProject } from "./support/project.ts";

// conformance scenario no-tests-row of project:format-plain-checks
void test("no-tests-row: renders PASS line and indented untested functional spec row", async () => {
  const { checkPlainFile, formatCheckResults } = await loadProject();
  await withTempDir("project-format-no-tests-", (dir) => {
    const core = writeFixture(dir, "core.plain", "***implementation reqs***\n- Node\n\n***functional specs***\n# start\nStart.\n");

    const res = checkPlainFile(core);
    const formatted = formatCheckResults([res]);
    assert.strictEqual(formatted, "PASS  core.plain  1 functional spec\n        start  no test plain file  no scenarios - not tested");
  });
});

// acceptance scenario migration-layout of project:format-plain-checks
void test("migration-layout: renders exact 3-line FAIL layout with error and conversion nextStep", async () => {
  const { checkPlainFile, formatCheckResults } = await loadProject();
  await withTempDir("project-format-migration-", (dir) => {
    const todo = writeFixture(
      dir,
      "todo.plain",
      ["***implementation reqs***", "", "- Node.", "", "***functional specs***", "", "- A task can be added.", ""].join("\n"),
    );

    const res = checkPlainFile(path.resolve(todo));
    const formatted = formatCheckResults([res]);
    assert.strictEqual(
      formatted,
      [
        "FAIL  todo.plain  PlainSyntaxError",
        "        Plain syntax error: Syntax error at line 7 in module 'todo': Content before the first `# <func-id>` heading in the functional specs section (`A task can be added.`). A functionality is a `# <func-id>` heading followed by its body; the previous syntax is not supported.",
        "        todo.plain is in the old ***plain syntax. Ask turri to convert it: it goes one module at a time, proposing func-ids and test plain files, and asks you before writing anything.",
      ].join("\n"),
    );
  });
});

// acceptance scenario one-stray of project:format-plain-checks
void test("one-stray: renders singular placement failure line followed by indented problem", async () => {
  const { checkPlainTargets, formatCheckResults } = await loadProject();
  await withTempDir("project-format-one-stray-", (dir) => {
    writeFixture(dir, "todo.plain", "***implementation reqs***\n- Node\n\n***functional specs***\n# add-task\nAdd a task.\n");
    writeFixture(dir, "tests/add-task.plain", "---\nmodule: todo\nfunc_id: add-task\n---\n***conformance tests***\n# works\nWorks.\n");

    const results = checkPlainTargets(dir);
    const placement = requireDefined(results[results.length - 1], "Expected placement failure");
    assert.strictEqual(
      formatCheckResults([placement]),
      ["FAIL  tests/  1 test plain file outside a module's folder", "        tests/add-task.plain - move it to tests/todo/ (its module: todo)"].join("\n"),
    );
  });
});

// acceptance scenario three-strays of project:format-plain-checks
void test("three-strays: renders plural placement failure with three ordered problems for dir and single file target", async () => {
  const { checkPlainTargets, formatCheckResults } = await loadProject();
  await withTempDir("project-format-three-strays-", (dir) => {
    const todo = writeFixture(dir, "todo.plain", "***implementation reqs***\n- Node\n\n***functional specs***\n# add-task\nAdd a task.\n");
    writeFixture(dir, "base.plain", "***implementation reqs***\n- Node\n\n***functional specs***\n# start\nStart.\n");
    writeFixture(dir, "tests/add-task.plain", "---\nmodule: todo\nfunc_id: add-task\n---\n***conformance tests***\n# a\nA.\n");
    writeFixture(dir, "tests/todos/x.plain", "---\nmodule: todo\nfunc_id: add-task\n---\n***conformance tests***\n# b\nB.\n");
    writeFixture(dir, "tests/todo/elsewhere.plain", "---\nmodule: base\nfunc_id: start\n---\n***conformance tests***\n# c\nC.\n");

    const expected = [
      "FAIL  tests/  3 test plain files outside a module's folder",
      "        tests/add-task.plain - move it to tests/todo/ (its module: todo)",
      "        tests/todo/elsewhere.plain - its module: is base, not todo; move it to tests/base/",
      "        tests/todos/x.plain - no module todos; module: todo is in tests/todo/",
    ].join("\n");

    for (const target of [dir, todo]) {
      const results = checkPlainTargets(target);
      const placement = requireDefined(results[results.length - 1], "Expected placement failure");
      assert.strictEqual(formatCheckResults([placement]), expected);
    }
  });
});
