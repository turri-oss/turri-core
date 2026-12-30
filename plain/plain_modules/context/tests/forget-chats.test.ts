// conformance tests of project:forget-chats
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { requireDefined, withTempDir, writeFixture } from "./support/plain.ts";
import { loadProject } from "./support/project.ts";

function deadPid(): number {
  const child = spawnSync(process.execPath, ["-e", ""]);
  return requireDefined(child.pid, "Expected spawned child PID");
}

// conformance scenario keep-adopted-session of project:forget-chats
void test("keep-adopted-session: adopting preserves conversation, closing deletes chat file and removes empty ledger", async () => {
  const { adoptRun, forgetChat, recordRun } = await loadProject();
  await withTempDir("project-forget-chats-", (dir) => {
    writeFixture(dir, "config.turri.yaml", "review: true\n");
    const endedPid = deadPid();

    const aFile = writeFixture(dir, "sessions/a.jsonl", "a\n");
    const bFile = writeFixture(dir, "sessions/b.jsonl", "b\n");

    const chatB = { id: "b", title: "B", sessionFile: bFile };
    recordRun(dir, {
      run: "old",
      pid: endedPid,
      started: "2026-01-01T00:00:01.000Z",
      chats: [{ id: "a", title: "A", sessionFile: aFile }],
    });
    recordRun(dir, {
      run: "new",
      pid: process.pid,
      started: "2026-01-01T00:00:02.000Z",
      chats: [chatB],
    });

    adoptRun(dir, "old");
    forgetChat(dir, "new", chatB);

    assert.strictEqual(existsSync(aFile), true);
    assert.strictEqual(existsSync(bFile), false);
    assert.strictEqual(existsSync(path.join(dir, ".turri", "chats.json")), false);
  });
});
