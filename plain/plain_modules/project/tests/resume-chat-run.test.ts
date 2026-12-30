// conformance tests of project:resume-chat-run
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { unlinkSync } from "node:fs";
import test from "node:test";
import { requireDefined, withTempDir, writeFixture } from "./support/plain.ts";
import { loadProject } from "./support/project.ts";

function deadPid(): number {
  const child = spawnSync(process.execPath, ["-e", ""]);
  return requireDefined(child.pid, "Expected spawned child PID");
}

// conformance scenario skip-live of project:resume-chat-run
void test("skip-live: skips newer live run and resumes newest ended run with only surviving chats in order", async () => {
  const { lastRun, recordRun } = await loadProject();
  await withTempDir("project-resume-chat-run-", (dir) => {
    writeFixture(dir, "config.turri.yaml", "review: true\n");
    const endedPid = deadPid();

    const aFile = writeFixture(dir, "sessions/a.jsonl", "a\n");
    const bFile = writeFixture(dir, "sessions/b.jsonl", "b\n");
    const cFile = writeFixture(dir, "sessions/c.jsonl", "c\n");
    const newFile = writeFixture(dir, "sessions/new.jsonl", "new\n");

    recordRun(dir, {
      run: "old",
      pid: endedPid,
      started: "2026-01-01T00:00:01.000Z",
      chats: [
        { id: "a", title: "A", sessionFile: aFile },
        { id: "b", title: "B", sessionFile: bFile },
        { id: "c", title: "C", sessionFile: cFile },
      ],
    });
    recordRun(dir, {
      run: "new",
      pid: process.pid,
      started: "2026-01-01T00:00:02.000Z",
      chats: [{ id: "n", title: "N", sessionFile: newFile }],
    });

    unlinkSync(bFile);

    const resumed = requireDefined(lastRun(dir), "Expected resumed run");
    assert.strictEqual(resumed.run, "old");
    assert.deepStrictEqual(
      resumed.chats.map((chat) => chat.id),
      ["a", "c"],
    );
  });
});
