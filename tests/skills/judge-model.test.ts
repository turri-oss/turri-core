import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The model a gate's judge runs on: the one the gate names - `provider/model-id`, with a thinking level after a colon or
 * not - else the executor's, never pi's own default.
 */

const made: Array<{ model: unknown; thinking?: string }> = [];

vi.mock("@earendil-works/pi-coding-agent", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@earendil-works/pi-coding-agent")>();
  class ModelRegistry {
    find(provider: string, id: string) {
      return id === "judge-model" ? { provider, id } : undefined;
    }
  }
  return {
    ...actual,
    ModelRegistry,
    createAgentSession: async (options: { model?: unknown }) => {
      const record: { model: unknown; thinking?: string } = { model: options.model };
      made.push(record);
      return { session: { setThinkingLevel: (level: string) => (record.thinking = level), dispose() {} } };
    },
  };
});

const { createJudge } = await import("../../src/agent/pi.ts");
const { createVerdictTool } = await import("../../src/skills/tools.ts");

let dir: string;
beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), "turri-judge-model-")));
  made.length = 0;
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const executor = { modelRuntime: {}, model: { provider: "amazon-bedrock", id: "executor-model" }, thinkingLevel: "medium" } as never;
const judge = (modelChoiceText?: string) =>
  createJudge({ cwd: dir, verdictTool: createVerdictTool(() => {}), borrowAuthFrom: executor, ...(modelChoiceText !== undefined ? { modelChoiceText } : {}) });

describe("a gate's judge", () => {
  it("runs on the model the gate names, at the thinking level after its colon", async () => {
    const { modelNote } = await judge("amazon-bedrock/judge-model:low");
    expect(made).toEqual([{ model: { provider: "amazon-bedrock", id: "judge-model" }, thinking: "low" }]);
    expect(modelNote).toBe("amazon-bedrock/judge-model:low");
  });

  it("runs on the executor's model, at its level, when the gate names a model pi does not know - or none", async () => {
    const { modelNote } = await judge("amazon-bedrock/no-such-model:low");
    expect(modelNote).toBe("executor model (amazon-bedrock/no-such-model:low not configured)");
    await judge();
    expect(made).toEqual([
      { model: { provider: "amazon-bedrock", id: "executor-model" }, thinking: "medium" },
      { model: { provider: "amazon-bedrock", id: "executor-model" }, thinking: "medium" },
    ]);
  });
});
