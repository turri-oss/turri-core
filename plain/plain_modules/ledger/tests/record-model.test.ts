// conformance tests of ledger:record-model
import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { loadContext } from "./support/context.ts";
import { loadLedger } from "./support/ledger.ts";
import { requireDefined, withTempDir, writeFixture } from "./support/plain.ts";

// conformance scenario retry-details of ledger:record-model
void test("retry-details: provider retry report produces ledger retry entry with first-line error", async () => {
  const { reportModelEvent } = await loadContext();
  const { onLedgerEvent, startLedger } = await loadLedger();

  await withTempDir("ledger-record-model-", (dir) => {
    const project = path.resolve(dir, "proj");
    writeFixture(project, "config.turri.yaml", "conformance-tests: false\n");

    const delivered: Array<Parameters<Parameters<typeof onLedgerEvent>[0]>[0]> = [];
    const unsubscribe = onLedgerEvent((entry) => {
      delivered.push(entry);
    });
    const stop = startLedger({ mode: "chat", project });
    try {
      reportModelEvent({
        kind: "provider_retry",
        label: "writer",
        attempt: 2,
        of: 4,
        waitMs: 75,
        error: "slow\nlater",
      });

      const retryEntry = requireDefined(
        delivered.find((entry) => entry.kind === "provider.retry"),
        "Expected provider.retry ledger entry",
      );
      assert.strictEqual(retryEntry.kind, "provider.retry");
      assert.deepStrictEqual(retryEntry.agent, { label: "writer" });
      assert.strictEqual(retryEntry.attempt, 2);
      assert.strictEqual(retryEntry.of, 4);
      assert.strictEqual(retryEntry.waitMs, 75);
      assert.strictEqual(retryEntry.error, "slow");
    } finally {
      stop();
      unsubscribe();
    }
  });
});
