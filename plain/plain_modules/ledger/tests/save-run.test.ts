// conformance tests of ledger:save-run
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { loadContext } from "./support/context.ts";
import { listLedgerRunFiles, loadLedger, parseJsonlFile, withCwd } from "./support/ledger.ts";
import { requireDefined, withTempDir, writeFixture } from "./support/plain.ts";

// conformance scenario become-project of ledger:save-run
void test("become-project: deferred default starts storage with fresh start entry once plain_modules appears", async () => {
  const { ledgerRun, onLedgerEvent, readLedger, record, startLedger } = await loadLedger();

  await withTempDir("ledger-save-become-", (dir) => {
    const projectA = path.resolve(dir, "A");
    mkdirSync(projectA, { recursive: true });

    const delivered: Array<{ entry: Parameters<Parameters<typeof onLedgerEvent>[0]>[0]; project: string }> = [];
    const unsubscribe = onLedgerEvent((entry, targetProject) => {
      delivered.push({ entry, project: targetProject });
    });

    const stop = startLedger({ mode: "chat", project: projectA });
    let runId = "";
    try {
      runId = requireDefined(ledgerRun(), "Expected active run id");
      record({ kind: "model.turn" });
      assert.deepStrictEqual(readdirSync(projectA), []);

      mkdirSync(path.join(projectA, "plain_modules"), { recursive: true });
      record({ kind: "model.compaction" });
      stop();
    } finally {
      stop();
      unsubscribe();
    }

    assert.deepStrictEqual(
      delivered.map((d) => ({ project: d.project, kind: d.entry.kind, run: d.entry.run })),
      [
        { project: projectA, kind: "run.started", run: runId },
        { project: projectA, kind: "model.turn", run: runId },
        { project: projectA, kind: "model.compaction", run: runId },
        { project: projectA, kind: "run.ended", run: runId },
      ],
    );

    const turnEntry = requireDefined(delivered[1]?.entry, "Expected delivered turn entry");
    assert.strictEqual(existsSync(path.join(projectA, ".turri", ".gitignore")), true);

    const ledgerPath = path.join(projectA, ".turri", "ledger");
    const files = listLedgerRunFiles(ledgerPath);
    assert.strictEqual(files.length, 1);
    const file = requireDefined(files[0], "Expected JSONL file");
    assert.strictEqual(file.endsWith(".jsonl"), true);

    const disk = parseJsonlFile(path.join(ledgerPath, file));
    const history = readLedger(projectA);
    assert.deepStrictEqual(history, disk);
    assert.deepStrictEqual(
      disk.map((e) => ({ kind: e.kind, run: e.run })),
      [
        { kind: "run.started", run: runId },
        { kind: "model.compaction", run: runId },
        { kind: "run.ended", run: runId },
      ],
    );
    const diskStart = requireDefined(disk[0], "Expected on-disk start entry");
    assert.ok(diskStart.seq > turnEntry.seq, `Expected fresh start seq (${String(diskStart.seq)}) > turn seq (${String(turnEntry.seq)})`);
  });
});

