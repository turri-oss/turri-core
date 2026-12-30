// conformance tests of ledger:record-healing
import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { loadLedger } from "./support/ledger.ts";
import { requireDefined, withTempDir, writeFixture } from "./support/plain.ts";

// conformance scenario describe-result of ledger:record-healing
void test("describe-result: runs healer returning 7 and delivers start then completion with first-line finding", async () => {
  const { healing, onLedgerEvent, startLedger } = await loadLedger();

  await withTempDir("ledger-record-healing-", async (dir) => {
    const project = path.resolve(dir, "proj");
    writeFixture(project, "config.turri.yaml", "conformance-tests: false\n");

    const delivered: Array<Parameters<Parameters<typeof onLedgerEvent>[0]>[0]> = [];
    const unsubscribe = onLedgerEvent((entry) => {
      delivered.push(entry);
    });
    const stop = startLedger({ mode: "chat", project });
    try {
      const result = await healing(
        "check",
        async () => 7,
        () => "fixed\ndetails",
      );

      assert.strictEqual(result, 7);

      const healerEvents = delivered.filter((entry) => entry.kind === "healer.started" || entry.kind === "healer.ended");
      assert.strictEqual(healerEvents.length, 2);

      const started = requireDefined(healerEvents[0], "Expected healer.started entry");
      const ended = requireDefined(healerEvents[1], "Expected healer.ended entry");

      assert.strictEqual(started.kind, "healer.started");
      assert.strictEqual(started.healer, "check");

      assert.strictEqual(ended.kind, "healer.ended");
      assert.strictEqual(ended.healer, "check");
      assert.strictEqual(ended.found, "fixed");
      assert.strictEqual(typeof ended.ms, "number");
      assert.ok(ended.ms >= 0);
    } finally {
      stop();
      unsubscribe();
    }
  });
});
