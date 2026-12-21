import { getEventListeners } from "node:events";
import type { AgentSession } from "@earendil-works/pi-coding-agent";
import { afterEach, expect, it, vi } from "vitest";
import { ask } from "../../src/agent/pi.ts";
import { identifyAgent } from "../../src/agent/turn-state.ts";
import { JobStoppedError, onModelEvent, withActivity, withStopSignal } from "../../src/context/activity.ts";

function scripted(run: (emit: (event: unknown) => void) => Promise<void>) {
  const listeners = new Set<(event: unknown) => void>();
  const abort = vi.fn();
  const prompt = vi.fn(() => run((event) => listeners.forEach((listener) => listener(event))));
  const session = {
    abort,
    prompt,
    subscribe(listener: (event: unknown) => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  } as unknown as AgentSession;
  return { session, listeners, abort, prompt };
}

afterEach(() => {
  vi.useRealTimers();
});

it("streams only spoken text, separates replies around tools and times the next call from the tool's end", async () => {
  vi.useFakeTimers({ now: 10000 });
  const trace: string[] = [];
  const now = vi.fn();
  const agent = vi.fn();
  const events: unknown[] = [];
  const { session, listeners } = scripted(async (emit) => {
    const update = (type: string, delta = "") =>
      emit({ type: "message_update", assistantMessageEvent: { type, delta, contentIndex: 0, partial: { content: [{ name: "read" }] } } });
    update("thinking_start");
    update("thinking_delta", "Plan");
    update("text_start");
    update("text_delta", "First");
    update("toolcall_start");
    update("toolcall_delta", "x");
    update("toolcall_delta", "x".repeat(998));
    await vi.advanceTimersByTimeAsync(500);
    update("toolcall_delta", "x");
    emit({ type: "tool_execution_start", toolName: "read", toolCallId: "a", args: { path: "x" } });
    await vi.advanceTimersByTimeAsync(800);
    emit({ type: "tool_execution_end", toolName: "read", toolCallId: "a", isError: false, result: { content: [{ type: "text", text: "found" }] } });
    emit({ type: "message_end", message: { role: "assistant", stopReason: "error", errorMessage: "interrupted" } });
    update("text_start");
    update("text_delta", "Next ");
    update("text_start");
    update("text_delta", "part");
    await vi.advanceTimersByTimeAsync(30);
    emit({
      type: "message_end",
      message: { role: "assistant", stopReason: "stop", usage: { input: 2, output: 3, cacheRead: 4, cacheWrite: 5, cost: { total: 0.1 } } },
    });
  });
  identifyAgent(session, "writer", "coding");
  const off = onModelEvent((event) => events.push(event));
  try {
    const reply = await withActivity(
      { stage: vi.fn(), activity: vi.fn(), now, agent, usage: vi.fn(), transcript: (entry) => trace.push(`${entry.agent?.label}:${entry.kind}:${entry.text}`) },
      () => ask(session, "Go", (delta) => trace.push(`delta:${delta}`)),
    );
    expect(reply).toBe("First\n\nNext part");
  } finally {
    off();
  }
  expect(trace).toEqual([
    "writer:prompt:Go",
    "writer:thinking:Plan",
    "delta:First",
    "writer:text:First",
    'writer:tool:read {"path":"x"}',
    "writer:result:found",
    "delta:Next ",
    "writer:text:Next ",
    "delta:part",
    "writer:text:part",
  ]);
  expect(now.mock.calls.map(([label]) => label)).toEqual([
    "waiting for the model",
    "thinking",
    "writing",
    "preparing a tool call",
    "writing read call · 1 chars",
    "writing read call · 1.0k chars",
    "running read",
    "waiting for the model",
    "writing",
    "writing",
    undefined,
  ]);
  const usage = { input: 2, output: 3, cacheRead: 4, cacheWrite: 5, cost: 0.1 };
  expect(agent.mock.calls).toEqual([[{ label: "writer", turns: 1 }], [{ label: "writer", usage }]]);
  expect(events).toEqual([
    { kind: "turn", label: "writer", role: "coding" },
    { kind: "call", label: "writer", role: "coding", ms: 30, usage },
  ]);
  expect(listeners.size).toBe(0);
  expect(vi.getTimerCount()).toBe(0);
});

it.each(["before", "during", "reject"])("releases the session, stop listener and timers when a turn ends early (%s)", async (mode) => {
  vi.useFakeTimers();
  const stop = new AbortController();
  const failure = new Error("prompt failed");
  const { session, abort, prompt, listeners } = scripted(async (emit) => {
    if (mode === "reject") throw failure;
    stop.abort();
    emit({ type: "message_end", message: { role: "assistant", stopReason: "error", errorMessage: "cancelled" } });
  });
  if (mode === "before") stop.abort();
  const reply = withStopSignal(stop.signal, () => ask(session, "Go"));
  if (mode === "reject") await expect(reply).rejects.toBe(failure);
  else await expect(reply).rejects.toBeInstanceOf(JobStoppedError);
  expect(prompt).toHaveBeenCalledTimes(mode === "before" ? 0 : 1);
  expect(abort).toHaveBeenCalledTimes(mode === "during" ? 1 : 0);
  expect(listeners.size).toBe(0);
  expect(getEventListeners(stop.signal, "abort")).toHaveLength(0);
  expect(vi.getTimerCount()).toBe(0);
});
