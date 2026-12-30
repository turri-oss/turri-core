import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { gzipSync } from "node:zlib";
import { afterEach, describe, expect, it } from "vitest";
import { inChat, registerSecrets, reportModelEvent, setClient, withPlace, type ChatScope } from "../../src/context/index.ts";
import { forgetSecretsForTests } from "../../src/context/masking.ts";
import * as ledgerIndex from "../../src/ledger/index.ts";
import {
  DEFAULT_LEDGER_KEEP_MB,
  firstLine,
  healing,
  LEDGER_DIR,
  ledgerDir,
  ledgerRun,
  ledgerWanted,
  onLedgerEvent,
  readLedger,
  record,
  recordChatInto,
  signatureHash,
  startLedger,
  stopLedger,
  tidy,
  type LedgerEntry,
  type LedgerEvent,
} from "../../src/ledger/ledger.ts";
import { canonicalPath } from "../../src/system/index.ts";

const tempDirs: string[] = [];
const originalTurriLedger = process.env.TURRI_LEDGER;

function makeTempDir(prefix = "turri-ledger-"): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function makeConfiguredProject(dir: string, yaml = "conformance-tests: false\n"): string {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "config.turri.yaml"), yaml, "utf8");
  return dir;
}

function makeChat(id: string): ChatScope {
  return { id, asking: new Set() };
}

