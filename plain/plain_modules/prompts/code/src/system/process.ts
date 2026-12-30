// Asynchronous process execution, missing-command diagnosis and PATH lookup.
import { spawn, type ChildProcess } from "node:child_process";
import { accessSync, constants, statSync } from "node:fs";
import { join } from "node:path";

export interface AsyncRun {
  status: number | null;
  stdout: string;
  stderr: string;
  error?: Error;
}

export function spawnAsync(command: string, args: string[], options?: { env?: NodeJS.ProcessEnv; timeout?: number; cwd?: string }): Promise<AsyncRun> {
  return new Promise<AsyncRun>((resolve) => {
    let stdout = "";
    let stderr = "";
    let settled = false;
    let timedOut = false;

    const finish = (result: AsyncRun): void => {
      if (settled) return;
      settled = true;
      if (timer !== undefined) clearTimeout(timer);
      resolve(result);
    };

    let child: ChildProcess;
    try {
      child = spawn(command, args, {
        cwd: options?.cwd,
        env: options?.env,
        shell: false,
        stdio: ["ignore", "pipe", "pipe"],
        windowsHide: true,
      });
    } catch (error) {
      finish({ status: null, stdout: "", stderr: "", error: error as Error });
      return;
    }

    const timer =
      options?.timeout !== undefined
        ? setTimeout(() => {
            timedOut = true;
            try {
              child.kill("SIGKILL");
            } catch {
              // Child may already have exited.
            }
          }, options.timeout)
        : undefined;

    child.stdout?.setEncoding("utf8");
    child.stdout?.on("data", (chunk: string) => {
      stdout += chunk;
    });
    child.stderr?.setEncoding("utf8");
    child.stderr?.on("data", (chunk: string) => {
      stderr += chunk;
    });

    child.on("error", (error) => {
      finish({ status: null, stdout, stderr, error });
    });
    child.on("close", (code) => {
      finish({ status: timedOut ? null : code, stdout, stderr });
    });
  });
}

export const yieldToHost = (): Promise<void> => new Promise<void>((resolve) => setImmediate(resolve));

const MISSING_COMMAND_PATTERNS: readonly RegExp[] = [
  /^(?:[^:]*: )?failed to run command [‘'`"]?([\w.+-]+)[’'`"]?: No such file or directory$/,
  /^(?:[^:]*: )?(?:line \d+: )?([\w.+-]+): command not found$/,
];

function matchMissingCommand(line: string): string | undefined {
  for (const pattern of MISSING_COMMAND_PATTERNS) {
    const match = line.match(pattern);
    if (match?.[1] !== undefined) return match[1];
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
    for (let i = lines.length - 1; i >= 0; i -= 1) {
      const command = matchMissingCommand(lines[i]!);
      if (command !== undefined) return { command };
    }
    return {};
  }

  const last = lines.at(-1);
  if (last === undefined) return undefined;
  const command = matchMissingCommand(last);
  return command !== undefined ? { command } : undefined;
}

const DEFAULT_WINDOWS_EXTS: readonly string[] = [".com", ".exe", ".bat", ".cmd"];

function readEnv(env: NodeJS.ProcessEnv, key: string, ignoreCase: boolean): string | undefined {
  if (!ignoreCase) return env[key];
  const lower = key.toLowerCase();
  for (const [name, value] of Object.entries(env)) {
    if (name.toLowerCase() === lower) return value;
  }
  return undefined;
}

function isExecutableNonDirectory(candidate: string): boolean {
  try {
    if (statSync(candidate).isDirectory()) return false;
    accessSync(candidate, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function suffixesFor(env: NodeJS.ProcessEnv, isWindows: boolean): readonly string[] {
  if (!isWindows) return [""];
  const raw = readEnv(env, "PATHEXT", true) ?? "";
  const parsed = raw
    .split(";")
    .filter((part) => part.length > 0)
    .map((part) => part.toLowerCase());
  const exts = parsed.length > 0 ? parsed : DEFAULT_WINDOWS_EXTS;
  return [...exts, ""];
}

export function onThisMachine(command: string, env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): string | undefined {
  if (command.length === 0) return undefined;
  const isWindows = platform === "win32";
  const pathValue = readEnv(env, "PATH", isWindows) ?? "";
  const dirs = pathValue.split(isWindows ? ";" : ":").filter((dir) => dir.length > 0);
  const suffixes = suffixesFor(env, isWindows);

  for (const dir of dirs) {
    for (const suffix of suffixes) {
      const candidate = join(dir, `${command}${suffix}`);
      if (isExecutableNonDirectory(candidate)) return candidate;
    }
  }
  return undefined;
}
