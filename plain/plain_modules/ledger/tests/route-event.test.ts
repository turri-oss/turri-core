// conformance tests of ledger:route-event
import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { loadContext } from "./support/context.ts";
import { listLedgerRunFiles, loadLedger, parseJsonlFile, withCwd } from "./support/ledger.ts";
import { requireDefined, withTempDir, writeFixture } from "./support/plain.ts";

// conformance scenario chat-destination of ledger:route-event
void test("chat-destination: routes chat events to assigned project, explicit override, then default after clearing", async () => {
  const { inChat } = await loadContext();
  const { onLedgerEvent, record, recordChatInto, startLedger } = await loadLedger();

  await withTempDir("ledger-route-chat-", (dir) => {
    const projectA = path.resolve(dir, "A");
    const projectB = path.resolve(dir, "B");
    writeFixture(projectA, "config.turri.yaml", "conformance-tests: false\n");
    writeFixture(projectB, "config.turri.yaml", "conformance-tests: false\n");

    const turns: Array<{ project: string; chat: string | undefined }> = [];
    const unsubscribe = onLedgerEvent((entry, targetProject) => {
      if (entry.kind === "model.turn") {
        turns.push({ project: targetProject, chat: entry.chat });
      }
    });

    const stop = startLedger({ mode: "chat", project: projectA });
    try {
      recordChatInto("blue", projectB);
      inChat({ id: "blue", asking: new Set() }, () => {
        record({ kind: "model.turn" });
        record({ kind: "model.turn" }, { project: projectA });
        recordChatInto("blue", undefined);
        record({ kind: "model.turn" });
      });

      assert.deepStrictEqual(turns, [
        { project: projectB, chat: "blue" },
        { project: projectA, chat: "blue" },
        { project: projectA, chat: "blue" },
      ]);
    } finally {
      recordChatInto("blue", undefined);
      stop();
      unsubscribe();
    }
  });
});

// conformance scenario read-during-delivery of ledger:route-event
void test("read-during-delivery: synchronous subscriber sees persisted prefix in history and JSONL after each event", async () => {
  const { ledgerDir, ledgerRun, onLedgerEvent, readLedger, record, startLedger } = await loadLedger();

  await withTempDir("ledger-route-delivery-", async (dir) => {
    const unrelatedCwd = path.resolve(dir, "unrelated");
    const projectA = path.resolve(dir, "A");
    writeFixture(unrelatedCwd, "placeholder.txt", "ok\n");
    writeFixture(projectA, "config.turri.yaml", "conformance-tests: false\n");

    const aLedgerDir = path.join(projectA, ".turri", "ledger");
    assert.strictEqual(ledgerDir(projectA), aLedgerDir);

    type CapturedEntry = Parameters<Parameters<typeof onLedgerEvent>[0]>[0];
    interface Capture {
      project: string;
      delivered: CapturedEntry;
      history: CapturedEntry[];
      disk: CapturedEntry[];
    }
    const deliveredAll: Array<{ project: string; entry: CapturedEntry }> = [];
    const capturesAfterStart: Capture[] = [];

    const unsubscribe = onLedgerEvent((entry, targetProject) => {
      deliveredAll.push({ project: targetProject, entry });
      if (entry.kind === "run.started") {
        return;
      }
      const files = listLedgerRunFiles(aLedgerDir);
      assert.strictEqual(files.length, 1, "Expected exactly one JSONL file in A/.turri/ledger");
      const file = requireDefined(files[0], "Expected JSONL filename");
      capturesAfterStart.push({
        project: targetProject,
        delivered: entry,
        history: readLedger(projectA),
        disk: parseJsonlFile(path.join(aLedgerDir, file)),
      });
    });

    await withCwd(unrelatedCwd, () => {
      const stop = startLedger({ mode: "headless" });
      let runId = "";
      try {
        runId = requireDefined(ledgerRun(), "Expected active run id");
        record({ kind: "healer.failed", healer: "repair", ms: 12, error: "refused" }, { project: projectA });
        record({ kind: "provider.error", error: "overloaded", transient: true }, { project: projectA });
        record({ kind: "provider.error", error: "credit", transient: false }, { project: projectA });
        record({ kind: "history.failed", subject: "land", said: "locked", landing: true }, { project: projectA });
        record({ kind: "planner.failed", step: "group", error: "no answer" }, { project: projectA });
        stop();
      } finally {
        stop();
        unsubscribe();
      }

      assert.strictEqual(deliveredAll.length, 7);
      for (const item of deliveredAll) {
        assert.strictEqual(item.project, projectA);
      }

      const expectedKinds = ["run.started", "healer.failed", "provider.error", "provider.error", "history.failed", "planner.failed", "run.ended"];
      assert.deepStrictEqual(
        deliveredAll.map((item) => item.entry.kind),
        expectedKinds,
      );

      assert.strictEqual(capturesAfterStart.length, 6);
      const failureOrErrorKinds = new Set(["healer.failed", "provider.error", "history.failed", "planner.failed"]);
      const expectedCounts = [1, 2, 3, 4, 5, 5];

      for (let i = 0; i < capturesAfterStart.length; i += 1) {
        const cap = requireDefined(capturesAfterStart[i], `Expected capture at index ${String(i)}`);
        assert.strictEqual(cap.project, projectA);

        const expectedPrefix = deliveredAll.slice(0, i + 2).map((item) => item.entry);
        assert.deepStrictEqual(cap.history, expectedPrefix);
        assert.deepStrictEqual(cap.disk, expectedPrefix);

        const lastHistory = requireDefined(cap.history[cap.history.length - 1], "Expected last history entry");
        assert.strictEqual(lastHistory.seq, cap.delivered.seq);
        assert.strictEqual(lastHistory.run, runId);
        assert.strictEqual(cap.history[0]?.kind, "run.started");
        assert.strictEqual(cap.history[0]?.run, runId);

        const count = cap.history.filter((e) => failureOrErrorKinds.has(e.kind)).length;
        assert.strictEqual(count, expectedCounts[i]);
      }

      const finalCapture = requireDefined(capturesAfterStart[capturesAfterStart.length - 1], "Expected final capture");
      assert.strictEqual(finalCapture.delivered.kind, "run.ended");
      const finalLast = requireDefined(finalCapture.history[finalCapture.history.length - 1], "Expected final entry");
      assert.strictEqual(finalLast.kind, "run.ended");
    });
  });
});
