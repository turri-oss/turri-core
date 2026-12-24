// conformance tests of system:share-capacity
// conformance tests of system:run-command
// conformance tests of system:find-command
// conformance tests of system:missing-command

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";

const systemEntryUrl = pathToFileURL(
  path.resolve(process.cwd(), "src/system/index.ts"),
).href;
const {
  ConcurrencyGate,
  spawnAsync,
  yieldToHost,
  onThisMachine,
  missingToolchain,
} = await import(systemEntryUrl);

// conformance scenario ownership of system:share-capacity
test("conformance scenario ownership of system:share-capacity", async () => {
  const gate = new ConcurrencyGate(1);
  const controllerA = new AbortController();

  const releaseA = await gate.acquire(controllerA.signal);
  assert.strictEqual(gate.active, 1);
  assert.strictEqual(gate.full, true);

  let bGranted = false;
  let cGranted = false;
  const pendingB = gate.acquire().then((release: () => void) => {
    bGranted = true;
    return release;
  });
  const pendingC = gate.acquire().then((release: () => void) => {
    cGranted = true;
    return release;
  });

  controllerA.abort(new Error("cancel A"));
  await yieldToHost();
  assert.strictEqual(bGranted, false);
  assert.strictEqual(cGranted, false);
  assert.strictEqual(gate.active, 1);

  releaseA();
  releaseA();
  const releaseB = await pendingB;
  await yieldToHost();
  assert.strictEqual(bGranted, true);
  assert.strictEqual(cGranted, false);
  assert.strictEqual(gate.active, 1);
  assert.strictEqual(gate.full, true);

  gate.resize(2.8);
  const releaseC = await pendingC;
  assert.strictEqual(cGranted, true);
  assert.strictEqual(gate.limit, 2);
  assert.strictEqual(gate.active, 2);
  assert.strictEqual(gate.full, true);

  releaseB();
  releaseC();
});

// conformance scenario streams of system:run-command
test("conformance scenario streams of system:run-command", async () => {
  const result = await spawnAsync(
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
test("conformance scenario forced-stop of system:run-command", async () => {
  const script = [
    'process.on("SIGTERM", () => {});',
    "process.stdout.write(String(process.pid));",
    'process.stderr.write("ready");',
    "setTimeout(() => process.exit(0), 10000);",
  ].join(" ");

  const startedAt = Date.now();
  const result = await spawnAsync(process.execPath, ["-e", script], {
    timeout: 1500,
  });
  const elapsed = Date.now() - startedAt;

  assert.ok(
    elapsed < 8000,
    `Expected forced stop before normal exit, took ${elapsed}ms`,
  );
  assert.strictEqual(result.status, null);
  assert.strictEqual(result.stderr, "ready");
  assert.strictEqual(result.error, undefined);

  const pid = Number(result.stdout);
  assert.ok(
    Number.isInteger(pid) && pid > 0,
    `Expected child PID on stdout, got ${JSON.stringify(result.stdout)}`,
  );
  assert.throws(() => process.kill(pid, 0), { code: "ESRCH" });
});

// conformance scenario zero-timeout of system:run-command
test("conformance scenario zero-timeout of system:run-command", async () => {
  const startedAt = Date.now();
  const result = await spawnAsync(
    process.execPath,
    ["-e", "setTimeout(() => process.exit(0), 10000);"],
    {
      timeout: 0,
    },
  );
  const elapsed = Date.now() - startedAt;

  assert.ok(
    elapsed < 5000,
    `Expected immediate stop before normal exit, took ${elapsed}ms`,
  );
  assert.strictEqual(result.status, null);
  assert.strictEqual(result.stdout, "");
  assert.strictEqual(result.stderr, "");
  assert.strictEqual(result.error, undefined);
});

// acceptance scenario synchronous-launch-failure of system:run-command
test("acceptance scenario synchronous-launch-failure of system:run-command", async () => {
  const pending = spawnAsync("", []);
  assert.ok(pending instanceof Promise);

  await assert.rejects(
    pending,
    (err: unknown) =>
      err instanceof ReferenceError &&
      err.message === "Cannot access 'timer' before initialization",
  );
});

// acceptance scenario asynchronous-start-failure of system:run-command
test("acceptance scenario asynchronous-start-failure of system:run-command", async () => {
  const tmpDir = fs.mkdtempSync(
    path.join(os.tmpdir(), "turri-async-start-fail-"),
  );
  try {
    const missingExecutable = path.join(tmpDir, "missing-executable");
    const result = await spawnAsync(missingExecutable, []);

    assert.strictEqual(result.status, null);
    assert.strictEqual(result.stdout, "");
    assert.strictEqual(result.stderr, "");
    assert.ok(result.error instanceof Error);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// conformance scenario windows-order of system:find-command
test("conformance scenario windows-order of system:find-command", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "turri-windows-order-"));
  try {
    const dirA = path.join(tmpDir, "A");
    const dirB = path.join(tmpDir, "B");
    fs.mkdirSync(dirA);
    fs.mkdirSync(dirB);

    const aExe = path.join(dirA, "demo.exe");
    const aBare = path.join(dirA, "demo");
    const bCmd = path.join(dirB, "demo.cmd");
    for (const file of [aExe, aBare, bCmd]) {
      fs.writeFileSync(file, "#!/bin/sh\n", { mode: 0o755 });
    }

    const found = onThisMachine(
      "demo",
      { Path: `${dirA};${dirB}`, PathExt: ".CMD;.EXE" },
      "win32",
    );
    assert.strictEqual(found, aExe);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// conformance scenario warning-or-cause of system:missing-command
test("conformance scenario warning-or-cause of system:missing-command", () => {
  const output = "bash: cargo: command not found\ntests failed";

  assert.deepStrictEqual(missingToolchain({ exitCode: 127, output }), {
    command: "cargo",
  });
  assert.strictEqual(missingToolchain({ exitCode: 1, output }), undefined);
  assert.strictEqual(missingToolchain({ exitCode: 0, output }), undefined);
  assert.deepStrictEqual(missingToolchain({ exitCode: 69, output: "" }), {});
});
