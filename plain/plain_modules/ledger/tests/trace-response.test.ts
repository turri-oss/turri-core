// conformance tests of ledger:trace-response
import assert from "node:assert/strict";
import { mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { createFakeSession, loadLedger, type SessionEvent } from "./support/ledger.ts";
import { requireDefined, withTempDir, writeFixture } from "./support/plain.ts";
import { withEnv } from "./support/project.ts";

// conformance scenario response-blocks of ledger:trace-response
void test("response-blocks: logs thinking from end content, reply once despite delta+end, and assistant stop in order", async () => {
  const { startDebugLog } = await loadLedger();

  await withTempDir("ledger-trace-response-", async (dir) => {
    const project = path.resolve(dir, "proj");
    mkdirSync(path.join(project, "plain_modules"), { recursive: true });
    writeFixture(project, "config.turri.yaml", "debug: true\n");

    await withEnv({ TURRI_DEBUG: undefined }, () => {
      const { session, emit } = createFakeSession();
      const log = requireDefined(startDebugLog(session, { cwd: project, label: "responder" }), "Expected debug log to start");

      const partialMessage = {
        role: "assistant" as const,
        content: [],
        api: "anthropic-messages" as const,
        provider: "anthropic",
        model: "claude-test",
        usage: {
          input: 0,
          output: 0,
          cacheRead: 0,
          cacheWrite: 0,
          totalTokens: 0,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
        },
        stopReason: "stop" as const,
        timestamp: Date.now(),
      };

      const events: SessionEvent[] = [
        {
          type: "message_update",
          message: partialMessage,
          assistantMessageEvent: { type: "thinking_start", contentIndex: 0, partial: partialMessage },
        },
        {
          type: "message_update",
          message: partialMessage,
          assistantMessageEvent: { type: "thinking_end", contentIndex: 0, content: "idea", partial: partialMessage },
        },
        {
          type: "message_update",
          message: partialMessage,
          assistantMessageEvent: { type: "text_start", contentIndex: 1, partial: partialMessage },
        },
        {
          type: "message_update",
          message: partialMessage,
          assistantMessageEvent: { type: "text_delta", contentIndex: 1, delta: "yes", partial: partialMessage },
        },
        {
          type: "message_update",
          message: partialMessage,
          assistantMessageEvent: { type: "text_end", contentIndex: 1, content: "yes", partial: partialMessage },
        },
        {
          type: "message_end",
          message: partialMessage,
        },
      ];

      for (const event of events) {
        emit(event);
      }

      const content = readFileSync(log.file, "utf8");

      const thinkingHeadingIdx = content.indexOf("thinking\nidea\n");
      const replyHeadingIdx = content.indexOf("reply\nyes\n", thinkingHeadingIdx);
      const endResponseIdx = content.indexOf("end of response · stop: stop", replyHeadingIdx);

      assert.ok(thinkingHeadingIdx >= 0, `Expected thinking block with idea in:\n${content}`);
      assert.ok(replyHeadingIdx > thinkingHeadingIdx, `Expected reply block with yes after thinking in:\n${content}`);
      assert.ok(endResponseIdx > replyHeadingIdx, `Expected end of response after reply in:\n${content}`);

      const replySection = content.slice(replyHeadingIdx, endResponseIdx);
      assert.strictEqual(replySection.split("yes").length - 1, 1, `Expected reply 'yes' to appear once, got:\n${replySection}`);
    });
  });
});
