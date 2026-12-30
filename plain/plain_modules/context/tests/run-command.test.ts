// conformance tests of system:run-command
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { loadSystem } from "./support/system.ts";

function errorCode(err: unknown): unknown {
  if (typeof err === "object" && err !== null && "code" in err) {
    return err.code;
  }
  return undefined;
}

// conformance scenario streams of system:run-command
await test("streams: collects separate UTF-8 stdout and stderr with supplied env and exit status 3", async () => {
  const { spawnAsync } = await loadSystem();
  const childCode = 'process.stdout.write(process.env.LABEL ?? ""); process.stderr.write("note"); process.exit(3);';

  const result = await spawnAsync(process.execPath, ["-e", childCode], {
    env: { ...process.env, LABEL: "é" },
  });

  assert.strictEqual(result.status, 3);
  assert.strictEqual(result.stdout, "é");
  assert.strictEqual(result.stderr, "note");
  assert.strictEqual(result.error, undefined);
});

// conformance scenario forced-stop of system:run-command
await test("forced-stop: forcibly stops a child ignoring SIGTERM at 1500 ms while preserving output", async () => {
  const { spawnAsync } = await loadSystem();
  const childCode = [
    'process.on("SIGTERM", () => {});',
    "process.stdout.write(String(process.pid));",
    'process.stderr.write("ready");',
    "setTimeout(() => process.exit(0), 10000);",
  ].join(" ");

  const startedAt = Date.now();
  const result = await spawnAsync(process.execPath, ["-e", childCode], { timeout: 1500 });
  const elapsedMs = Date.now() - startedAt;

  assert.ok(elapsedMs < 8000, `expected run to finish well before 10s normal exit, took ${elapsedMs}ms`);
  assert.strictEqual(result.status, null);
  assert.strictEqual(result.stderr, "ready");
  assert.strictEqual(result.error, undefined);

  const childPid = Number(result.stdout);
  assert.ok(Number.isInteger(childPid) && childPid > 0, `expected numeric child pid on stdout, got ${JSON.stringify(result.stdout)}`);

  let alive = true;
  try {
    process.kill(childPid, 0);
  } catch (err: unknown) {
    if (errorCode(err) === "ESRCH") {
      alive = false;
    } else {
      throw err;
    }
  }
  assert.strictEqual(alive, false, `expected child process ${childPid} to no longer be alive`);
});

// conformance scenario zero-timeout of system:run-command
await test("zero-timeout: stops silent child immediately with null status, empty streams and no launch error", async () => {
  const { spawnAsync } = await loadSystem();
  const childCode = "setTimeout(() => process.exit(0), 10000);";

  const startedAt = Date.now();
  const result = await spawnAsync(process.execPath, ["-e", childCode], { timeout: 0 });
  const elapsedMs = Date.now() - startedAt;

  assert.ok(elapsedMs < 5000, `expected zero-timeout run to finish before normal exit, took ${elapsedMs}ms`);
  assert.strictEqual(result.status, null);
  assert.strictEqual(result.stdout, "");
  assert.strictEqual(result.stderr, "");
  assert.strictEqual(result.error, undefined);
});

// acceptance scenario synchronous-launch-failure of system:run-command
await test("synchronous-launch-failure: rejects empty command with exact ReferenceError", async () => {
  const { spawnAsync } = await loadSystem();

  const pending = spawnAsync("", []);
  assert.ok(pending instanceof Promise);
  await assert.rejects(pending, (err: unknown) => {
    return err instanceof ReferenceError && err.message === "Cannot access 'timer' before initialization";
  });
});

// acceptance scenario asynchronous-start-failure of system:run-command
await test("asynchronous-start-failure: resolves missing executable with null status, empty streams and start error", async () => {
  const { spawnAsync } = await loadSystem();
  const emptyDir = mkdtempSync(path.join(os.tmpdir(), "turri-conformance-missing-exe-"));
  try {
    const missingExecutable = path.join(emptyDir, "no-such-binary");
    const result = await spawnAsync(missingExecutable, []);

    assert.strictEqual(result.status, null);
    assert.strictEqual(result.stdout, "");
    assert.strictEqual(result.stderr, "");
    assert.ok(result.error instanceof Error, "expected launch start error");
  } finally {
    rmSync(emptyDir, { recursive: true, force: true });
  }
});
