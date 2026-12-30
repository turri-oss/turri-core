// conformance tests of project:save-chat-runs
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { requireDefined, withTempDir, writeFixture } from "./support/plain.ts";
import { loadProject } from "./support/project.ts";

function deadPid(): number {
  const child = spawnSync(process.execPath, ["-e", ""]);
  return requireDefined(child.pid, "Expected spawned child PID");
}

// conformance scenario prune-ended-run of project:save-chat-runs
void test("prune-ended-run: retains newest five ended runs and deletes only the pruned run's conversation", async () => {
  const { recordRun } = await loadProject();
  await withTempDir("project-save-chat-runs-", (dir) => {
    writeFixture(dir, "config.turri.yaml", "review: true\n");
    const endedPid = deadPid();

    const sessionFiles: string[] = [];
    for (let i = 1; i <= 6; i += 1) {
      const sessionFile = writeFixture(dir, `sessions/chat-${String(i)}.jsonl`, `chat ${String(i)}\n`);
      sessionFiles.push(sessionFile);
      recordRun(dir, {
        run: `run-${String(i)}`,
        pid: endedPid,
        started: `2026-01-01T00:00:0${String(i)}.000Z`,
        chats: [{ id: `c-${String(i)}`, title: `Chat ${String(i)}`, sessionFile }],
      });
    }

    const ledgerPath = path.join(dir, ".turri", "chats.json");
    const saved = JSON.parse(readFileSync(ledgerPath, "utf8")) as { runs: Array<{ run: string }> };
    assert.deepStrictEqual(
      saved.runs.map((entry) => entry.run),
      ["run-6", "run-5", "run-4", "run-3", "run-2"],
    );

    assert.strictEqual(existsSync(requireDefined(sessionFiles[0], "Expected session 1")), false);
    for (let i = 1; i < 6; i += 1) {
      assert.strictEqual(existsSync(requireDefined(sessionFiles[i], `Expected session ${String(i + 1)}`)), true);
    }
  });
});