// conformance scenario explicit-chat-default of ledger:save-run
void test("explicit-chat-default: unrecognized default stays untouched across explicit and unnormalized chat records", async () => {
  const { inChat, reportModelEvent } = await loadContext();
  const { ledgerRun, onLedgerEvent, readLedger, record, startLedger } = await loadLedger();

  await withTempDir("ledger-save-explicit-chat-", async (dir) => {
    const workspace = path.resolve(dir, "workspace");
    const projectA = path.join(workspace, "A");
    mkdirSync(projectA, { recursive: true });

    const delivered: Array<{ entry: Parameters<Parameters<typeof onLedgerEvent>[0]>[0]; project: string }> = [];
    const unsubscribe = onLedgerEvent((entry, targetProject) => {
      delivered.push({ entry, project: targetProject });
    });

    await withCwd(workspace, () => {
      const stop = startLedger({ mode: "chat", project: projectA });
      let runId = "";
      try {
        runId = requireDefined(ledgerRun(), "Expected active run id");
        inChat({ id: "blue", asking: new Set() }, () => {
          record({ kind: "chat.opened", reopened: false }, { project: projectA });
          assert.deepStrictEqual(readdirSync(projectA), []);
          assert.deepStrictEqual(readLedger(projectA), []);

          reportModelEvent({ kind: "call", label: "talk" });
          assert.deepStrictEqual(readdirSync(projectA), []);
          assert.deepStrictEqual(readLedger(projectA), []);

          record({ kind: "chat.closed" }, { project: path.join(projectA, "..", "A") });
          assert.deepStrictEqual(readdirSync(projectA), []);
          assert.deepStrictEqual(readLedger(projectA), []);
        });
        stop();
        assert.deepStrictEqual(readdirSync(projectA), []);
        assert.deepStrictEqual(readLedger(projectA), []);
      } finally {
        stop();
        unsubscribe();
      }

      assert.strictEqual(delivered.length, 5);
      for (const item of delivered) {
        assert.strictEqual(item.project, projectA);
        assert.strictEqual(item.entry.run, runId);
      }
      assert.deepStrictEqual(
        delivered.map((d) => d.entry.kind),
        ["run.started", "chat.opened", "model.call", "chat.closed", "run.ended"],
      );
      assert.strictEqual(delivered[0]?.entry.chat, undefined);

      const opened = requireDefined(delivered[1]?.entry, "Expected chat.opened");
      assert.strictEqual(opened.kind, "chat.opened");
      assert.strictEqual(opened.reopened, false);
      assert.strictEqual(opened.chat, "blue");

      const call = requireDefined(delivered[2]?.entry, "Expected model.call");
      assert.strictEqual(call.kind, "model.call");
      assert.strictEqual(call.agent?.label, "talk");
      assert.strictEqual(call.chat, "blue");

      const closed = requireDefined(delivered[3]?.entry, "Expected chat.closed");
      assert.strictEqual(closed.kind, "chat.closed");
      assert.strictEqual(closed.chat, "blue");

      assert.strictEqual(delivered[4]?.entry.chat, undefined);
    });
  });
});

// conformance scenario assigned-chat-default of ledger:save-run
void test("assigned-chat-default: chat assignment and work place resolving to unrecognized default leave it empty", async () => {
  const { inChat, reportModelEvent, withPlace } = await loadContext();
  const { onLedgerEvent, readLedger, recordChatInto, startLedger } = await loadLedger();

  await withTempDir("ledger-save-assigned-chat-", (dir) => {
    const projectA = path.resolve(dir, "A");
    mkdirSync(projectA, { recursive: true });

    const delivered: Array<{ entry: Parameters<Parameters<typeof onLedgerEvent>[0]>[0]; project: string }> = [];
    const unsubscribe = onLedgerEvent((entry, targetProject) => {
      delivered.push({ entry, project: targetProject });
    });

    const stop = startLedger({ mode: "chat", project: projectA });
    try {
      recordChatInto("blue", path.join(projectA, "..", "A"));
      inChat({ id: "blue", asking: new Set() }, () => {
        reportModelEvent({ kind: "call", label: "assigned" });
        assert.deepStrictEqual(readdirSync(projectA), []);
        assert.deepStrictEqual(readLedger(projectA), []);

        withPlace({ project: projectA, module: "app" }, () => {
          reportModelEvent({ kind: "call", label: "placed" });
        });
        assert.deepStrictEqual(readdirSync(projectA), []);
        assert.deepStrictEqual(readLedger(projectA), []);
      });
      recordChatInto("blue", undefined);
      stop();
      assert.deepStrictEqual(readdirSync(projectA), []);
      assert.deepStrictEqual(readLedger(projectA), []);
    } finally {
      recordChatInto("blue", undefined);
      stop();
      unsubscribe();
    }

    assert.strictEqual(delivered.length, 4);
    for (const item of delivered) {
      assert.strictEqual(item.project, projectA);
    }
    assert.deepStrictEqual(
      delivered.map((d) => d.entry.kind),
      ["run.started", "model.call", "model.call", "run.ended"],
    );

    const firstCall = requireDefined(delivered[1]?.entry, "Expected first model.call");
    assert.strictEqual(firstCall.agent?.label, "assigned");
    assert.strictEqual(firstCall.chat, "blue");
    assert.strictEqual(firstCall.module, undefined);

    const secondCall = requireDefined(delivered[2]?.entry, "Expected second model.call");
    assert.strictEqual(secondCall.agent?.label, "placed");
    assert.strictEqual(secondCall.chat, "blue");
    assert.strictEqual(secondCall.module, "app");
  });
});

