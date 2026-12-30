// conformance tests of ledger:track-run
import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { loadLedger } from "./support/ledger.ts";
import { requireDefined, withTempDir, writeFixture } from "./support/plain.ts";
import { withEnv } from "./support/project.ts";

// conformance scenario start-runtime of ledger:track-run
void test("start-runtime: chat mode delivers run start with runtime metadata then model turn synchronously", async () => {
  const { ledgerRun, onLedgerEvent, record, startLedger } = await loadLedger();

  await withTempDir("ledger-track-start-", (dir) => {
    const project = path.resolve(dir, "proj");
    writeFixture(project, "config.turri.yaml", "conformance-tests: false\n");

    const delivered: Array<{ entry: Parameters<Parameters<typeof onLedgerEvent>[0]>[0]; project: string }> = [];
    const unsubscribe = onLedgerEvent((entry, targetProject) => {
      delivered.push({ entry, project: targetProject });
    });
    const stop = startLedger({ mode: "chat", project });
    try {
      const activeRun = requireDefined(ledgerRun(), "Expected active ledger run id");
      record({ kind: "model.turn" });

      assert.strictEqual(delivered.length, 2);
      const first = requireDefined(delivered[0], "Expected run.started delivery");
      const second = requireDefined(delivered[1], "Expected model.turn delivery");

      assert.strictEqual(first.project, project);
      assert.strictEqual(first.entry.kind, "run.started");
      assert.strictEqual(first.entry.run, activeRun);
      assert.strictEqual(first.entry.mode, "chat");
      assert.strictEqual(first.entry.pid, process.pid);
      assert.strictEqual(first.entry.node, process.versions.node);
      assert.strictEqual(first.entry.node.startsWith("v"), false);

      assert.strictEqual(second.project, project);
      assert.strictEqual(second.entry.kind, "model.turn");
      assert.strictEqual(second.entry.run, activeRun);
    } finally {
      stop();
      unsubscribe();
    }
  });
});

// conformance scenario replace-run of ledger:track-run
void test("replace-run: TURRI_LEDGER=off recommends against recording but explicit starts replace runs independently", async () => {
  const { ledgerRun, ledgerWanted, onLedgerEvent, record, startLedger } = await loadLedger();

  await withTempDir("ledger-track-replace-", async (dir) => {
    const project = path.resolve(dir, "proj");
    writeFixture(project, "config.turri.yaml", "conformance-tests: false\n");

    await withEnv({ TURRI_LEDGER: "off" }, () => {
      assert.strictEqual(ledgerWanted(), false);

      const delivered: Array<{ entry: Parameters<Parameters<typeof onLedgerEvent>[0]>[0]; project: string }> = [];
      const unsubscribe = onLedgerEvent((entry, targetProject) => {
        delivered.push({ entry, project: targetProject });
      });

      const stopFirst = startLedger({ mode: "first", project });
      let stopSecond: (() => void) | undefined;
      try {
        const firstId = requireDefined(ledgerRun(), "Expected first run id");
        record({ kind: "model.turn" });

        stopSecond = startLedger({ mode: "second", project });
        const secondId = requireDefined(ledgerRun(), "Expected second run id");
        assert.notStrictEqual(secondId, firstId);

        assert.deepStrictEqual(
          delivered.map((item) => ({ kind: item.entry.kind, run: item.entry.run })),
          [
            { kind: "run.started", run: firstId },
            { kind: "model.turn", run: firstId },
            { kind: "run.ended", run: firstId },
          ],
        );

        stopFirst();
        assert.strictEqual(ledgerRun(), secondId);
      } finally {
        stopFirst();
        stopSecond?.();
        unsubscribe();
      }
    });
  });
});
