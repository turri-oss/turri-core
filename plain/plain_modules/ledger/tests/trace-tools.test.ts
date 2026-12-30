// conformance tests of ledger:trace-tools
import assert from "node:assert/strict";
import { mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { createFakeSession, loadLedger, type SessionEvent } from "./support/ledger.ts";
import { requireDefined, withTempDir, writeFixture } from "./support/plain.ts";
import { withEnv } from "./support/project.ts";

// conformance scenario concurrent-tools of ledger:trace-tools
void test("concurrent-tools: matches reverse-order completions to numbered tool starts with results", async () => {
  const { startDebugLog } = await loadLedger();

  await withTempDir("ledger-trace-tools-", async (dir) => {
    const project = path.resolve(dir, "proj");
    mkdirSync(path.join(project, "plain_modules"), { recursive: true });
    writeFixture(project, "config.turri.yaml", "debug: true\n");

    await withEnv({ TURRI_DEBUG: undefined }, () => {
      const { session, emit } = createFakeSession();
      const log = requireDefined(startDebugLog(session, { cwd: project, label: "tools" }), "Expected debug log to start");

      const events: SessionEvent[] = [
        {
          type: "tool_execution_start",
          toolCallId: "call-1",
          toolName: "read",
          args: { path: "a" },
        },
        {
          type: "tool_execution_start",
          toolCallId: "call-2",
          toolName: "list",
          args: { path: "b" },
        },
        {
          type: "tool_execution_end",
          toolCallId: "call-2",
          toolName: "list",
          result: { content: [{ type: "text", text: "files" }] },
          isError: false,
        },
        {
          type: "tool_execution_end",
          toolCallId: "call-1",
          toolName: "read",
          result: { content: [{ type: "text", text: "body" }] },
          isError: false,
        },
      ];

      for (const event of events) {
        emit(event);
      }

      const content = readFileSync(log.file, "utf8");

      const start1Idx = content.indexOf("→ #1 read\n  path: a\n");
      const start2Idx = content.indexOf("→ #2 list\n  path: b\n", start1Idx);
      const end2Match = /← #2 list done · [^\n]+\n    files\n/.exec(content);
      const end1Match = /← #1 read done · [^\n]+\n    body\n/.exec(content);

      assert.ok(start1Idx >= 0, `Expected start #1 read in:\n${content}`);
      assert.ok(start2Idx > start1Idx, `Expected start #2 list after #1 in:\n${content}`);
      assert.ok(end2Match !== null, `Expected completion #2 list with files in:\n${content}`);
      assert.ok(end1Match !== null, `Expected completion #1 read with body in:\n${content}`);
      assert.ok(end2Match.index > start2Idx, "Expected completion #2 after start #2");
      assert.ok(end1Match.index > end2Match.index, "Expected completion #2 before completion #1");
    });
  });
});