afterEach(() => {
  stopLedger();
  setClient(undefined);
  forgetSecretsForTests();
  if (originalTurriLedger === undefined) {
    delete process.env.TURRI_LEDGER;
  } else {
    process.env.TURRI_LEDGER = originalTurriLedger;
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("ledger index contract", () => {
  it("exposes exact runtime exports and accepts standard, minimal and omitted harnessProfile", () => {
    const expectedExports = [
      "DEFAULT_LEDGER_KEEP_MB",
      "debugDir",
      "debugLogOf",
      "firstLine",
      "healing",
      "ledgerDir",
      "ledgerRun",
      "ledgerWanted",
      "logStamp",
      "onLedgerEvent",
      "readLedger",
      "record",
      "recordChatInto",
      "signatureHash",
      "startDebugLog",
      "startLedger",
    ];
    expect(Object.keys(ledgerIndex).sort()).toEqual(expectedExports);
    expect(DEFAULT_LEDGER_KEEP_MB).toBe(100);
    expect(LEDGER_DIR).toBe("ledger");

    const queuedStandard: LedgerEvent = {
      kind: "job.queued",
      jobKind: "regenerate",
      harnessProfile: "standard",
      summary: "app.plain",
      waitingOn: [],
    };
    const queuedMinimal: LedgerEvent = {
      kind: "job.queued",
      jobKind: "regenerate",
      harnessProfile: "minimal",
      summary: "app.plain",
      waitingOn: [],
    };
    const queuedNone: LedgerEvent = {
      kind: "job.queued",
      jobKind: "regenerate",
      summary: "app.plain",
      waitingOn: [],
    };
    expect([queuedStandard.harnessProfile, queuedMinimal.harnessProfile, queuedNone.harnessProfile]).toEqual(["standard", "minimal", undefined]);
  });
});

describe("summarize-failure", () => {
  it("fingerprints signatures with 12 lowercase SHA-1 hex digits and shortens first lines", () => {
    expect(signatureHash("abc")).toBe("a9993e364706");
    expect(firstLine("  hello\nnext", 4)).toBe("hel…");
    expect(firstLine("  exact\nsecond", 5)).toBe("exact");
    expect(firstLine("a".repeat(250))).toBe(`${"a".repeat(199)}…`);
    expect(firstLine("single line")).toBe("single line");
  });
});

describe("track-run", () => {
  it("checks TURRI_LEDGER, tracks active runs, replaces runs and isolates stale stoppers", () => {
    delete process.env.TURRI_LEDGER;
    expect(ledgerWanted()).toBe(true);
    process.env.TURRI_LEDGER = "OFF";
    expect(ledgerWanted()).toBe(true);
    process.env.TURRI_LEDGER = "off";
    expect(ledgerWanted()).toBe(false);

    const project = makeConfiguredProject(join(makeTempDir(), "proj"));
    const heard: Array<{ entry: LedgerEntry; project: string }> = [];
    const unsub = onLedgerEvent((entry, p) => {
      heard.push({ entry, project: p });
    });
    // Duplicate subscription delivers once, and a throwing subscriber does not break delivery.
    const throwing = () => {
      throw new Error("boom");
    };
    const unsubThrow = onLedgerEvent(throwing);
    onLedgerEvent(throwing);

    try {
      const stopFirst = startLedger({ mode: "first", project });
      const firstId = ledgerRun();
      expect(firstId).toBeDefined();
      expect(firstId).toHaveLength(8);

      record({ kind: "model.turn" });

      const stopSecond = startLedger({ mode: "second", project });
      const secondId = ledgerRun();
      expect(secondId).toBeDefined();
      expect(secondId).not.toBe(firstId);

      // Stopping first again leaves second active.
      stopFirst();
      expect(ledgerRun()).toBe(secondId);

      // Unused second run produces no entries when stopped.
      stopSecond();
      expect(ledgerRun()).toBeUndefined();
    } finally {
      unsub();
      unsubThrow();
    }

    expect(heard.map((item) => item.entry.kind)).toEqual(["run.started", "model.turn", "run.ended"]);
    const start = heard[0]?.entry;
    expect(start?.kind).toBe("run.started");
    if (start?.kind === "run.started") {
      expect(start.mode).toBe("first");
      expect(start.pid).toBe(process.pid);
      expect(start.platform).toBe(process.platform);
      expect(start.node).toBe(process.versions.node);
      expect(start.node.startsWith("v")).toBe(false);
    }
    expect(heard.every((item) => item.project === resolve(project))).toBe(true);
  });
});

describe("route-event and record-model", () => {
  it("routes by explicit > work > chat assignment > default, masks secrets and preserves harnessProfile", () => {
    const root = makeTempDir();
    const projectA = makeConfiguredProject(join(root, "A"));
    const projectB = makeConfiguredProject(join(root, "B"));
    const heard: Array<{ entry: LedgerEntry; project: string }> = [];
    const unsub = onLedgerEvent((entry, p) => {
      heard.push({ entry, project: p });
    });

    registerSecrets({ TOP_SECRET: "super-secret-value" });

    try {
      const stop = startLedger({ mode: "chat", project: projectA });
      const blue = makeChat("blue");
      recordChatInto("blue", projectB);

      inChat(blue, () => {
        record({ kind: "model.turn" });
        record({ kind: "model.turn" }, { project: projectA });
        recordChatInto("blue", undefined);
        record({ kind: "model.turn" });

        // Event field overrides placement module; secret masked in values but not keys or placement.
        withPlace({ project: projectA, module: "super-secret-value" }, () => {
          record(
            {
              kind: "notice.put",
              notice: "leaked super-secret-value",
              severity: "warn",
              module: "override-mod",
            },
            { job: "job-super-secret-value" },
          );
        });
      });

      // Queued jobs with standard, minimal and omitted harnessProfile.
      record({ kind: "job.queued", jobKind: "regenerate", harnessProfile: "standard", summary: "app.plain", waitingOn: [] }, { job: "j1" });
      record({ kind: "job.queued", jobKind: "regenerate", harnessProfile: "minimal", summary: "app.plain", waitingOn: [] }, { job: "j2" });
      record({ kind: "job.queued", jobKind: "regenerate", summary: "app.plain", waitingOn: [] }, { job: "j3" });

      stop();
    } finally {
      unsub();
    }

    const turns = heard.filter((h) => h.entry.kind === "model.turn");
    expect(turns.map((t) => canonicalPath(t.project))).toEqual([canonicalPath(projectB), canonicalPath(projectA), canonicalPath(projectA)]);
    expect(turns.every((t) => t.entry.chat === "blue")).toBe(true);

    const notice = heard.find((h) => h.entry.kind === "notice.put")?.entry;
    expect(notice?.kind).toBe("notice.put");
    if (notice?.kind === "notice.put") {
      expect(notice.notice).toBe("leaked [TOP_SECRET]");
      expect(notice.module).toBe("override-mod");
      expect(notice.job).toBe("job-super-secret-value");
    }

    const queued = readLedger(projectA, { kinds: ["job.queued"] });
    expect(queued).toHaveLength(3);
    expect(queued.map((e) => e.job)).toEqual(["j1", "j2", "j3"]);
    if (queued[0]?.kind === "job.queued" && queued[1]?.kind === "job.queued" && queued[2]?.kind === "job.queued") {
      expect(queued[0].harnessProfile).toBe("standard");
      expect(queued[1].harnessProfile).toBe("minimal");
      expect("harnessProfile" in queued[2]).toBe(false);
    }
  });

  it("records all model event kinds from context reports", () => {
    const project = makeConfiguredProject(join(makeTempDir(), "proj"));
    const heard: LedgerEntry[] = [];
    const unsub = onLedgerEvent((entry) => {
      heard.push(entry);
    });

    try {
      const stop = startLedger({ mode: "chat", project });
      reportModelEvent({
        kind: "call",
        role: "coding",
        label: "writer",
        model: "p/m",
        ms: 42,
        usage: { input: 10, output: 5, cacheRead: 0, cacheWrite: 0, cost: 0.01 },
      });
      reportModelEvent({ kind: "turn" });
      reportModelEvent({ kind: "compaction", label: "compactor" });
      reportModelEvent({
        kind: "provider_retry",
        label: "writer",
        attempt: 2,
        of: 4,
        waitMs: 75,
        error: "slow\nlater",
      });
      reportModelEvent({ kind: "provider_stall" });
      reportModelEvent({ kind: "stopped", reason: "timeout\nextra" });
      stop();
    } finally {
      unsub();
    }

    const kinds = heard.map((e) => e.kind);
    expect(kinds).toEqual(["run.started", "model.call", "model.turn", "model.compaction", "provider.retry", "provider.stall", "turn.stopped", "run.ended"]);

    const turn = heard[2];
    expect(turn && "agent" in turn).toBe(false);

    const retry = heard[4];
    expect(retry?.kind).toBe("provider.retry");
    if (retry?.kind === "provider.retry") {
      expect(retry.error).toBe("slow");
      expect(retry.attempt).toBe(2);
      expect(retry.of).toBe(4);
      expect(retry.waitMs).toBe(75);
      expect(retry.agent).toEqual({ label: "writer" });
    }

    const stall = heard[5];
    expect(stall?.kind).toBe("provider.stall");
    if (stall?.kind === "provider.stall") {
      expect(stall.waitMs).toBe(0);
    }

    const stopped = heard[6];
    expect(stopped?.kind).toBe("turn.stopped");
    if (stopped?.kind === "turn.stopped") {
      expect(stopped.reason).toBe("timeout");
    }
  });
});

describe("record-healing", () => {
  it("runs healers outside and inside a run, recording findings and failures", async () => {
    const outside = await healing("offline", async () => 42);
    expect(outside).toBe(42);

    const project = makeConfiguredProject(join(makeTempDir(), "proj"));
    const heard: LedgerEntry[] = [];
    const unsub = onLedgerEvent((entry) => {
      heard.push(entry);
    });

    try {
      const stop = startLedger({ mode: "chat", project });
      const res = await healing(
        "check",
        async () => 7,
        () => "fixed\ndetails",
      );
      expect(res).toBe(7);

      let calledFound = false;
      const undefRes = await healing(
        "empty",
        async () => undefined,
        () => {
          calledFound = true;
          return "never";
        },
      );
      expect(undefRes).toBeUndefined();
      expect(calledFound).toBe(false);

      const failedWork = await healing("broken", async () => {
        throw new Error("boom\nstack");
      });
      expect(failedWork).toBeUndefined();

      const failedFound = await healing(
        "bad-found",
        async () => "ok",
        () => {
          throw "not-an-error";
        },
      );
      expect(failedFound).toBeUndefined();
      stop();
    } finally {
      unsub();
    }

    const checkEnded = heard.find((e) => e.kind === "healer.ended" && e.healer === "check");
    expect(checkEnded?.kind === "healer.ended" ? checkEnded.found : undefined).toBe("fixed");

    const emptyEnded = heard.find((e) => e.kind === "healer.ended" && e.healer === "empty");
    expect(emptyEnded && "found" in emptyEnded).toBe(false);

    const brokenFailed = heard.find((e) => e.kind === "healer.failed" && e.healer === "broken");
    expect(brokenFailed?.kind === "healer.failed" ? brokenFailed.error : undefined).toBe("boom");

    const foundFailed = heard.find((e) => e.kind === "healer.failed" && e.healer === "bad-found");
    expect(foundFailed?.kind === "healer.failed" ? foundFailed.error : undefined).toBe("not-an-error");
  });
});

describe("save-run, read-history and limit-history", () => {
  it("defers unrecognized default projects until they become projects and supports synchronous reads during delivery", () => {
    const root = makeTempDir();
    const emptyA = join(root, "A");
    const explicitB = join(root, "B");
    mkdirSync(emptyA, { recursive: true });
    mkdirSync(explicitB, { recursive: true });

    const heard: Array<{ entry: LedgerEntry; project: string; diskCount: number }> = [];
    const unsub = onLedgerEvent((entry, project) => {
      const diskCount = entry.kind === "run.started" ? 0 : readLedger(project).length;
      heard.push({ entry, project, diskCount });
    });

    try {
      const stop = startLedger({ mode: "chat", project: emptyA });
      record({ kind: "model.turn" });
      expect(readdirSync(emptyA)).toEqual([]);
      expect(readLedger(emptyA)).toEqual([]);

      // Distinct explicit folder needs no project marker.
      record({ kind: "model.compaction" }, { project: explicitB });
      expect(existsSync(join(explicitB, ".turri", ".gitignore"))).toBe(true);

      // Now emptyA becomes a project mid-run.
      mkdirSync(join(emptyA, "plain_modules"));
      record({ kind: "model.compaction" });
      stop();
    } finally {
      unsub();
    }

    const aHeard = heard.filter((h) => canonicalPath(h.project) === canonicalPath(emptyA));
    expect(aHeard.map((h) => h.entry.kind)).toEqual(["run.started", "model.turn", "model.compaction", "run.ended"]);
    expect(aHeard[2]?.diskCount).toBe(2); // fresh start + compaction already on disk during delivery
    expect(aHeard[3]?.diskCount).toBe(3); // fresh start + compaction + end

    const aDisk = readLedger(emptyA);
    expect(aDisk.map((e) => e.kind)).toEqual(["run.started", "model.compaction", "run.ended"]);
    expect(aDisk[0]!.seq).toBeGreaterThan(aHeard[1]!.entry.seq);

    const bDisk = readLedger(explicitB);
    expect(bDisk.map((e) => e.kind)).toEqual(["run.started", "model.compaction", "run.ended"]);
  });

  it("relocates ledger to parent for build-into: .. and warns once on write failure", () => {
    const root = makeTempDir();
    const codeDir = join(root, "code");
    const plainDir = makeConfiguredProject(join(codeDir, "plain"), "build-into: ..\n");

    const stop = startLedger({ mode: "regenerate" });
    record({ kind: "planner.failed", step: "group", error: "built" }, { project: plainDir });
    stop();

    expect(canonicalPath(ledgerDir(plainDir))).toBe(canonicalPath(join(codeDir, ".turri", "ledger")));
    expect(existsSync(join(plainDir, ".turri", "ledger"))).toBe(false);
    expect(readLedger(plainDir).map((e) => e.kind)).toEqual(["run.started", "planner.failed", "run.ended"]);

    // Storage failure warns once and continues delivery.
    const blocked = makeConfiguredProject(join(root, "blocked"));
    writeFileSync(join(blocked, ".turri"), "file-blocking-dir", "utf8");
    const warnings: string[] = [];
    const delivered: string[] = [];
    const unsub = onLedgerEvent((entry) => {
      delivered.push(entry.kind);
    });
    try {
      const stopBlocked = startLedger({
        mode: "chat",
        project: blocked,
        warn: (msg) => warnings.push(msg),
      });
      record({ kind: "model.turn" });
      record({ kind: "model.compaction" });
      stopBlocked();
    } finally {
      unsub();
    }
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain(`turri's ledger for ${resolve(blocked)} cannot be written:`);
    expect(delivered).toEqual(["run.started", "model.turn", "model.compaction", "run.ended"]);
  });

  it("reads mixed plain and gzipped history with filters and skips malformed lines independently", () => {
    const project = makeConfiguredProject(join(makeTempDir(), "proj"));
    const dir = ledgerDir(project);
    mkdirSync(dir, { recursive: true });

    const tsMidnight = "2026-01-01T00:00:00.000Z";
    const tsBefore = "2025-12-31T23:59:59.000Z";
    const tsAfter = "2026-01-01T00:00:01.000Z";

    const linesA = [
      JSON.stringify({ v: 1, ts: tsBefore, seq: 1, run: "r", job: "ab1", kind: "model.turn" }),
      "   ",
      "{bad json",
      "null",
      "[]",
      "42",
      JSON.stringify({ v: 2, ts: tsMidnight, seq: 2, run: "r", kind: "model.turn" }),
      JSON.stringify({ v: 1, ts: tsMidnight, seq: 3, run: "r", job: "ab2", kind: "model.turn" }),
      JSON.stringify({ v: 1, ts: tsMidnight, seq: 4, run: "r", job: "ab8", kind: "future.kind", extra: "kept" }),
    ].join("\n");

    const linesB = [
      JSON.stringify({ v: 1, ts: tsMidnight, seq: 5, run: "r", job: "xy", kind: "model.turn" }),
      JSON.stringify({ v: 1, ts: tsAfter, seq: 6, run: "r", job: "ab3", kind: "model.turn" }),
      JSON.stringify({ v: 1, kind: "future.bare" }),
    ].join("\n");

    writeFileSync(join(dir, "b.jsonl"), `${linesB}\n`, "utf8");
    writeFileSync(join(dir, "a.jsonl.gz"), gzipSync(Buffer.from(`${linesA}\n`, "utf8")));
    writeFileSync(join(dir, "corrupt.jsonl.gz"), Buffer.from("not-gzip"));

    const all = readLedger(project);
    expect(all.map((e) => e.kind)).toEqual(["model.turn", "model.turn", "future.kind", "model.turn", "model.turn", "future.bare"]);

    const filtered = readLedger(project, {
      run: "r",
      job: "ab",
      kinds: ["model.turn"],
      since: new Date(tsMidnight),
    });
    expect(filtered.map((e) => e.job)).toEqual(["ab2", "ab3"]);
    expect(readLedger(project, { kinds: [] })).toEqual([]);
  });

  it("compresses inactive runs, protects live/unidentified plain files and respects zero retention", () => {
    const root = makeTempDir();
    const project = makeConfiguredProject(join(root, "zero"), "ledger-keep: 0\n");
    const dir = ledgerDir(project);
    mkdirSync(dir, { recursive: true });

    writeFileSync(join(dir, "old.jsonl.gz"), gzipSync(Buffer.from('{"v":1,"kind":"model.turn"}\n')));
    writeFileSync(join(dir, "live.jsonl"), '{"v":1,"kind":"model.turn"}\n', "utf8");
    writeFileSync(join(dir, `2026-01-01-dead-p999999.jsonl`), '{"v":1,"kind":"model.turn"}\n', "utf8");
    writeFileSync(join(dir, `2026-01-01-mine-p${process.pid}.jsonl`), '{"v":1,"kind":"model.turn"}\n', "utf8");

    const stop = startLedger({ mode: "chat", project });
    record({ kind: "model.turn" });
    stop();

    const remaining = readdirSync(dir).sort();
    expect(remaining).toEqual([`2026-01-01-mine-p${process.pid}.jsonl`, "live.jsonl"]);

    // Direct tidy test: compresses dead pid plain file and prunes oldest unprotected when over budget.
    const tidyDir = join(root, "tidy");
    mkdirSync(tidyDir, { recursive: true });
    const bigPayload = "x".repeat(4000);
    writeFileSync(join(tidyDir, "2026-01-01-a-p999999.jsonl"), `${bigPayload}\n`, "utf8");
    writeFileSync(join(tidyDir, "2026-01-02-b-p999999.jsonl"), `${bigPayload}\n`, "utf8");
    tidy(tidyDir, 60);
    const afterTidy = readdirSync(tidyDir).sort();
    expect(afterTidy.every((f) => f.endsWith(".jsonl.gz"))).toBe(true);
    expect(afterTidy.length).toBeLessThanOrEqual(1);
  });
});