// conformance scenario capture-destination of ledger:save-run
void test("capture-destination: routes between empty default A and configured sibling B with storage only in B", async () => {
  const { inChat, reportModelEvent } = await loadContext();
  const { ledgerRun, onLedgerEvent, readLedger, record, recordChatInto, startLedger } = await loadLedger();

  await withTempDir("ledger-save-capture-", (dir) => {
    const projectA = path.resolve(dir, "A");
    const projectB = path.resolve(dir, "B");
    mkdirSync(projectA, { recursive: true });
    writeFixture(projectB, "config.turri.yaml", "conformance-tests: false\n");

    const delivered: Array<{ entry: Parameters<Parameters<typeof onLedgerEvent>[0]>[0]; project: string }> = [];
    const unsubscribe = onLedgerEvent((entry, targetProject) => {
      delivered.push({ entry, project: targetProject });
    });

    const stop = startLedger({ mode: "chat", project: projectA });
    let runId = "";
    try {
      runId = requireDefined(ledgerRun(), "Expected active run id");
      recordChatInto("capturing", projectB);
      inChat({ id: "capturing", asking: new Set() }, () => {
        record({ kind: "chat.opened", reopened: false }, { project: projectA });
        assert.deepStrictEqual(readdirSync(projectA), []);

        reportModelEvent({ kind: "call", label: "captured" });
        assert.deepStrictEqual(readdirSync(projectA), []);

        recordChatInto("capturing", undefined);
        reportModelEvent({ kind: "call", label: "fallback" });
        assert.deepStrictEqual(readdirSync(projectA), []);
      });
      stop();
      assert.deepStrictEqual(readdirSync(projectA), []);
    } finally {
      recordChatInto("capturing", undefined);
      stop();
      unsubscribe();
    }

    assert.deepStrictEqual(
      delivered.map((d) => ({
        project: d.project,
        kind: d.entry.kind,
        label: d.entry.agent?.label,
        chat: d.entry.chat,
      })),
      [
        { project: projectA, kind: "run.started", label: undefined, chat: undefined },
        { project: projectA, kind: "chat.opened", label: undefined, chat: "capturing" },
        { project: projectB, kind: "run.started", label: undefined, chat: undefined },
        { project: projectB, kind: "model.call", label: "captured", chat: "capturing" },
        { project: projectA, kind: "model.call", label: "fallback", chat: "capturing" },
        { project: projectA, kind: "run.ended", label: undefined, chat: undefined },
        { project: projectB, kind: "run.ended", label: undefined, chat: undefined },
      ],
    );

    assert.deepStrictEqual(readLedger(projectA), []);
    assert.strictEqual(existsSync(path.join(projectB, ".turri", ".gitignore")), true);

    const bLedgerDir = path.join(projectB, ".turri", "ledger");
    const bFiles = listLedgerRunFiles(bLedgerDir);
    assert.strictEqual(bFiles.length, 1);
    const bFile = requireDefined(bFiles[0], "Expected JSONL in B");
    assert.strictEqual(bFile.endsWith(".jsonl"), true);

    const diskB = parseJsonlFile(path.join(bLedgerDir, bFile));
    const historyB = readLedger(projectB);
    assert.deepStrictEqual(historyB, diskB);
    assert.deepStrictEqual(
      diskB.map((e) => ({ kind: e.kind, run: e.run, label: e.agent?.label, chat: e.chat })),
      [
        { kind: "run.started", run: runId, label: undefined, chat: undefined },
        { kind: "model.call", run: runId, label: "captured", chat: "capturing" },
        { kind: "run.ended", run: runId, label: undefined, chat: undefined },
      ],
    );
  });
});

