import { EventEmitter } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The host runner as it is on Windows, on any OS: no process groups, a command's tree killed with `taskkill /T /F` by its
 * id - and only while turri's child of that id has not exited, for Windows soon gives an ended process's id to another.
 */

const taskkills: string[] = [];
const children: FakeChild[] = [];

class FakeChild extends EventEmitter {
  readonly pid: number;
  exitCode: number | null = null;
  signalCode: NodeJS.Signals | null = null;
  readonly stdout = new PassThrough();
  readonly stderr = new PassThrough();
  constructor(pid: number) {
    super();
    this.pid = pid;
  }
  unref(): void {}
  /** It ends on its own: Node has seen it exit, and its id is free for another process. */
  end(code = 0): void {
    this.exitCode = code;
    this.emit("exit", code, null);
    this.stdout.end();
    this.stderr.end();
    this.emit("close", code, null);
  }
}

vi.mock("node:child_process", async (importOriginal) => ({
  ...(await importOriginal<typeof import("node:child_process")>()),
  spawn: () => {
    const child = new FakeChild(4000 + children.length * 4);
    children.push(child);
    return child;
  },
  spawnSync: (command: string, args: string[]) => {
    if (command === "taskkill") taskkills.push(args.join(" "));
    return { status: 0, stdout: "", stderr: "" };
  },
}));

let shell: typeof import("../../src/regenerate/shell.ts");
let dir: string;
const platform = process.platform;

beforeAll(async () => {
  Object.defineProperty(process, "platform", { value: "win32" });
  vi.resetModules();
  shell = await import("../../src/regenerate/shell.ts");
  dir = mkdtempSync(join(tmpdir(), "turri-shell-windows-"));
});
afterAll(() => {
  Object.defineProperty(process, "platform", { value: platform });
  rmSync(dir, { recursive: true, force: true });
});
beforeEach(() => {
  taskkills.length = 0;
});

describe("a command's process tree, on Windows", () => {
  it("is killed by its id while the command runs", async () => {
    const started = shell.startInBackground("serve", { cwd: dir, logFile: join(dir, "serve.log") });
    await shell.stopGroup(started.pid);
    expect(taskkills).toEqual([`/T /F /PID ${started.pid}`]);
  });

  it("is never killed by an id whose command has ended: another process may have it now", async () => {
    const started = shell.startInBackground("serve", { cwd: dir, logFile: join(dir, "serve.log") });
    children.at(-1)!.end();
    await shell.stopGroup(started.pid);
    expect(taskkills).toEqual([]);
  });

  it("kills, as a pulse ends, what still runs of it - and nothing by the id of what ended", async () => {
    let running = 0;
    await shell.withPulse(async () => {
      running = shell.startInBackground("serve", { cwd: dir, logFile: join(dir, "serve.log") }).pid;
      shell.startInBackground("one-off", { cwd: dir, logFile: join(dir, "one-off.log") });
      children.at(-1)!.end();
    });
    expect(taskkills).toEqual([`/T /F /PID ${running}`]);
  });
});

describe("the records of turris that have ended, on Windows", () => {
  it("are taken out at the next start, and nothing is killed by their ids", () => {
    const records = join(dir, "turri-groups");
    mkdirSync(records, { recursive: true });
    // A pid no process has, and this process's own: a turri that has ended, and one that runs.
    writeFileSync(join(records, "2000000000"), "4004\n");
    writeFileSync(join(records, String(process.pid)), "4008\n");
    expect(shell.sweepOrphanedGroups(records)).toBe(0);
    expect(existsSync(join(records, "2000000000"))).toBe(false);
    expect(existsSync(join(records, String(process.pid)))).toBe(true);
    expect(taskkills).toEqual([]);
  });
});
