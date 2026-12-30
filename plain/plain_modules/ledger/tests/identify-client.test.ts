// conformance tests of context:identify-client
import assert from "node:assert/strict";
import test from "node:test";
import { loadContext } from "./support/context.ts";

// conformance scenario clear-registration of context:identify-client
void test("clear-registration: reports registered client with null commit and restores core identity when cleared", async () => {
  const { clientIdentity, setClient } = await loadContext();

  const original = clientIdentity();
  assert.strictEqual(original.name, "@turri-dev/core");

  try {
    setClient({ name: "desk", version: "2", changed: false });
    assert.deepStrictEqual(clientIdentity(), {
      name: "desk",
      version: "2",
      git_commit: null,
      git_dirty: false,
    });

    setClient(undefined);
    const restored = clientIdentity();
    assert.deepStrictEqual(restored, original);
    assert.strictEqual(restored.name, "@turri-dev/core");
  } finally {
    setClient(undefined);
  }
});
