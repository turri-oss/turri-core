import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { missingToolchain, onThisMachine, spawnAsync, yieldToHost } from "../../src/system/process.ts";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function writeExecutable(path: string, content = "#!/bin/sh\nexit 0\n"): void {
  writeFileSync(path, content, "utf8");
  if (process.platform !== "win32") chmodSync(path, 0o755);
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("spawnAsync", () => {
  it("collects separate UTF-8 streams, honours env and cwd, and returns exit status", async () => {
    const cwd = makeTempDir("turri-spawn-cwd-");
    const result = await spawnAsync(
      process.execPath,
      ["-e", 'process.stdout.write(process.env.LABEL + "|" + process.cwd()); process.stderr.write("note"); process.exit(3);'],
      { cwd, env: { ...process.env, LABEL: "é" } },
    );
    expect(result.error).toBeUndefined();
    expect(result.status).toBe(3);
    expect(result.stderr).toBe("note");
    const [label, reportedCwd] = result.stdout.split("|");
    expect(label).toBe("é");
    expect(realpathSync(reportedCwd!)).toBe(realpathSync(cwd));
  });

  it("forcibly stops a child that ignores SIGTERM at timeout while keeping output", async () => {
    const script = 'process.on("SIGTERM", () => {}); process.stdout.write(String(process.pid)); process.stderr.write("ready"); setTimeout(() => {}, 10_000);';
    const start = Date.now();
    const result = await spawnAsync(process.execPath, ["-e", script], { timeout: 1500 });
    const elapsed = Date.now() - start;

    expect(elapsed).toBeLessThan(8_000);
    expect(result.status).toBeNull();
    expect(result.error).toBeUndefined();
    expect(result.stderr).toBe("ready");
    const pid = Number(result.stdout);
    expect(Number.isInteger(pid) && pid > 0).toBe(true);
    expect(() => process.kill(pid, 0)).toThrow();
  });

  it("stops a child immediately on a zero millisecond timeout", async () => {
    const start = Date.now();
    const result = await spawnAsync(process.execPath, ["-e", "setTimeout(() => {}, 10_000);"], { timeout: 0 });
    const elapsed = Date.now() - start;

    expect(elapsed).toBeLessThan(5_000);
    expect(result).toEqual({ status: null, stdout: "", stderr: "" });
  });

  it("rejects with ReferenceError on synchronous launch failure", async () => {
    await expect(spawnAsync("", [])).rejects.toThrow(ReferenceError);
    await expect(spawnAsync("", [])).rejects.toThrow("Cannot access 'timer' before initialization");
  });

  it("resolves with null status and start error on asynchronous launch failure", async () => {
    const empty = makeTempDir("turri-spawn-missing-");
    const result = await spawnAsync(join(empty, "no-such-binary"), []);
    expect(result.status).toBeNull();
    expect(result.stdout).toBe("");
    expect(result.stderr).toBe("");
    expect(result.error).toBeInstanceOf(Error);
  });

  it("yields to the host on the next immediate turn", async () => {
    const events: string[] = [];
    const yielded = yieldToHost().then(() => {
      events.push("after");
    });
    events.push("sync");
    await yielded;
    expect(events).toEqual(["sync", "after"]);
  });
});

describe("missingToolchain", () => {
  it("diagnoses exit 69/127 and last-line diagnostics on other nonzero exits, never on success", () => {
    const warning = "bash: cargo: command not found\ntests failed";
    expect(missingToolchain({ exitCode: 127, output: warning })).toEqual({ command: "cargo" });
    expect(missingToolchain({ exitCode: 1, output: warning })).toBeUndefined();
    expect(missingToolchain({ exitCode: 0, output: warning })).toBeUndefined();
    expect(missingToolchain({ exitCode: 69, output: "" })).toEqual({});

    const ordinary = "python: No module named pip";
    expect(missingToolchain({ exitCode: 1, output: ordinary })).toBeUndefined();
    expect(missingToolchain({ exitCode: 69, output: ordinary })).toEqual({});
    expect(missingToolchain({ exitCode: 127, output: ordinary })).toEqual({});

    const trailing = "assertion failed\nbash: cargo: command not found\n\n";
    expect(missingToolchain({ exitCode: 1, output: trailing })).toEqual({ command: "cargo" });
    expect(missingToolchain({ exitCode: 0, output: trailing })).toBeUndefined();

    const timeoutDiag = "timeout: failed to run command ‘pytest’: No such file or directory";
    expect(missingToolchain({ exitCode: 127, output: timeoutDiag })).toEqual({ command: "pytest" });
    expect(missingToolchain({ exitCode: 1, output: timeoutDiag })).toEqual({ command: "pytest" });
  });
});

describe("onThisMachine", () => {
  it("finds the first executable non-directory on POSIX PATH", () => {
    const dirA = makeTempDir("turri-path-a-");
    const dirB = makeTempDir("turri-path-b-");
    mkdirSync(join(dirA, "tool"));
    writeFileSync(join(dirA, "noexec"), "data", "utf8");
    writeExecutable(join(dirB, "tool"));
    writeExecutable(join(dirB, "noexec"));

    const env = { PATH: `:${dirA}::${dirB}` };
    expect(onThisMachine("tool", env, "linux")).toBe(join(dirB, "tool"));
    if (process.platform !== "win32") {
      expect(onThisMachine("noexec", env, "linux")).toBe(join(dirB, "noexec"));
    }
    expect(onThisMachine("missing", env, "linux")).toBeUndefined();
    expect(onThisMachine("", env, "linux")).toBeUndefined();
  });

  it("handles Windows case-insensitive Path/PathExt, suffix precedence before bare name and defaults", () => {
    const dirA = makeTempDir("turri-win-a-");
    const dirB = makeTempDir("turri-win-b-");
    writeExecutable(join(dirA, "demo.exe"));
    writeExecutable(join(dirA, "demo"));
    writeExecutable(join(dirB, "demo.cmd"));

    const found = onThisMachine("demo", { Path: `${dirA};${dirB}`, PathExt: ".CMD;.EXE" }, "win32");
    expect(found).toBe(join(dirA, "demo.exe"));

    const defaultExt = onThisMachine("demo", { path: `${dirB};${dirA}` }, "win32");
    expect(defaultExt).toBe(join(dirB, "demo.cmd"));
  });
});