// conformance scenario distinct-explicit-folder of ledger:save-run
void test("distinct-explicit-folder: empty non-default explicit destination writes storage while empty default does not", async () => {
  const { onLedgerEvent, readLedger, record, startLedger } = await loadLedger();

  await withTempDir("ledger-save-distinct-", (dir) => {
    const projectA = path.resolve(dir, "A");
    const projectB = path.resolve(dir, "B");
    mkdirSync(projectA, { recursive: true });
    mkdirSync(projectB, { recursive: true });

    const delivered: Array<{ entry: Parameters<Parameters<typeof onLedgerEvent>[0]>[0]; project: string }> = [];
    const unsubscribe = onLedgerEvent((entry, targetProject) => {
      delivered.push({ entry, project: targetProject });
    });

    const stop = startLedger({ mode: "chat", project: projectA });
    try {
      record({ kind: "model.turn" }, { project: projectA });
      record({ kind: "model.compaction" }, { project: projectB });
      stop();
    } finally {
      stop();
      unsubscribe();
    }

    assert.deepStrictEqual(readdirSync(projectA), []);
    assert.deepStrictEqual(readLedger(projectA), []);

    assert.strictEqual(existsSync(path.join(projectB, ".turri", ".gitignore")), true);
    const bLedgerDir = path.join(projectB, ".turri", "ledger");
    const bFiles = listLedgerRunFiles(bLedgerDir);
    assert.strictEqual(bFiles.length, 1);
    const bFile = requireDefined(bFiles[0], "Expected JSONL in B");
    assert.strictEqual(bFile.endsWith(".jsonl"), true);

    const diskB = parseJsonlFile(path.join(bLedgerDir, bFile));
    const historyB = readLedger(projectB);
    assert.deepStrictEqual(historyB, diskB);
    assert.deepStrictEqual(
      diskB.map((e) => e.kind),
      ["run.started", "model.compaction", "run.ended"],
    );

    assert.deepStrictEqual(
      delivered.map((d) => ({ project: d.project, kind: d.entry.kind })),
      [
        { project: projectA, kind: "run.started" },
        { project: projectA, kind: "model.turn" },
        { project: projectB, kind: "run.started" },
        { project: projectB, kind: "model.compaction" },
        { project: projectA, kind: "run.ended" },
        { project: projectB, kind: "run.ended" },
      ],
    );
  });
});

