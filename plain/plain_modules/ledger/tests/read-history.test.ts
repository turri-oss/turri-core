// conformance tests of ledger:read-history
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { gzipSync } from "node:zlib";
import { listLedgerRunFiles, loadLedger, parseJsonlFile, withCwd } from "./support/ledger.ts";
import { requireDefined, withTempDir, writeFixture } from "./support/plain.ts";

// conformance scenario inclusive-history of ledger:read-history
void test("inclusive-history: reads compressed and plain files with inclusive since, run, job prefix and kind filters", async () => {
  const { readLedger } = await loadLedger();

  await withTempDir("ledger-read-inclusive-", (dir) => {
    const project = path.resolve(dir, "proj");
    const ledgerPath = path.join(project, ".turri", "ledger");
    mkdirSync(ledgerPath, { recursive: true });

    const aLines =
      [
        JSON.stringify({ v: 1, ts: "2025-12-31T23:59:59.000Z", seq: 1, run: "r", job: "ab1", kind: "model.turn" }),
        JSON.stringify({ v: 1, ts: "2026-01-01T00:00:00.000Z", seq: 2, run: "r", job: "ab2", kind: "model.turn" }),
        JSON.stringify({ v: 1, ts: "2026-01-01T00:00:00.000Z", seq: 3, run: "r", job: "xy", kind: "model.turn" }),
      ].join("\n") + "\n";

    const bLines = [JSON.stringify({ v: 1, ts: "2026-01-01T00:00:01.000Z", seq: 4, run: "r", job: "ab3", kind: "model.turn" })].join("\n") + "\n";

    writeFileSync(path.join(ledgerPath, "a.jsonl.gz"), gzipSync(Buffer.from(aLines, "utf8")));
    writeFileSync(path.join(ledgerPath, "b.jsonl"), bLines, "utf8");

    const entries = readLedger(project, {
      run: "r",
      job: "ab",
      kinds: ["model.turn"],
      since: new Date("2026-01-01T00:00:00.000Z"),
    });

    assert.deepStrictEqual(
      entries.map((entry) => entry.job),
      ["ab2", "ab3"],
    );
  });
});

// conformance scenario mixed-history of ledger:read-history
void test("mixed-history: skips invalid lines, keeps unfamiliar v1 kinds, and preserves filename then line order", async () => {
  const { readLedger } = await loadLedger();

  await withTempDir("ledger-read-mixed-", (dir) => {
    const project = path.resolve(dir, "proj");
    const ledgerPath = path.join(project, ".turri", "ledger");
    mkdirSync(ledgerPath, { recursive: true });

    const midnight = "2026-01-01T00:00:00.000Z";

    const buildInvalidLines = (baseTurn: Record<string, unknown>): string[] => {
      const { v: _v, ...missingV } = baseTurn;
      const { kind: _kind, ...missingKind } = baseTurn;
      void _v;
      void _kind;
      return [
        "   \t  ",
        '{"v":1,"kind":"model.turn"',
        "null",
        "[]",
        JSON.stringify([baseTurn]),
        "42",
        "false",
        '"a string"',
        "{}",
        JSON.stringify(missingV),
        JSON.stringify(missingKind),
        JSON.stringify({ ...baseTurn, v: 2 }),
        JSON.stringify({ ...baseTurn, v: "1" }),
        JSON.stringify({ ...baseTurn, kind: null }),
        JSON.stringify({ ...baseTurn, kind: 123 }),
        JSON.stringify({ ...baseTurn, kind: true }),
        JSON.stringify({ ...baseTurn, kind: ["model.turn"] }),
        JSON.stringify({ ...baseTurn, kind: { name: "model.turn" } }),
      ];
    };

    const a1 = { v: 1, ts: midnight, seq: 9, run: "r", job: "ab9", kind: "model.turn" };
    const a2 = { v: 1, ts: midnight, seq: 8, run: "r", job: "ab8", kind: "future.kind", extra: "kept" };
    const a3 = { v: 1, ts: midnight, seq: 7, run: "r", job: "xy7", kind: "model.turn" };

    const b1 = { v: 1, ts: midnight, seq: 6, run: "r", job: "ab6", kind: "model.turn" };
    const b2 = { v: 1, ts: midnight, seq: 5, run: "r", job: "ab5", kind: "future.kind", extra: "kept" };
    const b3 = { v: 1, ts: midnight, seq: 4, run: "r", job: "xy4", kind: "model.turn" };
    const bBare = { v: 1, kind: "future.bare" };

    const bContent = [JSON.stringify(b1), ...buildInvalidLines(b1), JSON.stringify(b2), JSON.stringify(b3), JSON.stringify(bBare)].join("\n") + "\n";
    const aContent = [JSON.stringify(a1), ...buildInvalidLines(a1), JSON.stringify(a2), JSON.stringify(a3)].join("\n") + "\n";

    // Create b.jsonl first and gzip a.jsonl.gz second.
    writeFileSync(path.join(ledgerPath, "b.jsonl"), bContent, "utf8");
    writeFileSync(path.join(ledgerPath, "a.jsonl.gz"), gzipSync(Buffer.from(aContent, "utf8")));

    const unfiltered = readLedger(project);
    assert.deepStrictEqual(unfiltered, [a1, a2, a3, b1, b2, b3, bBare]);

    const filtered = readLedger(project, {
      run: "r",
      job: "ab",
      since: new Date(midnight),
    });
    assert.deepStrictEqual(filtered, [a1, a2, b1, b2]);

    const turnsOnly = readLedger(project, {
      run: "r",
      job: "ab",
      kinds: ["model.turn"],
      since: new Date(midnight),
    });
    assert.deepStrictEqual(turnsOnly, [a1, b1]);
  });
});

