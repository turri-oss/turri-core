// conformance tests of ledger:start-debug-log
import assert from "node:assert/strict";
import { mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { createFakeSession, loadLedger } from "./support/ledger.ts";
import { requireDefined, withTempDir, writeFixture } from "./support/plain.ts";
import { assertSamePath, withEnv } from "./support/project.ts";

// conformance scenario session-log of ledger:start-debug-log
void test("session-log: starts session log in project debug dir with system prompt, prompt 1 and note in order", async () => {
  const { debugDir, debugLogOf, startDebugLog } = await loadLedger();

  await withTempDir("ledger-debug-start-", async (dir) => {
    const project = path.resolve(dir, "proj");
    mkdirSync(path.join(project, "plain_modules"), { recursive: true });
    writeFixture(project, "config.turri.yaml", "debug: true\n");

    await withEnv({ TURRI_DEBUG: undefined }, () => {
      const { session } = createFakeSession({
        systemPrompt: "Rules",
      });

      const log = requireDefined(startDebugLog(session, { cwd: project, label: "test agent" }), "Expected debug log to start when debug mode is enabled");

      assert.strictEqual(debugLogOf(session), log);
      assertSamePath(path.dirname(log.file), debugDir(project));
      assert.strictEqual(path.basename(log.file).endsWith("-test-agent.log"), true);

      log.prompt("Hello");
      log.note("Ready");

      const content = readFileSync(log.file, "utf8");
      const systemIdx = content.indexOf("system prompt");
      const rulesIdx = content.indexOf("Rules", systemIdx);
      const promptIdx = content.indexOf("prompt 1", rulesIdx);
      const helloIdx = content.indexOf("Hello", promptIdx);
      const readyIdx = content.indexOf("Ready", helloIdx);

      assert.ok(systemIdx >= 0, "Expected system prompt section");
      assert.ok(rulesIdx > systemIdx, "Expected Rules after system prompt header");
      assert.ok(promptIdx > rulesIdx, "Expected prompt 1 after Rules");
      assert.ok(helloIdx > promptIdx, "Expected Hello after prompt 1 header");
      assert.ok(readyIdx > helloIdx, "Expected Ready note after Hello");
    });
  });
});