// conformance scenario configure-during-chat of ledger:save-run
void test("configure-during-chat: configuring default folder mid-chat starts disk file with fresh start after prior event", async () => {
  const { inChat, reportModelEvent } = await loadContext();
  const { ledgerRun, onLedgerEvent, readLedger, record, startLedger } = await loadLedger();

  await withTempDir("ledger-save-configure-chat-", (dir) => {
    const projectA = path.resolve(dir, "A");
    mkdirSync(projectA, { recursive: true });

    const delivered: Array<{ entry: Parameters<Parameters<typeof onLedgerEvent>[0]>[0]; project: string }> = [];
    const unsubscribe = onLedgerEvent((entry, targetProject) => {
      delivered.push({ entry, project: targetProject });
    });

    const stop = startLedger({ mode: "chat", project: projectA });
    let runId = "";
    try {
      runId = requireDefined(ledgerRun(), "Expected active run id");
      inChat({ id: "blue", asking: new Set() }, () => {
        record({ kind: "chat.opened", reopened: false }, { project: path.join(projectA, "..", "A") });
        assert.deepStrictEqual(readdirSync(projectA), []);

        reportModelEvent({ kind: "call", label: "before" });
        assert.deepStrictEqual(readdirSync(projectA), []);

        writeFixture(projectA, "config.turri.yaml", "conformance-tests: false\n");
        reportModelEvent({ kind: "call", label: "after" });
      });
      stop();
    } finally {
      stop();
      unsubscribe();
    }

    assert.deepStrictEqual(
      delivered.map((d) => ({
        project: d.project,
        kind: d.entry.kind,
        run: d.entry.run,
        label: d.entry.agent?.label,
        chat: d.entry.chat,
      })),
      [
        { project: projectA, kind: "run.started", run: runId, label: undefined, chat: undefined },
        { project: projectA, kind: "chat.opened", run: runId, label: undefined, chat: "blue" },
        { project: projectA, kind: "model.call", run: runId, label: "before", chat: "blue" },
        { project: projectA, kind: "model.call", run: runId, label: "after", chat: "blue" },
        { project: projectA, kind: "run.ended", run: runId, label: undefined, chat: undefined },
      ],
    );

    const announcedStart = requireDefined(delivered[0]?.entry, "Expected announced run.started");
    assert.strictEqual(announcedStart.kind, "run.started");
    assert.strictEqual(announcedStart.node, process.versions.node);
    assert.strictEqual(announcedStart.node.startsWith("v"), false);

    const beforeEntry = requireDefined(delivered[2]?.entry, "Expected before call entry");

    assert.strictEqual(existsSync(path.join(projectA, ".turri", ".gitignore")), true);
    const aLedgerDir = path.join(projectA, ".turri", "ledger");
    const files = listLedgerRunFiles(aLedgerDir);
    assert.strictEqual(files.length, 1);
    const file = requireDefined(files[0], "Expected JSONL in A");
    assert.strictEqual(file.endsWith(".jsonl"), true);

    const disk = parseJsonlFile(path.join(aLedgerDir, file));
    const history = readLedger(projectA);
    assert.deepStrictEqual(history, disk);
    assert.deepStrictEqual(
      disk.map((e) => ({ kind: e.kind, run: e.run, label: e.agent?.label, chat: e.chat })),
      [
        { kind: "run.started", run: runId, label: undefined, chat: undefined },
        { kind: "model.call", run: runId, label: "after", chat: "blue" },
        { kind: "run.ended", run: runId, label: undefined, chat: undefined },
      ],
    );

    const diskStart = requireDefined(disk[0], "Expected disk run.started");
    assert.strictEqual(diskStart.kind, "run.started");
    assert.ok(diskStart.seq > beforeEntry.seq, `Expected disk start seq (${String(diskStart.seq)}) > before seq (${String(beforeEntry.seq)})`);
    assert.strictEqual(diskStart.node, process.versions.node);
    assert.strictEqual(diskStart.node.startsWith("v"), false);
  });
});

// conformance scenario project-at-stop of ledger:save-run
void test("project-at-stop: becoming a project just before stop writes fresh start and end without second announcement", async () => {
  const { ledgerRun, onLedgerEvent, readLedger, record, startLedger } = await loadLedger();

  await withTempDir("ledger-save-at-stop-", (dir) => {
    const projectA = path.resolve(dir, "A");
    mkdirSync(projectA, { recursive: true });

    const delivered: Array<{ entry: Parameters<Parameters<typeof onLedgerEvent>[0]>[0]; project: string }> = [];
    const unsubscribe = onLedgerEvent((entry, targetProject) => {
      delivered.push({ entry, project: targetProject });
    });

    const stop = startLedger({ mode: "chat", project: projectA });
    let runId = "";
    try {
      runId = requireDefined(ledgerRun(), "Expected active run id");
      record({ kind: "model.turn" });
      assert.deepStrictEqual(readdirSync(projectA), []);

      mkdirSync(path.join(projectA, "plain_modules"), { recursive: true });
      stop();
    } finally {
      stop();
      unsubscribe();
    }

    assert.deepStrictEqual(
      delivered.map((d) => ({ project: d.project, kind: d.entry.kind, run: d.entry.run })),
      [
        { project: projectA, kind: "run.started", run: runId },
        { project: projectA, kind: "model.turn", run: runId },
        { project: projectA, kind: "run.ended", run: runId },
      ],
    );

    const turnEntry = requireDefined(delivered[1]?.entry, "Expected turn entry");
    const aLedgerDir = path.join(projectA, ".turri", "ledger");
    const files = listLedgerRunFiles(aLedgerDir);
    assert.strictEqual(files.length, 1);
    const file = requireDefined(files[0], "Expected JSONL in A");
    assert.strictEqual(file.endsWith(".jsonl"), true);

    const disk = parseJsonlFile(path.join(aLedgerDir, file));
    const history = readLedger(projectA);
    assert.deepStrictEqual(history, disk);
    assert.deepStrictEqual(
      disk.map((e) => ({ kind: e.kind, run: e.run })),
      [
        { kind: "run.started", run: runId },
        { kind: "run.ended", run: runId },
      ],
    );

    const diskStart = requireDefined(disk[0], "Expected disk start entry");
    assert.ok(diskStart.seq > turnEntry.seq);
  });
});