// conformance scenario independent-runs of ledger:read-history
void test("independent-runs: separate runs in sibling projects keep isolated files and histories", async () => {
  const { ledgerDir, ledgerRun, readLedger, record, startLedger } = await loadLedger();

  await withTempDir("ledger-read-independent-", async (dir) => {
    const workspace = path.resolve(dir, "workspace");
    const outsideCwd = path.resolve(dir, "outside");
    const projectA = path.join(workspace, "A");
    const projectB = path.join(workspace, "B");

    writeFixture(outsideCwd, "note.txt", "outside\n");
    writeFixture(projectA, "config.turri.yaml", "conformance-tests: false\n");

    const aLedgerDir = path.join(projectA, ".turri", "ledger");
    const bLedgerDir = path.join(projectB, ".turri", "ledger");
    assert.strictEqual(ledgerDir(projectA), aLedgerDir);
    assert.strictEqual(ledgerDir(projectB), bLedgerDir);

    const runOnce = (project: string, errorText: string): string => {
      const stop = startLedger({ mode: "headless", project });
      try {
        const id = requireDefined(ledgerRun(), "Expected active run id");
        record({ kind: "planner.failed", step: "group", error: errorText }, { project });
        stop();
        return id;
      } finally {
        stop();
      }
    };

    const verifyProjectRuns = (project: string, dirPath: string, expected: Array<{ runId: string; error: string }>): void => {
      const files = listLedgerRunFiles(dirPath);
      assert.strictEqual(files.length, expected.length);

      for (const { runId, error } of expected) {
        const matchingFiles = files.filter((file) => file.includes(`-${runId}-`));
        assert.strictEqual(matchingFiles.length, 1, `Expected one file for run ${runId}`);
        const fileName = requireDefined(matchingFiles[0], `Expected file for run ${runId}`);
        const diskEntries = parseJsonlFile(path.join(dirPath, fileName));
        const filteredHistory = readLedger(project, { run: runId });

        assert.deepStrictEqual(filteredHistory, diskEntries);
        assert.deepStrictEqual(
          filteredHistory.map((e) => e.kind),
          ["run.started", "planner.failed", "run.ended"],
        );
        const failure = requireDefined(filteredHistory[1], "Expected planner.failed entry");
        assert.strictEqual(failure.kind, "planner.failed");
        assert.strictEqual(failure.error, error);
      }
    };

    await withCwd(outsideCwd, () => {
      const a1Run = runOnce(projectA, "a1");
      verifyProjectRuns(projectA, aLedgerDir, [{ runId: a1Run, error: "a1" }]);

      writeFixture(projectB, "config.turri.yaml", "conformance-tests: false\n");
      assert.deepStrictEqual(listLedgerRunFiles(bLedgerDir), []);
      assert.deepStrictEqual(readLedger(projectB), []);

      const b1Run = runOnce(projectB, "b1");
      verifyProjectRuns(projectA, aLedgerDir, [{ runId: a1Run, error: "a1" }]);
      verifyProjectRuns(projectB, bLedgerDir, [{ runId: b1Run, error: "b1" }]);

      const a2Run = runOnce(projectA, "a2");
      verifyProjectRuns(projectA, aLedgerDir, [
        { runId: a1Run, error: "a1" },
        { runId: a2Run, error: "a2" },
      ]);
      verifyProjectRuns(projectB, bLedgerDir, [{ runId: b1Run, error: "b1" }]);

      const b2Run = runOnce(projectB, "b2");
      verifyProjectRuns(projectA, aLedgerDir, [
        { runId: a1Run, error: "a1" },
        { runId: a2Run, error: "a2" },
      ]);
      verifyProjectRuns(projectB, bLedgerDir, [
        { runId: b1Run, error: "b1" },
        { runId: b2Run, error: "b2" },
      ]);

      const allA = readLedger(projectA);
      const allB = readLedger(projectB);

      assert.deepStrictEqual([...new Set(allA.map((e) => e.run))], [a1Run, a2Run]);
      assert.deepStrictEqual(
        allA.filter((e) => e.kind === "planner.failed").map((e) => e.error),
        ["a1", "a2"],
      );

      assert.deepStrictEqual([...new Set(allB.map((e) => e.run))], [b1Run, b2Run]);
      assert.deepStrictEqual(
        allB.filter((e) => e.kind === "planner.failed").map((e) => e.error),
        ["b1", "b2"],
      );
    });
  });
});
