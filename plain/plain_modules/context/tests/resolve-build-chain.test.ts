// conformance tests of project:resolve-build-chain
import assert from "node:assert/strict";
import test from "node:test";
import { requireDefined, withTempDir, writeFixture } from "./support/plain.ts";
import { loadProject } from "./support/project.ts";

// conformance scenario base-before-app of project:resolve-build-chain
void test("base-before-app: returns core before app with functional spec ids and immediate predecessor", async () => {
  const { resolveBaseChain } = await loadProject();
  await withTempDir("project-resolve-build-chain-", (dir) => {
    writeFixture(dir, "core.plain", "***implementation reqs***\n- Node\n\n***functional specs***\n# start\nStart.\n");
    const appPlain = writeFixture(dir, "app.plain", "---\nbase: core\n---\n***implementation reqs***\n- Node\n\n***functional specs***\n# open\nOpen.\n");

    const chain = resolveBaseChain(appPlain);
    assert.strictEqual(chain.length, 2);

    const first = requireDefined(chain[0], "Expected core entry");
    const second = requireDefined(chain[1], "Expected app entry");

    assert.strictEqual(first.moduleName, "core");
    assert.deepStrictEqual(first.funcIds, ["start"]);
    assert.strictEqual(first.base, null);

    assert.strictEqual(second.moduleName, "app");
    assert.deepStrictEqual(second.funcIds, ["open"]);
    assert.strictEqual(second.base, "core");
  });
});
