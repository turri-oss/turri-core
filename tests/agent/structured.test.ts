import { beforeEach, expect, it, vi } from "vitest";

const { turn, dispose } = vi.hoisted(() => ({ turn: vi.fn(), dispose: vi.fn() }));
vi.mock("../../src/agent/pi.ts", () => ({ BEGIN: "BEGIN", ask: turn, createExecutor: async () => ({ dispose }) }));
const { runStructuredAgent } = await import("../../src/agent/structured.ts");
const options = { cwd: process.cwd(), tools: [], customTools: [] };
beforeEach(() => {
  turn.mockReset();
  dispose.mockClear();
});

it("asks for a missing submission once, ignores unstructured prose and disposes the conversation", async () => {
  turn.mockResolvedValue("I already answered.");
  await runStructuredAgent(options, { received: () => false, reminder: () => "Submit the result." });
  expect(turn.mock.calls.map(([, text]) => text)).toEqual(["BEGIN", "Submit the result."]);
  expect(dispose).toHaveBeenCalledOnce();
});

it.each([
  [false, true],
  [true, false],
  [true, true],
])("only accepts a submitted result after a thrown turn when the role allows it (allowed %s, submitted %s)", async (acceptAfterError, submitted) => {
  turn.mockRejectedValue(new Error("interrupted"));
  const run = runStructuredAgent(options, { acceptAfterError, received: () => submitted, reminder: () => "Submit." });
  if (acceptAfterError && submitted) await expect(run).resolves.toBeUndefined();
  else await expect(run).rejects.toThrow("interrupted");
  expect(dispose).toHaveBeenCalledOnce();
});
