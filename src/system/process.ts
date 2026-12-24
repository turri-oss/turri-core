import { spawn, type ChildProcess } from "node:child_process";
import { accessSync, constants, statSync } from "node:fs";
import { join } from "node:path";

export interface AsyncRun {
  status: number | null;
  stdout: string;
  stderr: string;
  error?: Error;
}

function tryKill(child: ChildProcess, signal: NodeJS.Signals): void {
  try {
    child.kill(signal);
  } catch {
    // process already gone
  }
}

export function spawnAsync(command: string, args: string[], options?: { env?: NodeJS.ProcessEnv; timeout?: number; cwd?: string }): Promise<AsyncRun> {
  return new Promise((resolve) => {
    let stdout = "";
    let stderr = "";
    let done = false;
    let timedOut = false;
    let killTimer: ReturnType<typeof setTimeout> | undefined;

    const finish = (result: AsyncRun): void => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      clearTimeout(killTimer);
      resolve(result);
    };

    let child: ChildProcess;
    try {
      child = spawn(command, args, {
        cwd: options?.cwd,
        env: options?.env,
        stdio: ["ignore", "pipe", "pipe"],
        windowsHide: true,
      });
    } catch (err) {
      finish({ status: null, stdout, stderr, error: err as Error });
      return;
    }

    child.stdout?.setEncoding("utf8");
    child.stdout?.on("data", (chunk: string) => {
      stdout += chunk;
    });
    child.stderr?.setEncoding("utf8");
    child.stderr?.on("data", (chunk: string) => {
      stderr += chunk;
    });
    child.on("error", (error: Error) => {
      finish({ status: null, stdout, stderr, error });
    });
    child.on("close", (code: number | null) => {
      finish({ status: timedOut ? null : code, stdout, stderr });
    });

    const timer =
      options?.timeout !== undefined
        ? setTimeout(() => {
            timedOut = true;
            tryKill(child, "SIGTERM");
            killTimer = setTimeout(() => tryKill(child, "SIGKILL"), 250);
            killTimer.unref();
          }, options.timeout)
        : undefined;
  });
}

export const yieldToHost = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

const MISSING_COMMAND_PATTERNS: readonly RegExp[] = [
  /^(?:[^:]*: )?failed to run command [‘'`"]?([\w.+-]+)[’'`"]?: No such file or directory$/,
  /^(?:[^:]*: )?(?:line \d+: )?([\w.+-]+): command not found$/,
];

function extractMissingCommand(line: string): string | undefined {
  for (const pattern of MISSING_COMMAND_PATTERNS) {
    const match = pattern.exec(line);
    if (match?.[1]) return match[1];
  }
  return undefined;
}

export function missingToolchain(run: { exitCode: number; output: string }): { command?: string } | undefined {
  if (run.exitCode === 0) return undefined;
  const lines = run.output
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  if (run.exitCode === 69 || run.exitCode === 127) {
    for (let i = lines.length - 1; i >= 0; i--) {
      const command = extractMissingCommand(lines[i]!);
      if (command) return { command };
    }
    return {};
  }
  const last = lines.at(-1);
  if (!last) return undefined;
  const command = extractMissingCommand(last);
  return command ? { command } : undefined;
}

const DEFAULT_WINDOWS_PATHEXT = ".COM;.EXE;.BAT;.CMD";

function readEnv(env: NodeJS.ProcessEnv, key: string, ignoreCase: boolean): string | undefined {
  if (!ignoreCase) return env[key];
  const target = key.toLowerCase();
  for (const [k, v] of Object.entries(env)) {
    if (k.toLowerCase() === target) return v;
  }
  return undefined;
}

function isExecutableFile(candidate: string): boolean {
  try {
    if (statSync(candidate).isDirectory()) return false;
    accessSync(candidate, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function candidateNames(command: string, env: NodeJS.ProcessEnv, isWindows: boolean): string[] {
  if (!isWindows) return [command];
  const rawExt = readEnv(env, "PATHEXT", true);
  const parsed = (rawExt && rawExt.length > 0 ? rawExt : DEFAULT_WINDOWS_PATHEXT)
    .split(";")
    .filter((ext) => ext.length > 0)
    .map((ext) => ext.toLowerCase());
  const exts = parsed.length > 0 ? parsed : DEFAULT_WINDOWS_PATHEXT.split(";").map((ext) => ext.toLowerCase());
  return [...exts.map((ext) => `${command}${ext}`), command];
}

export function onThisMachine(command: string, env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): string | undefined {
  if (!command) return undefined;
  const isWindows = platform === "win32";
  const pathValue = readEnv(env, "PATH", isWindows);
  if (!pathValue) return undefined;
  const dirs = pathValue.split(isWindows ? ";" : ":").filter((dir) => dir.length > 0);
  const names = candidateNames(command, env, isWindows);
  for (const dir of dirs) {
    for (const name of names) {
      const candidate = join(dir, name);
      if (isExecutableFile(candidate)) return candidate;
    }
  }
  return undefined;
}
