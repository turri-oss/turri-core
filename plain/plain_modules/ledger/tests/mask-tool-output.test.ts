// conformance tests of context:mask-tool-output
import assert from "node:assert/strict";
import test from "node:test";
import { loadContext } from "./support/context.ts";

interface DemoResult {
  content: Array<{ type: "text"; text: string }>;
  details: { detail: string };
}

// conformance scenario mask-text-only of context:mask-tool-output
void test("mask-text-only: masks registered secret in text parts of update and result while keeping detail intact", async () => {
  const { maskToolResults, registerSecrets } = await loadContext();

  registerSecrets({ KEY: "key789" });

  const payload: DemoResult = {
    content: [{ type: "text", text: "key789" }],
    details: { detail: "key789" },
  };

  const tool = {
    name: "echo",
    label: "Echo",
    description: "Echoes a result and update",
    parameters: { type: "object" as const, properties: {} },
    async execute(
      _toolCallId: string,
      _params: Record<string, never>,
      _signal: AbortSignal | undefined,
      onUpdate: ((partialResult: DemoResult) => void) | undefined,
    ): Promise<DemoResult> {
      onUpdate?.(payload);
      return payload;
    },
  };

  const wrappedTools = maskToolResults([tool]);
  const wrapped = wrappedTools[0];
  assert.ok(wrapped !== undefined, "Expected wrapped tool");

  const updates: DemoResult[] = [];
  const finalResult = await wrapped.execute("call-1", {}, undefined, (partial) => {
    updates.push(partial);
  });

  assert.strictEqual(updates.length, 1);
  const update = updates[0];
  assert.ok(update !== undefined, "Expected one update");
  assert.deepStrictEqual(update.content, [{ type: "text", text: "[KEY]" }]);
  assert.deepStrictEqual(update.details, { detail: "key789" });

  assert.deepStrictEqual(finalResult.content, [{ type: "text", text: "[KEY]" }]);
  assert.deepStrictEqual(finalResult.details, { detail: "key789" });
});