// conformance scenario queued-profiles of ledger:save-run
void test("queued-profiles: preserves standard, minimal and omitted harnessProfile across delivery, disk and history", async () => {
  const { onLedgerEvent, readLedger, record, startLedger } = await loadLedger();

  await withTempDir("ledger-save-profiles-", (dir) => {
    const project = path.resolve(dir, "proj");
    writeFixture(project, "config.turri.yaml", "conformance-tests: false\n");

    const delivered: Array<Parameters<Parameters<typeof onLedgerEvent>[0]>[0]> = [];
    const unsubscribe = onLedgerEvent((entry) => {
      delivered.push(entry);
    });

    const stop = startLedger({ mode: "headless", project });
    try {
      record({ kind: "job.queued", jobKind: "regenerate", summary: "app.plain", waitingOn: [], harnessProfile: "standard" }, { project, job: "j1" });
      record({ kind: "job.queued", jobKind: "regenerate", summary: "app.plain", waitingOn: [], harnessProfile: "minimal" }, { project, job: "j2" });
      record({ kind: "job.queued", jobKind: "regenerate", summary: "app.plain", waitingOn: [] }, { project, job: "j3" });
      stop();
    } finally {
      stop();
      unsubscribe();
    }

    const ledgerPath = path.join(project, ".turri", "ledger");
    const files = listLedgerRunFiles(ledgerPath);
    assert.strictEqual(files.length, 1);
    const file = requireDefined(files[0], "Expected JSONL file");
    const disk = parseJsonlFile(path.join(ledgerPath, file));
    const history = readLedger(project);

    const verifySequence = (entries: typeof delivered, label: string): void => {
      assert.deepStrictEqual(
        entries.map((e) => e.kind),
        ["run.started", "job.queued", "job.queued", "job.queued", "run.ended"],
        `${label}: unexpected kinds`,
      );
      const start = requireDefined(entries[0], `${label}: missing start`);
      assert.strictEqual(start.kind, "run.started");
      assert.strictEqual(start.node, process.versions.node);
      assert.strictEqual(start.node.startsWith("v"), false);

      const j1 = requireDefined(entries[1], `${label}: missing j1`);
      const j2 = requireDefined(entries[2], `${label}: missing j2`);
      const j3 = requireDefined(entries[3], `${label}: missing j3`);

      assert.strictEqual(j1.kind, "job.queued");
      assert.strictEqual(j1.job, "j1");
      assert.strictEqual(j1.jobKind, "regenerate");
      assert.strictEqual(j1.summary, "app.plain");
      assert.deepStrictEqual(j1.waitingOn, []);
      assert.strictEqual(j1.harnessProfile, "standard");

      assert.strictEqual(j2.kind, "job.queued");
      assert.strictEqual(j2.job, "j2");
      assert.strictEqual(j2.jobKind, "regenerate");
      assert.strictEqual(j2.summary, "app.plain");
      assert.deepStrictEqual(j2.waitingOn, []);
      assert.strictEqual(j2.harnessProfile, "minimal");

      assert.strictEqual(j3.kind, "job.queued");
      assert.strictEqual(j3.job, "j3");
      assert.strictEqual(j3.jobKind, "regenerate");
      assert.strictEqual(j3.summary, "app.plain");
      assert.deepStrictEqual(j3.waitingOn, []);
      assert.strictEqual(Object.prototype.hasOwnProperty.call(j3, "harnessProfile"), false);
    };

    verifySequence(delivered, "delivered");
    verifySequence(disk, "disk");
    verifySequence(history, "history");

    const queuedOnly = readLedger(project, { kinds: ["job.queued"] });
    assert.strictEqual(queuedOnly.length, 3);
    assert.deepStrictEqual(
      queuedOnly.map((e) => e.job),
      ["j1", "j2", "j3"],
    );
    const q0 = requireDefined(queuedOnly[0], "Expected filtered j1");
    const q1 = requireDefined(queuedOnly[1], "Expected filtered j2");
    const q2 = requireDefined(queuedOnly[2], "Expected filtered j3");
    assert.strictEqual(q0.kind, "job.queued");
    assert.strictEqual(q0.harnessProfile, "standard");
    assert.strictEqual(q1.kind, "job.queued");
    assert.strictEqual(q1.harnessProfile, "minimal");
    assert.strictEqual(q2.kind, "job.queued");
    assert.strictEqual(Object.prototype.hasOwnProperty.call(q2, "harnessProfile"), false);
  });
});

