import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { missingToolchain, onThisMachine, spawnAsync, yieldToHost } from "../../src/system/process.ts";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "turri-proc-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("run-command", () => {
  it("collects separate UTF-8 streams, env, cwd and exit code, inheriting defaults when omitted", async () => {
    const dir = makeTempDir();
    const res = await spawnAsync(
      process.execPath,
      ["-e", "process.stdout.write(process.env.LABEL + '|' + process.cwd()); process.stderr.write('note'); process.exit(3);"],
      { cwd: dir, env: { ...process.env, LABEL: "é" } },
    );
    expect(res).toEqual({ status: 3, stdout: `é|${realpathSync(dir)}`, stderr: "note" });

    const prevMarker = process.env.TURRI_INHERIT_TEST;
    process.env.TURRI_INHERIT_TEST = "inherited-val";
    try {
      const inherited = await spawnAsync(process.execPath, ["-e", "process.stdout.write(process.env.TURRI_INHERIT_TEST + '|' + process.cwd());"]);
      expect(inherited).toEqual({ status: 0, stdout: `inherited-val|${realpathSync(process.cwd())}`, stderr: "" });
    } finally {
      if (prevMarker === undefined) delete process.env.TURRI_INHERIT_TEST;
      else process.env.TURRI_INHERIT_TEST = prevMarker;
    }
  });

  it("forcibly stops a child that ignores SIGTERM on timeout", async () => {
    const started = Date.now();
    const script = [
      "process.on('SIGTERM', () => {});",
      "process.stdout.write(String(process.pid));",
      "process.stderr.write('ready');",
      "setTimeout(() => process.exit(0), 10000);",
    ].join(" ");
    const res = await spawnAsync(process.execPath, ["-e", script], { timeout: 600 });
    const elapsed = Date.now() - started;

    expect(elapsed).toBeLessThan(8000);
    expect(res.status).toBeNull();
    expect(res.error).toBeUndefined();
    expect(res.stderr).toBe("ready");
    const pid = Number(res.stdout);
    expect(Number.isInteger(pid) && pid > 0).toBe(true);
    expect(() => process.kill(pid, 0)).toThrow();
  });

  it("expires immediately when timeout is zero", async () => {
    const started = Date.now();
    const res = await spawnAsync(process.execPath, ["-e", "setTimeout(() => process.exit(0), 10000);"], { timeout: 0 });
    expect(Date.now() - started).toBeLessThan(8000);
    expect(res).toEqual({ status: null, stdout: "", stderr: "" });
  });

  it("resolves with start error on asynchronous launch failure", async () => {
    const dir = makeTempDir();
    const res = await spawnAsync(join(dir, "does-not-exist"), []);
    expect(res.status).toBeNull();
    expect(res.stdout).toBe("");
    expect(res.stderr).toBe("");
    expect(res.error).toBeInstanceOf(Error);
  });

  it("rejects with the exact ReferenceError on synchronous launch failure", async () => {
    await expect(spawnAsync("", [])).rejects.toThrow(ReferenceError);
    await expect(spawnAsync("", [])).rejects.toThrow("Cannot access 'timer' before initialization");
  });

  it("yields to the host until the next immediate turn", async () => {
    let microtaskRan = false;
    queueMicrotask(() => {
      microtaskRan = true;
    });
    await yieldToHost();
    expect(microtaskRan).toBe(true);
  });
});

describe("find-command", () => {
  it("finds executable non-directories on POSIX PATH with case-sensitive env lookup", () => {
    const root = makeTempDir();
    const dirA = join(root, "a");
    const dirB = join(root, "b");
    mkdirSync(join(dirA, "tool"), { recursive: true });
    mkdirSync(dirB, { recursive: true });
    const nonExec = join(dirA, "plain");
    writeFileSync(nonExec, "#!/bin/sh\n");
    chmodSync(nonExec, 0o644);
    const execTool = join(dirB, "tool");
    writeFileSync(execTool, "#!/bin/sh\n");
    chmodSync(execTool, 0o755);

    expect(onThisMachine("tool", { PATH: `:${dirA}::${dirB}:` }, "linux")).toBe(execTool);
    expect(onThisMachine("tool", { path: dirB }, "linux")).toBeUndefined();
    expect(onThisMachine("plain", { PATH: `${dirA}:${dirB}` }, "linux")).toBeUndefined();
    expect(onThisMachine("", { PATH: dirB }, "linux")).toBeUndefined();
  });

  it("applies Windows case-insensitive env, PATHEXT ordering, default PATHEXT and bare fallback", () => {
    const root = makeTempDir();
    const dirA = join(root, "A");
    const dirB = join(root, "B");
    mkdirSync(dirA);
    mkdirSync(dirB);

    const aExe = join(dirA, "demo.exe");
    const aBare = join(dirA, "demo");
    const bCmd = join(dirB, "demo.cmd");
    for (const file of [aExe, aBare, bCmd]) {
      writeFileSync(file, "x");
      chmodSync(file, 0o755);
    }

    // Finds A/demo.exe before bare A/demo and B/demo.cmd
    expect(onThisMachine("demo", { Path: `${dirA};${dirB}`, PathExt: ".CMD;.EXE" }, "win32")).toBe(aExe);
    // Missing PATHEXT and empty pathext both default to .COM;.EXE;.BAT;.CMD
    expect(onThisMachine("demo", { Path: `${dirA};${dirB}` }, "win32")).toBe(aExe);
    expect(onThisMachine("demo", { path: `${dirA};${dirB}`, pathext: "" }, "win32")).toBe(aExe);

    // PATHEXT suffix ordering within the same directory
    const aCmd = join(dirA, "demo.cmd");
    writeFileSync(aCmd, "x");
    chmodSync(aCmd, 0o755);
    expect(onThisMachine("demo", { Path: `${dirA};${dirB}`, PathExt: ".CMD;.EXE" }, "win32")).toBe(aCmd);
    expect(onThisMachine("demo", { Path: `${dirA};${dirB}`, PathExt: ".EXE;.CMD" }, "win32")).toBe(aExe);

    // Bare name fallback when no suffixed candidate exists in dirA
    const bareOnly = join(dirA, "solo");
    writeFileSync(bareOnly, "x");
    chmodSync(bareOnly, 0o755);
    expect(onThisMachine("solo", { Path: `${dirA};${dirB}`, PathExt: ".CMD;.EXE" }, "win32")).toBe(bareOnly);
  });
});

describe("missing-command", () => {
  it("diagnoses missing tools according to exit code and diagnostic lines", () => {
    const out = "bash: cargo: command not found\ntests failed";
    expect(missingToolchain({ exitCode: 0, output: out })).toBeUndefined();
    expect(missingToolchain({ exitCode: 1, output: out })).toBeUndefined();
    expect(missingToolchain({ exitCode: 127, output: out })).toEqual({ command: "cargo" });
    expect(missingToolchain({ exitCode: 69, output: "" })).toEqual({});
    expect(missingToolchain({ exitCode: 1, output: "timeout: failed to run command ‘pytest’: No such file or directory\n\n" })).toEqual({
      command: "pytest",
    });
    expect(missingToolchain({ exitCode: 127, output: "line 4: uv: command not found\nline 5: go: command not found" })).toEqual({
      command: "go",
    });
  });
});
