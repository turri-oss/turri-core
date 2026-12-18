import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { LaunchRecord } from "../../src/launch/launch.ts";

/**
 * What a dead turri's launch left, stopped as it is on Windows, on any OS: Win32_Process says which processes are still
 * the launch's, and `taskkill /T /F` stops them by id - never by an id another process may have been given since.
 */

const taskkills: string[] = [];
/** What Win32_Process says, each time it is asked: pid, parent, started (ms). */
const listings: Array<Array<[number, number, number]>> = [];

vi.mock("node:child_process", async (importOriginal) => ({
  ...(await importOriginal<typeof import("node:child_process")>()),
  spawnSync: (command: string, args: string[]) => {
    if (command === "taskkill") taskkills.push(args.join(" "));
    if (command === "powershell.exe") {
      const rows = listings.length > 1 ? listings.shift()! : (listings[0] ?? []);
      return { status: 0, stdout: rows.map(([pid, ppid, started]) => `${pid}\t${ppid}\t${started}\tserve`).join("\r\n"), stderr: "" };
    }
    return { status: 0, stdout: "", stderr: "" };
  },
}));

let launch: typeof import("../../src/launch/launch.ts");
let dir: string;
const platform = process.platform;

beforeAll(async () => {
  Object.defineProperty(process, "platform", { value: "win32" });
  vi.resetModules();
  launch = await import("../../src/launch/launch.ts");
  dir = mkdtempSync(join(tmpdir(), "turri-launch-windows-"));
  writeFileSync(join(dir, "config.turri.yaml"), "module: app\n");
});
afterAll(() => {
  Object.defineProperty(process, "platform", { value: platform });
  rmSync(dir, { recursive: true, force: true });
});

describe("what a dead turri's launch left, on Windows", () => {
  it("is stopped by the ids that are still its own - not by its leader's, given since to a process that runs on", async () => {
    const startedAt = Date.now() - 60_000;
    // The leader - the server's shell - is gone, and a process it started runs on. While turri waits for it to go, the
    // leader's id is given to another process: this test's own, which is alive and started long after.
    const leader = process.pid;
    const orphan = 2_000_004;
    const record: LaunchRecord = { pid: leader, pgid: leader, name: "app", moduleName: "app", command: "serve", dir, startedAt, turri: 2_000_000 };
    mkdirSync(join(dir, ".turri", "launch", "running"), { recursive: true });
    writeFileSync(join(dir, ".turri", "launch", "running", `${leader}.json`), JSON.stringify(record));
    listings.push(
      [[orphan, leader, startedAt + 1000]],
      [
        [leader, 4, Date.now()],
        [orphan, leader, startedAt + 1000],
      ],
    );

    const stopped = await launch.stopLeftBehind(dir, "app");
    expect(stopped.map((each) => each.pid)).toEqual([leader]);
    expect(taskkills).toEqual([`/T /F /PID ${orphan}`]);
  }, 20_000);
});
