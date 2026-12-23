// conformance tests of system:run-command
// conformance tests of system:find-command
// conformance tests of system:missing-command

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { system } from "./support.ts";

// conformance scenario streams of system:run-command
test("run-command: streams", async () => {
  const result = await system.spawnAsync(
    process.execPath,
    [
      "-e",
      'process.stdout.write(process.env.LABEL ?? ""); process.stderr.write("note"); process.exit(3);',
    ],
    { env: { ...process.env, LABEL: "é" } },
  );
  assert.strictEqual(result.status, 3);
  assert.strictEqual(result.stdout, "é");
  assert.strictEqual(result.stderr, "note");
  assert.strictEqual(result.error, undefined);
});

// conformance scenario forced-stop of system:run-command
test("run-command: forced-stop", async () => {
  const script = [
    'process.on("SIGTERM", () => {});',
    "process.stdout.write(String(process.pid));",
    'process.stderr.write("ready");',
    "setTimeout(() => process.exit(0), 10000);",
  ].join(" ");

  const start = Date.now();
  const result = await system.spawnAsync(process.execPath, ["-e", script], {
    timeout: 1500,
  });
  const elapsed = Date.now() - start;

  assert.ok(
    elapsed < 8000,
    `Expected forced stop before 10s, took ${elapsed}ms`,
  );
  assert.strictEqual(result.status, null);
  assert.strictEqual(result.stderr, "ready");
  assert.strictEqual(result.error, undefined);

  const pid = Number.parseInt(result.stdout, 10);
  assert.ok(
    Number.isInteger(pid) && pid > 0,
    `Expected valid pid in stdout, got ${result.stdout}`,
  );
  assert.throws(() => process.kill(pid, 0), { code: "ESRCH" });
});

// conformance scenario zero-timeout of system:run-command
test("run-command: zero-timeout", async () => {
  const start = Date.now();
  const result = await system.spawnAsync(
    process.execPath,
    ["-e", "setTimeout(() => process.exit(0), 10000);"],
    { timeout: 0 },
  );
  const elapsed = Date.now() - start;

  assert.ok(elapsed < 5000, `Expected immediate stop, took ${elapsed}ms`);
  assert.strictEqual(result.status, null);
  assert.strictEqual(result.stdout, "");
  assert.strictEqual(result.stderr, "");
  assert.strictEqual(result.error, undefined);
});

// acceptance scenario synchronous-launch-failure of system:run-command
test("run-command: synchronous-launch-failure", async () => {
  await assert.rejects(
    () => system.spawnAsync("", []),
    (err: unknown) => {
      assert.ok(err instanceof ReferenceError);
      assert.strictEqual(
        err.message,
        "Cannot access 'timer' before initialization",
      );
      return true;
    },
  );
});

// acceptance scenario asynchronous-start-failure of system:run-command
test("run-command: asynchronous-start-failure", async () => {
  const emptyDir = fs.mkdtempSync(path.join(os.tmpdir(), "sys-conf-run-"));
  try {
    const missingExe = path.join(emptyDir, "no-such-binary");
    const result = await system.spawnAsync(missingExe, []);
    assert.strictEqual(result.status, null);
    assert.strictEqual(result.stdout, "");
    assert.strictEqual(result.stderr, "");
    assert.ok(result.error instanceof Error);
  } finally {
    fs.rmSync(emptyDir, { recursive: true, force: true });
  }
});

// conformance scenario windows-order of system:find-command
test("find-command: windows-order", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "sys-conf-find-"));
  try {
    const dirA = path.join(root, "A");
    const dirB = path.join(root, "B");
    fs.mkdirSync(dirA);
    fs.mkdirSync(dirB);
    fs.writeFileSync(path.join(dirA, "demo"), "bare", { mode: 0o755 });
    const expected = path.join(dirA, "demo.exe");
    fs.writeFileSync(expected, "exe", { mode: 0o755 });
    fs.writeFileSync(path.join(dirB, "demo.cmd"), "cmd", { mode: 0o755 });

    const found = system.onThisMachine(
      "demo",
      { Path: `${dirA};${dirB}`, PathExt: ".CMD;.EXE" },
      "win32",
    );
    assert.strictEqual(found, expected);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// conformance scenario warning-or-cause of system:missing-command
test("missing-command: warning-or-cause", () => {
  const output = "bash: cargo: command not found\ntests failed";
  assert.deepStrictEqual(system.missingToolchain({ exitCode: 127, output }), {
    command: "cargo",
  });
  assert.strictEqual(
    system.missingToolchain({ exitCode: 1, output }),
    undefined,
  );
  assert.strictEqual(
    system.missingToolchain({ exitCode: 0, output }),
    undefined,
  );
  assert.deepStrictEqual(
    system.missingToolchain({ exitCode: 69, output: "" }),
    {},
  );
});
