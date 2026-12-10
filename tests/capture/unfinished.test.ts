import { mkdirSync, mkdtempSync, realpathSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { captureReportFile, captureUnfinished } from "../../src/capture/capture.ts";

describe("a capture's report", () => {
  let plainDir: string;
  beforeEach(() => {
    plainDir = realpathSync(mkdtempSync(join(tmpdir(), "turri-capture-report-")));
    mkdirSync(join(plainDir, ".turri", "capture"), { recursive: true });
  });
  afterEach(() => rmSync(plainDir, { recursive: true, force: true }));

  it("is this run's when written as it starts, though the file's time is behind the clock - an earlier run's when it is older", () => {
    const report = captureReportFile(plainDir);
    const stale = `The report in ${report} is an earlier run's: write this run's.`;
    writeFileSync(report, "# Captured app\n");
    const since = Date.now();
    // As a filesystem keeping whole seconds stamps a file written just after the run started - or Linux's coarse clock.
    const justBefore = new Date(since - 1_000);
    utimesSync(report, justBefore, justBefore);
    expect(captureUnfinished(plainDir, { since })).not.toContain(stale);
    const anHourAgo = new Date(since - 60 * 60 * 1000);
    utimesSync(report, anHourAgo, anHourAgo);
    expect(captureUnfinished(plainDir, { since })).toContain(stale);
  });

  it("requires only the unit testing script when conformance tests are off in the captured project", () => {
    writeFileSync(captureReportFile(plainDir), "# Captured app\n");
    writeFileSync(join(plainDir, "config.turri.yaml"), "conformance-tests: false\ncapture-conformance: false\n");
    writeFileSync(
      join(plainDir, "app.plain"),
      "***implementation reqs***\n\n- :Implementation: is Python.\n\n***functional specs***\n\n# greet\nSay hello.\n",
    );
    const missingUnit = captureUnfinished(plainDir);
    expect(missingUnit).toHaveLength(1);
    expect(missingUnit[0]).toContain("unit testing script");
    expect(missingUnit.join("\n")).not.toContain("conformance testing script");

    mkdirSync(join(plainDir, "test_scripts"), { recursive: true });
    writeFileSync(join(plainDir, "test_scripts", "run_unittests_python.sh"), "#!/usr/bin/env bash\nexit 0\n");
    expect(captureUnfinished(plainDir)).toEqual([]);
  });
});
