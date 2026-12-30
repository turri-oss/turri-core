// conformance tests of project:mark-history-work
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { withTempDir } from "./support/plain.ts";
import { loadProject } from "./support/project.ts";

// conformance scenario work-cycle of project:mark-history-work
void test("work-cycle: marks work under way in an existing history and clears it when done", async () => {
  const { HISTORY_DIR, historyOf, markUnderWay, workUnderWay } = await loadProject();
  await withTempDir("project-mark-history-work-", (dir) => {
    const modDir = path.join(dir, "plain_modules", "app");
    const codeDir = path.join(modDir, "code");
    mkdirSync(codeDir, { recursive: true });
    mkdirSync(path.join(modDir, HISTORY_DIR), { recursive: true });

    const history = historyOf(codeDir);
    assert.strictEqual(workUnderWay(history), false);

    markUnderWay(history, true);
    assert.strictEqual(workUnderWay(history), true);

    markUnderWay(history, false);
    assert.strictEqual(workUnderWay(history), false);
  });
});