// conformance scenario sibling-ledgers of ledger:save-run
void test("sibling-ledgers: single run routed to sibling projects writes isolated ledgers and none at workspace root", async () => {
  const { ledgerRun, readLedger, record, startLedger } = await loadLedger();

  await withTempDir("ledger-save-sibling-", async (dir) => {
    const unrelatedCwd = path.resolve(dir, "unrelated");
    const workspace = path.resolve(dir, "workspace");
    const projectA = path.join(workspace, "A");
    const projectB = path.join(workspace, "B");

    writeFixture(unrelatedCwd, "note.txt", "ok\n");
    writeFixture(projectA, "config.turri.yaml", "conformance-tests: false\n");
    writeFixture(projectB, "config.turri.yaml", "conformance-tests: false\n");

    let runId = "";
    await withCwd(unrelatedCwd, () => {
      const stop = startLedger({ mode: "headless" });
      try {
        runId = requireDefined(ledgerRun(), "Expected active run id");
        record({ kind: "planner.failed", step: "group", error: "only-A" }, { project: projectA });
        record({ kind: "planner.failed", step: "group", error: "only-B" }, { project: projectB });
        stop();
      } finally {
        stop();
      }
    });

    assert.strictEqual(existsSync(path.join(workspace, ".turri", "ledger")), false);

    for (const [project, expectedError] of [
      [projectA, "only-A"],
      [projectB, "only-B"],
    ] as const) {
      assert.strictEqual(existsSync(path.join(project, ".turri", ".gitignore")), true);
      const ledgerPath = path.join(project, ".turri", "ledger");
      const files = listLedgerRunFiles(ledgerPath);
      assert.strictEqual(files.length, 1);
      const file = requireDefined(files[0], "Expected JSONL file");
      assert.strictEqual(file.endsWith(".jsonl"), true);

      const disk = parseJsonlFile(path.join(ledgerPath, file));
      const history = readLedger(project);
      assert.deepStrictEqual(history, disk);
      assert.deepStrictEqual(
        disk.map((e) => ({ kind: e.kind, run: e.run })),
        [
          { kind: "run.started", run: runId },
          { kind: "planner.failed", run: runId },
          { kind: "run.ended", run: runId },
        ],
      );
      const fail = requireDefined(disk[1], "Expected planner.failed");
      assert.strictEqual(fail.kind, "planner.failed");
      assert.strictEqual(fail.error, expectedError);
    }
  });
});

