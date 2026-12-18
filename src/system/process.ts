import { spawn } from "node:child_process";
import { accessSync, constants } from "node:fs";
import { join } from "node:path";
import { isFolder } from "./machine-paths.ts";

/** A command's run, as `spawnSync` gives it - its exit status (null when it did not exit), its output, what kept it from starting. */
export interface AsyncRun {
  status: number | null;
  stdout: string;
  stderr: string;
  error?: Error;
}

/**
 * A command run without holding the thread up - `spawnSync`'s answer, awaited. For what a host asks on its own thread
 * (doctor): a check never keeps the host from answering meanwhile. `timeout` kills it after that many milliseconds.
 */
export function spawnAsync(command: string, args: string[], options: { env?: NodeJS.ProcessEnv; timeout?: number; cwd?: string } = {}): Promise<AsyncRun> {
  return new Promise((resolve) => {
    let stdout = "";
    let stderr = "";
    let settled = false;
    const done = (run: AsyncRun) => {
      if (settled) return;
      settled = true;
      if (timer !== undefined) clearTimeout(timer);
      resolve(run);
    };
    let child: ReturnType<typeof spawn>;
    try {
      child = spawn(command, args, { env: options.env, cwd: options.cwd, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    } catch (error) {
      done({ status: null, stdout, stderr, error: error instanceof Error ? error : new Error(String(error)) });
      return;
    }
    const timer = options.timeout !== undefined ? setTimeout(() => child.kill("SIGKILL"), options.timeout) : undefined;
    child.stdout?.setEncoding("utf8").on("data", (chunk: string) => (stdout += chunk));
    child.stderr?.setEncoding("utf8").on("data", (chunk: string) => (stderr += chunk));
    child.on("error", (error) => done({ status: null, stdout, stderr, error }));
    child.on("close", (status) => done({ status, stdout, stderr }));
  });
}

/** The host's turn: whatever waits on its thread runs before the next step of a long piece of work. */
export const yieldToHost = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

/** A command `timeout` could not start, or a shell could not find - on a line of its own. */
const COULD_NOT_RUN = /^(?:[^:]*: )?failed to run command [‘'`"]?([\w.+-]+)[’'`"]?: No such file or directory$/;
const NOT_FOUND = /^(?:[^:]*: )?(?:line \d+: )?([\w.+-]+): command not found$/;

/** Whether a failed command failed because a command or toolchain on this machine could not be found. */
export function missingToolchain(run: { exitCode: number; output: string }): { command?: string } | undefined {
  if (run.exitCode === 0) return undefined;
  const lines = run.output
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "");
  const named = (line: string): string | undefined => COULD_NOT_RUN.exec(line)?.[1] ?? NOT_FOUND.exec(line)?.[1];
  if (run.exitCode === 69 || run.exitCode === 127) {
    for (let at = lines.length - 1; at >= 0; at -= 1) {
      const command = named(lines[at]!);
      if (command !== undefined) return { command };
    }
    return {};
  }
  const last = lines.at(-1);
  const command = last !== undefined ? named(last) : undefined;
  return command !== undefined ? { command } : undefined;
}

/** Locate an executable on this machine's PATH (honouring Windows `PATHEXT` and `;` delimiter). */
export function onThisMachine(command: string, env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): string | undefined {
  const windows = platform === "win32";
  const read = (name: string) => (windows ? env[Object.keys(env).find((key) => key.toUpperCase() === name) ?? name] : env[name]);
  const extensions = windows
    ? (read("PATHEXT") || ".COM;.EXE;.BAT;.CMD")
        .split(";")
        .filter(Boolean)
        .map((ext) => ext.toLowerCase())
    : [];
  const names = [...extensions.map((ext) => `${command}${ext}`), command];
  for (const dir of (read("PATH") ?? "").split(windows ? ";" : ":")) {
    if (dir === "") continue;
    for (const name of names) {
      const path = join(dir, name);
      try {
        accessSync(path, constants.X_OK);
      } catch {
        continue;
      }
      if (!isFolder(path)) return path;
    }
  }
  return undefined;
}
