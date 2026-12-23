/**
 * Unit tests for process.ts: spawnAsync, yieldToHost, missingToolchain, and onThisMachine.
 * Covers system:run-command, system:missing-command, and system:find-command.
 */
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { missingToolchain, onThisMachine, spawnAsync, yieldToHost } from "../../src/system/process.ts";
import { onMachinePath } from "../../src/system/toolchains.ts";

describe("system:run-command", () => {
  it("captures stdout, stderr, and exit status", async () => {
    const res = await spawnAsync(process.execPath, ["-e", 'process.stdout.write(process.env.LABEL); process.stderr.write("err"); process.exit(3);'], {
      env: { ...process.env, LABEL: "é" },
    });
    expect(res.status).toBe(3);
    expect(res.stdout).toBe("é");
    expect(res.stderr).toBe("err");
    expect(res.error).toBeUndefined();
  });

  it("resolves with error on nonexistent executable", async () => {
    const res = await spawnAsync("/nonexistent/turri-test-bin-xyz", []);
    expect(res.status).toBeNull();
    expect(res.error).toBeDefined();
  });

  it("rejects with ReferenceError on empty command", async () => {
    await expect(spawnAsync("", [])).rejects.toThrow(new ReferenceError("Cannot access 'timer' before initialization"));
  });

  it("runs in supplied cwd without shell expansion", async () => {
    const dir = mkdtempSync(join(tmpdir(), "turri-cwd-"));
    try {
      const res = await spawnAsync(process.execPath, ["-e", "process.stdout.write(process.cwd() + '|' + process.argv[1])", "$HOME"], { cwd: dir });
      expect(res.status).toBe(0);
      expect(res.stdout).toBe(`${realpathSync(dir)}|$HOME`);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("forcibly stops a child ignoring SIGTERM on timeout and preserves output", async () => {
    const res = await spawnAsync(process.execPath, ["-e", "process.on('SIGTERM', () => {}); process.stdout.write('started'); setTimeout(() => {}, 10000);"], {
      timeout: 150,
    });
    expect(res.status).toBeNull();
    expect(res.stdout).toBe("started");
    expect(res.error).toBeUndefined();
  });

  it("expires immediately when timeout is 0", async () => {
    const res = await spawnAsync(process.execPath, ["-e", "setTimeout(() => {}, 10000);"], {
      timeout: 0,
    });
    expect(res.status).toBeNull();
    expect(res.error).toBeUndefined();
  });

  it("yieldToHost resolves on next turn", async () => {
    await expect(yieldToHost()).resolves.toBeUndefined();
  });
});

describe("system:missing-command", () => {
  it("diagnoses missing commands according to exit code and last line", () => {
    expect(missingToolchain({ exitCode: 0, output: "bash: cargo: command not found" })).toBeUndefined();
    expect(missingToolchain({ exitCode: 127, output: "bash: cargo: command not found\ntests failed" })).toEqual({ command: "cargo" });
    expect(missingToolchain({ exitCode: 1, output: "bash: cargo: command not found\ntests failed" })).toBeUndefined();
    expect(missingToolchain({ exitCode: 1, output: "failed to run command 'zig': No such file or directory\n" })).toEqual({
      command: "zig",
    });
    expect(missingToolchain({ exitCode: 69, output: "" })).toEqual({});
  });
});

describe("system:find-command", () => {
  const dirs: string[] = [];

  afterEach(() => {
    for (const dir of dirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("skips directories and non-executable POSIX files", () => {
    const dirA = mkdtempSync(join(tmpdir(), "turri-find-a-"));
    const dirB = mkdtempSync(join(tmpdir(), "turri-find-b-"));
    dirs.push(dirA, dirB);

    mkdirSync(join(dirA, "tool"));
    const nonExec = join(dirA, "nonexec");
    writeFileSync(nonExec, "#!/bin/sh\n");
    chmodSync(nonExec, 0o644);

    const execB = join(dirB, "tool");
    writeFileSync(execB, "#!/bin/sh\n");
    chmodSync(execB, 0o755);

    expect(onThisMachine("tool", { PATH: `${dirA}:${dirB}` }, "linux")).toBe(execB);
    expect(onThisMachine("nonexec", { PATH: `${dirA}:${dirB}` }, "linux")).toBeUndefined();
    expect(onMachinePath("nonexistent-turri-cmd-xyz")).toBe(false);
  });

  it("respects Windows PATHEXT preference over bare name and defaults PATHEXT when empty", () => {
    const dirA = mkdtempSync(join(tmpdir(), "turri-win-a-"));
    const dirB = mkdtempSync(join(tmpdir(), "turri-win-b-"));
    dirs.push(dirA, dirB);

    writeFileSync(join(dirA, "demo"), "");
    const winExe = join(dirA, "demo.exe");
    writeFileSync(winExe, "");
    writeFileSync(join(dirB, "demo.cmd"), "");

    expect(onThisMachine("demo", { Path: `${dirA};${dirB}`, PathExt: ".CMD;.EXE" }, "win32")).toBe(winExe);
    expect(onThisMachine("demo", { PATH: `${dirA};${dirB}`, PATHEXT: "" }, "win32")).toBe(winExe);
  });
});
