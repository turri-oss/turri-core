import { join } from "node:path";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { expect, it, onTestFinished, vi } from "vitest";

const events: string[] = [];
vi.mock("../../src/agent/index.ts", async (original) => ({
  ...(await original<typeof import("../../src/agent/index.ts")>()),
  createExecutor: async () => ({ dispose: () => events.push("executor") }),
  createServiceTools: () => ({
    tools: [],
    names: [],
    stopAll: async () => {
      events.push("services");
    },
  }),
}));
const { PulseAgentSession } = await import("../../src/workbench/pulse-agent.ts");
const { createCopyResourceTool } = await import("../../src/regenerate/resources.ts");

it("stops services after disposing the executor even if reviewer cleanup throws", async () => {
  const root = mkdtempSync(join(tmpdir(), "turri-pulse-agent-"));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  const session = new PulseAgentSession({ role: "coding", buildDir: root, resourceFolder: root, label: "app" });
  await session.open({
    task: "hello",
    workspace: () => "app",
    checks: [],
    copy: () => createCopyResourceTool({ resources: [], dir: root }),
    images: [],
    checkEnvironment: { kind: "unit", script: "unit.sh", run: async () => ({ exitCode: 0, output: "" }) },
  });
  await expect(
    session.dispose({
      dispose() {
        events.push("reviewer");
        throw new Error("reviewer failed");
      },
    }),
  ).rejects.toThrow("reviewer failed");
  expect(events).toEqual(["executor", "reviewer", "services"]);
  await expect(session.askAgent("another turn")).rejects.toThrow("not open");
});
