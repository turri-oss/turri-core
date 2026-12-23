/**
 * Asynchronous command execution, missing-command diagnostics, and PATH lookup.
 * Implements system:run-command, system:missing-command, and system:find-command.
 */
import { spawn, type ChildProcessByStdio } from "node:child_process";
import { accessSync, constants } from "node:fs";
import { join } from "node:path";
import type { Readable } from "node:stream";
import { isFileAt } from "./machine-paths.ts";

// system:run-command - async command execution result
export interface AsyncRun {
  status: number | null;
  stdout: string;
  stderr: string;
  error?: Error;
}

// system:run-command - run command asynchronously without a shell
export function spawnAsync(command: string, args: string[], options?: { env?: NodeJS.ProcessEnv; timeout?: number; cwd?: string }): Promise<AsyncRun> {
  return new Promise<AsyncRun>((resolve, reject) => {
    let child: ChildProcessByStdio<null, Readable, Readable>;
    try {
      child = spawn(command, args, {
        shell: false,
        stdio: ["ignore", "pipe", "pipe"],
        windowsHide: true,
        cwd: options?.cwd,
        env: options?.env,
      });
    } catch {
      reject(new ReferenceError("Cannot access 'timer' before initialization"));
      return;
    }

    let stdout = "";
    let stderr = "";
    let settled = false;
    let timedOut = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let killTimer: ReturnType<typeof setTimeout> | undefined;

    const clearTimers = () => {
      if (timer !== undefined) {
        clearTimeout(timer);
        timer = undefined;
      }
      if (killTimer !== undefined) {
        clearTimeout(killTimer);
        killTimer = undefined;
      }
    };

    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk: string) => {
      stderr += chunk;
    });

    if (options?.timeout !== undefined) {
      timer = setTimeout(() => {
        timedOut = true;
        child.kill("SIGTERM");
        killTimer = setTimeout(() => {
          child.kill("SIGKILL");
        }, 200);
      }, options.timeout);
    }

    child.on("error", (error: Error) => {
      if (settled) return;
      settled = true;
      clearTimers();
      resolve({ status: null, stdout, stderr, error });
    });

    child.on("close", (code: number | null) => {
      if (settled) return;
      settled = true;
      clearTimers();
      resolve({ status: timedOut ? null : code, stdout, stderr });
    });
  });
}

// system:run-command - yield to the host until the next immediate turn
export const yieldToHost: () => Promise<void> = () =>
  new Promise((resolve) => {
    setImmediate(resolve);
  });

const MISSING_PATTERNS = [
  /^(?:[^:]*: )?failed to run command [‘'`"]?([\w.+-]+)[’'`"]?: No such file or directory$/,
  /^(?:[^:]*: )?(?:line \d+: )?([\w.+-]+): command not found$/,
];

function matchMissingLine(line: string): string | undefined {
  for (const pattern of MISSING_PATTERNS) {
    const match = pattern.exec(line);
    if (match?.[1]) {
      return match[1];
    }
  }
  return undefined;
}

// system:missing-command - diagnose missing toolchain from exit code and output
export function missingToolchain(run: { exitCode: number; output: string }): { command?: string } | undefined {
  if (run.exitCode === 0) {
    return undefined;
  }
  const lines = run.output
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  if (run.exitCode === 69 || run.exitCode === 127) {
    for (let i = lines.length - 1; i >= 0; i--) {
      const cmd = matchMissingLine(lines[i]!);
      if (cmd !== undefined) {
        return { command: cmd };
      }
    }
    return {};
  }

  const last = lines.at(-1);
  if (last === undefined) {
    return undefined;
  }
  const cmd = matchMissingLine(last);
  return cmd !== undefined ? { command: cmd } : undefined;
}

function getEnvCaseInsensitive(env: NodeJS.ProcessEnv, key: string): string | undefined {
  const target = key.toLowerCase();
  for (const [k, v] of Object.entries(env)) {
    if (k.toLowerCase() === target) {
      return v;
    }
  }
  return undefined;
}

function isExecutableFile(candidate: string, windows: boolean): boolean {
  if (!isFileAt(candidate)) {
    return false;
  }
  if (windows) {
    return true;
  }
  try {
    accessSync(candidate, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function findInWindowsDir(dir: string, command: string, exts: string[]): string | undefined {
  for (const ext of exts) {
    const candidate = join(dir, `${command}${ext}`);
    if (isExecutableFile(candidate, true)) {
      return candidate;
    }
  }
  const bare = join(dir, command);
  return isExecutableFile(bare, true) ? bare : undefined;
}

// system:find-command - locate first executable non-directory in PATH
export function onThisMachine(command: string, env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): string | undefined {
  if (!command) return undefined;
  const windows = platform === "win32";
  const rawPath = windows ? getEnvCaseInsensitive(env, "PATH") : env.PATH;
  if (!rawPath) return undefined;

  const dirs = rawPath.split(windows ? ";" : ":").filter((d) => d.length > 0);

  if (!windows) {
    for (const dir of dirs) {
      const candidate = join(dir, command);
      if (isExecutableFile(candidate, false)) {
        return candidate;
      }
    }
    return undefined;
  }

  const rawExt = getEnvCaseInsensitive(env, "PATHEXT");
  const parsedExts = rawExt
    ? rawExt
        .split(";")
        .map((e) => e.trim().toLowerCase())
        .filter((e) => e.length > 0)
    : [];
  const exts = parsedExts.length > 0 ? parsedExts : [".com", ".exe", ".bat", ".cmd"];

  for (const dir of dirs) {
    const found = findInWindowsDir(dir, command, exts);
    if (found !== undefined) {
      return found;
    }
  }
  return undefined;
}
