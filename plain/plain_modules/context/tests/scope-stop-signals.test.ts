// conformance tests of context:scope-stop-signals
import assert from "node:assert/strict";
import test from "node:test";
import { loadContext, makeSink } from "./support/context.ts";

// conformance scenario isolate-work-signal of context:scope-stop-signals
void test("isolate-work-signal: clears work signal on wrapped methods while preserving sink signal precedence", async () => {
  const { clearOfStop, currentStopSignal, withActivity, withStopSignal } = await loadContext();

  const controllerA = new AbortController();
  const controllerB = new AbortController();
  const signalA = controllerA.signal;
  const signalB = controllerB.signal;

  const reader = {
    read(): AbortSignal | undefined {
      return currentStopSignal();
    },
  };
  const wrapped = clearOfStop(reader);

  await withStopSignal(signalA, async () => {
    assert.strictEqual(reader.read(), signalA);
    assert.strictEqual(wrapped.read(), undefined);

    await withActivity(makeSink(), async () => {
      assert.strictEqual(reader.read(), undefined);
      assert.strictEqual(wrapped.read(), undefined);
    });

    await withActivity(makeSink({ signal: signalB }), async () => {
      assert.strictEqual(wrapped.read(), signalB);
    });

    assert.strictEqual(currentStopSignal(), signalA);
  });

  assert.strictEqual(currentStopSignal(), undefined);
});
