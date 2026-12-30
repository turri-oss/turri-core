// conformance tests of project:order-project-modules
import assert from "node:assert/strict";
import test from "node:test";
import { withTempDir, writeFixture } from "./support/plain.ts";
import { assertSamePath, loadProject } from "./support/project.ts";

// conformance scenario order-selection of project:order-project-modules
void test("order-selection: orders selected modules base-first without duplicates", async () => {
  const { baseOrder } = await loadProject();
  await withTempDir("project-order-modules-", (dir) => {
    const core = writeFixture(dir, "core.plain", "***implementation reqs***\n- Node\n\n***functional specs***\n# start\nStart.\n");
    const app = writeFixture(dir, "app.plain", "---\nbase: core\n---\n***implementation reqs***\n- Node\n\n***functional specs***\n# open\nOpen.\n");

    const ordered = baseOrder(dir, { files: [app, core, app] });
    assert.strictEqual(ordered.length, 2);
    assertSamePath(ordered[0], core);
    assertSamePath(ordered[1], app);
  });
});