// conformance scenario nested-ledgers of ledger:save-run
void test("nested-ledgers: outer and inner configured projects keep completely separate ledgers", async () => {
  const { ledgerRun, readLedger, record, startLedger } = await loadLedger();

  await withTempDir("ledger-save-nested-", (dir) => {
    const outer = path.resolve(dir, "A");
    const inner = path.join(outer, "inner");
    writeFixture(outer, "config.turri.yaml", "conformance-tests: false\n");
    writeFixture(inner, "config.turri.yaml", "conformance-tests: false\n");

    const runIn = (project: string, error: string): string => {
      const stop = startLedger({ mode: "headless", project });
      try {
        const id = requireDefined(ledgerRun(), "Expected run id");
        record({ kind: "planner.failed", step: "group", error }, { project });
        stop();
        return id;
      } finally {
        stop();
      }
    };

    const outerRun = runIn(outer, "outer");
    const innerRun = runIn(inner, "inner");
    assert.notStrictEqual(outerRun, innerRun);

    for (const [project, expectedRun, otherRun, expectedError] of [
      [outer, outerRun, innerRun, "outer"],
      [inner, innerRun, outerRun, "inner"],
    ] as const) {
      const ledgerPath = path.join(project, ".turri", "ledger");
      const files = listLedgerRunFiles(ledgerPath);
      assert.strictEqual(files.length, 1);
      const file = requireDefined(files[0], "Expected JSONL file");

      const disk = parseJsonlFile(path.join(ledgerPath, file));
      const history = readLedger(project);
      assert.deepStrictEqual(history, disk);
      assert.deepStrictEqual(
        disk.map((e) => ({ kind: e.kind, run: e.run })),
        [
          { kind: "run.started", run: expectedRun },
          { kind: "planner.failed", run: expectedRun },
          { kind: "run.ended", run: expectedRun },
        ],
      );
      const fail = requireDefined(disk[1], "Expected planner.failed");
      assert.strictEqual(fail.kind, "planner.failed");
      assert.strictEqual(fail.error, expectedError);
      assert.strictEqual(
        history.some((e) => e.run === otherRun),
        false,
      );
    }
  });
});

// conformance scenario build-into-ledger of ledger:save-run
void test("build-into-ledger: project building into strict ancestor relocates ledger to ancestor state dir", async () => {
  const { ledgerRun, readLedger, record, startLedger } = await loadLedger();

  await withTempDir("ledger-save-build-into-", (dir) => {
    const workspace = path.resolve(dir, "workspace");
    const codeDir = path.join(workspace, "code");
    const plainDir = path.join(codeDir, "plain");
    writeFixture(plainDir, "config.turri.yaml", "build-into: ..\n");

    const stop = startLedger({ mode: "headless" });
    let runId = "";
    try {
      runId = requireDefined(ledgerRun(), "Expected run id");
      record({ kind: "planner.failed", step: "group", error: "built" }, { project: plainDir });
      stop();
    } finally {
      stop();
    }

    const codeLedger = path.join(codeDir, ".turri", "ledger");
    const plainLedger = path.join(plainDir, ".turri", "ledger");
    const workspaceLedger = path.join(workspace, ".turri", "ledger");

    assert.deepStrictEqual(listLedgerRunFiles(plainLedger), []);
    assert.deepStrictEqual(listLedgerRunFiles(workspaceLedger), []);

    const files = listLedgerRunFiles(codeLedger);
    assert.strictEqual(files.length, 1);
    const file = requireDefined(files[0], "Expected relocated JSONL file");

    const disk = parseJsonlFile(path.join(codeLedger, file));
    const history = readLedger(plainDir);
    assert.deepStrictEqual(history, disk);
    assert.deepStrictEqual(
      disk.map((e) => ({ kind: e.kind, run: e.run })),
      [
        { kind: "run.started", run: runId },
        { kind: "planner.failed", run: runId },
        { kind: "run.ended", run: runId },
      ],
    );
    const fail = requireDefined(disk[1], "Expected planner.failed");
    assert.strictEqual(fail.kind, "planner.failed");
    assert.strictEqual(fail.error, "built");
  });
});
