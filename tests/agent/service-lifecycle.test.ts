import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { agentShell } from "../../src/sandbox/agent-shell.ts";
import { firstText, toolContext } from "../support/index.ts";

const stopped: number[] = [];
let pid: number;
let alive: boolean;
vi.mock("../../src/sandbox/index.ts", () => ({
  startInBackground(command: string, { logFile }: { logFile: string }) {
    writeFileSync(logFile, command);
    return { pid: ++pid };
  },
  isRunning: () => alive,
  stopGroup: async (id: number) => {
    stopped.push(id);
  },
}));
const { createServiceTools } = await import("../../src/agent/services.ts");

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "turri-service-lifecycle-"));
  stopped.length = 0;
  pid = 0;
  alive = true;
  vi.useFakeTimers({ toFake: ["setTimeout"] });
});
afterEach(() => {
  vi.useRealTimers();
  rmSync(root, { recursive: true, force: true });
});

function session() {
  const dir = join(root, "plain_modules", "app", "code");
  mkdirSync(dir, { recursive: true });
  const shell = agentShell({ workdir: dir });
  shell.audited = async (work) => ({ value: await work(), note: "restored a file" });
  const services = createServiceTools({ dir, shell });
  async function call(name: string, params: object) {
    const tool = services.tools.find((t) => t.name === name)!;
    return firstText(await tool.execute("id", params, undefined, undefined, toolContext(dir)));
  }
  return { ...services, call };
}

it("rejects a worker that dies just after signalling readiness and frees its name for a retry", async () => {
  const { call, stopAll } = session();
  const worker = { name: "job", command: "echo ready", ready_log: "ready" };
  const first = call("start_service", worker);
  await vi.advanceTimersByTimeAsync(99);
  alive = false;
  await vi.advanceTimersByTimeAsync(1);
  expect(await first).toBe("It exited before it was up. What it printed:\n\necho ready\n\nrestored a file");
  expect(stopped).toEqual([1]);
  alive = true;
  const retry = call("start_service", worker);
  await vi.advanceTimersByTimeAsync(100);
  expect(await retry).toBe(
    "job is up. stop_service stops it; service_logs reads what it prints.\n\n<its log so far>\necho ready\n</its log so far>\n\nrestored a file",
  );
  await stopAll();
  expect(stopped).toEqual([1, 2]);
});

it("waits at least one second for a missing log signal and stops the timed-out group only once", async () => {
  const { call, stopAll } = session();
  const start = call("start_service", { name: "job", command: "echo waiting", ready_log: "ready", timeout_seconds: 0 });
  await vi.advanceTimersByTimeAsync(999);
  expect(stopped).toEqual([]);
  await vi.advanceTimersByTimeAsync(1);
  expect(await start).toBe("It was not up after 1 seconds, and was stopped. What it printed:\n\necho waiting\n\nrestored a file");
  expect(await call("service_logs", { name: "job" })).toBe("No service called job is running.");
  await stopAll();
  expect(stopped).toEqual([1]);
});

it("lists services in start order, checks duplicate names before capacity and drains only the remaining groups", async () => {
  const { tools, names, call, stopAll } = session();
  expect(names).toEqual(["start_service", "service_logs", "stop_service"]);
  expect(tools.map((tool) => tool.name)).toEqual(names);
  const start = (name: string) => call("start_service", { name, command: "echo first\necho last\n" });
  for (const name of ["web", "api", "db"]) {
    const up = start(name);
    await vi.advanceTimersByTimeAsync(2100);
    expect(await up).toContain(`${name} is up.`);
  }
  expect(await start("api")).toContain("is running already");
  expect(await start("extra")).toBe("3 services are running already (web, api, db): stop one first.");
  expect(await call("service_logs", { name: "api", lines: 0 })).toBe("api is running.\n\necho last");
  expect(await call("stop_service", { name: "api" })).toBe("api is stopped.");
  expect(await call("service_logs", { name: "api" })).toBe("No service called api is running. Running: web, db.");
  await stopAll();
  await stopAll();
  expect(stopped).toEqual([2, 1, 3]);
});
