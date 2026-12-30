// conformance tests of context:clean-pulse-files
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { loadContext } from "./support/context.ts";
import { withTempDir, writeFixture } from "./support/plain.ts";
import { withEnv } from "./support/project.ts";

// conformance scenario clean-by-lane of context:clean-pulse-files
void test("clean-by-lane: removes tracked job files, tip scratch copies, and other lanes' node_modules when debug is off", async () => {
  const { pulseEnded, pulseWrote } = await loadContext();

  await withTempDir("context-clean-by-lane-", async (dir) => {
    const turriHome = path.join(dir, "home");
    const project = path.join(dir, "proj");
    writeFixture(project, "config.turri.yaml", "debug: false\n");

    const baseLane = path.join(project, "plain_modules", "base");
    const tipLane = path.join(project, "plain_modules", "tip");

    const jobLog = writeFixture(project, ".turri/debug/job-j.log", "job j\n");
    const otherJobLog = writeFixture(project, ".turri/debug/job-other.log", "job other\n");

    const tipTmpDir = path.join(project, "plain_modules", ".turri", "tmp", "tip");
    const tipMementoDir = path.join(project, "plain_modules", ".turri", "memento", "tip");
    writeFixture(project, "plain_modules/.turri/tmp/tip/scratch.txt", "tmp\n");
    writeFixture(project, "plain_modules/.turri/memento/tip/copy.plain", "memento\n");

    const baseNodeModules = path.join(baseLane, "code", "node_modules");
    const tipNodeModules = path.join(tipLane, "code", "node_modules");
    writeFixture(project, "plain_modules/base/code/node_modules/pkg/index.js", "");
    writeFixture(project, "plain_modules/tip/code/node_modules/pkg/index.js", "");

    pulseWrote(jobLog, "J");
    pulseWrote(otherJobLog, "OTHER");

    const kept = await withEnv({ TURRI_HOME: turriHome, TURRI_DEBUG: undefined }, () =>
      pulseEnded({
        job: "J",
        project,
        module: "tip",
        lanes: [baseLane, tipLane],
      }),
    );

    assert.strictEqual(kept, false);
    assert.strictEqual(existsSync(jobLog), false);
    assert.strictEqual(existsSync(tipTmpDir), false);
    assert.strictEqual(existsSync(tipMementoDir), false);
    assert.strictEqual(existsSync(otherJobLog), true);
    assert.strictEqual(existsSync(baseNodeModules), false);
    assert.strictEqual(existsSync(tipNodeModules), true);
  });
});
