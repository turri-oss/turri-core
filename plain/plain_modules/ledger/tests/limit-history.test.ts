// conformance tests of ledger:limit-history
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { gzipSync } from "node:zlib";
import { listLedgerRunFiles, loadLedger } from "./support/ledger.ts";
import { withTempDir, writeFixture } from "./support/plain.ts";

// conformance scenario no-retention of ledger:limit-history
void test("no-retention: ledger-keep 0 prunes eligible compressed files, protects suffixless plain files, and writes no new file", async () => {
  const { ledgerDir, record, startLedger } = await loadLedger();

  await withTempDir("ledger-limit-zero-", (dir) => {
    const project = path.resolve(dir, "proj");
    writeFixture(project, "config.turri.yaml", "ledger-keep: 0\n");

    const ledgerPath = ledgerDir(project);
    mkdirSync(ledgerPath, { recursive: true });
    writeFileSync(
      path.join(ledgerPath, "old.jsonl.gz"),
      gzipSync(Buffer.from(`${JSON.stringify({ v: 1, ts: "2026-01-01T00:00:00.000Z", seq: 1, run: "old", kind: "model.turn" })}\n`, "utf8")),
    );
    writeFileSync(
      path.join(ledgerPath, "live.jsonl"),
      `${JSON.stringify({ v: 1, ts: "2026-01-01T00:00:01.000Z", seq: 2, run: "live", kind: "model.turn" })}\n`,
      "utf8",
    );

    const stop = startLedger({ mode: "headless", project });
    try {
      record({ kind: "model.turn" });
      stop();
    } finally {
      stop();
    }

    assert.deepStrictEqual(listLedgerRunFiles(ledgerPath), ["live.jsonl"]);
  });
});

// conformance scenario zero-retention-is-local of ledger:limit-history
void test("zero-retention-is-local: zero retention in sibling B prunes only B and leaves sibling A byte-for-byte unchanged", async () => {
  const { readLedger, record, startLedger } = await loadLedger();

  await withTempDir("ledger-limit-local-", (dir) => {
    const workspace = path.resolve(dir, "workspace");
    const projectA = path.join(workspace, "A");
    const projectB = path.join(workspace, "B");
    writeFixture(projectA, "config.turri.yaml", "conformance-tests: false\n");
    writeFixture(projectB, "config.turri.yaml", "ledger-keep: 0\n");

    const aLedgerPath = path.join(projectA, ".turri", "ledger");
    const bLedgerPath = path.join(projectB, ".turri", "ledger");
    mkdirSync(aLedgerPath, { recursive: true });
    mkdirSync(bLedgerPath, { recursive: true });

    const oldAEntry = {
      v: 1,
      ts: "2025-01-01T00:00:00.000Z",
      seq: 1,
      run: "olderA",
      kind: "planner.failed",
      step: "group",
      error: "older",
    };
    writeFileSync(path.join(aLedgerPath, "2025-01-01T00-00-00-000Z-olderA-p999999.jsonl.gz"), gzipSync(Buffer.from(`${JSON.stringify(oldAEntry)}\n`, "utf8")));

    const stopA = startLedger({ mode: "headless", project: projectA });
    try {
      record({ kind: "planner.failed", step: "group", error: "keep" }, { project: projectA });
      stopA();
    } finally {
      stopA();
    }

    const aFilesBefore = listLedgerRunFiles(aLedgerPath);
    assert.strictEqual(aFilesBefore.length, 2);
    const aBytesBefore = new Map<string, Buffer>(aFilesBefore.map((name) => [name, readFileSync(path.join(aLedgerPath, name))]));
    const aHistoryBefore = readLedger(projectA);
    assert.strictEqual(
      aHistoryBefore.some((e) => e.run === "olderA"),
      true,
    );
    assert.strictEqual(
      aHistoryBefore.some((e) => e.kind === "planner.failed" && e.error === "keep"),
      true,
    );

    const oldBEntry = {
      v: 1,
      ts: "2025-01-01T00:00:00.000Z",
      seq: 1,
      run: "olderB",
      kind: "planner.failed",
      step: "group",
      error: "prune-me",
    };
    writeFileSync(path.join(bLedgerPath, "2025-01-01T00-00-00-000Z-olderB-p999999.jsonl.gz"), gzipSync(Buffer.from(`${JSON.stringify(oldBEntry)}\n`, "utf8")));

    const stopB = startLedger({ mode: "headless", project: projectB });
    try {
      record({ kind: "planner.failed", step: "group", error: "drop-me" }, { project: projectB });
      stopB();
    } finally {
      stopB();
    }

    assert.deepStrictEqual(listLedgerRunFiles(bLedgerPath), []);
    assert.deepStrictEqual(readLedger(projectB), []);

    const aFilesAfter = listLedgerRunFiles(aLedgerPath);
    assert.deepStrictEqual(aFilesAfter, aFilesBefore);
    for (const name of aFilesBefore) {
      const before = aBytesBefore.get(name);
      const after = readFileSync(path.join(aLedgerPath, name));
      assert.ok(before !== undefined && before.equals(after), `Expected ${name} in A to remain byte-for-byte unchanged`);
    }
    assert.deepStrictEqual(readLedger(projectA), aHistoryBefore);
    assert.strictEqual(existsSync(path.join(workspace, ".turri", "ledger")), false);
  });
});
