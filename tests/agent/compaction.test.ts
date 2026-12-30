import { describe, expect, it } from "vitest";
import type { AgentSession } from "@earendil-works/pi-coding-agent";
import { compactIfDue, keepCompacted, DEFAULT_COMPACT_AT } from "../../src/agent/compaction.ts";
import { ask } from "../../src/agent/pi.ts";
import { onModelEvent } from "../../src/context/activity.ts";

/** A session as compaction sees it: how big its context is, its instructions, and compact itself. */
function session(tokens: number | null, systemPrompt = "") {
  const compacted: string[] = [];
  const stub = {
    systemPrompt,
    getContextUsage: () => ({ tokens, contextWindow: 1_000_000, percent: null }),
    compact: async (instructions?: string) => {
      compacted.push(instructions ?? "");
      return { summary: "s", firstKeptEntryId: "e", tokensBefore: tokens ?? 0, estimatedTokensAfter: 20_000 };
    },
  };
  return { stub: stub as unknown as AgentSession, compacted };
}

describe("compacting an agent's work between turns", () => {
  it("leaves a large conversation to pi by default and records its automatic compaction once", async () => {
    const { stub, compacted } = session(220_000);
    keepCompacted(stub, { instructions: "Keep the decisions.", atTokens: DEFAULT_COMPACT_AT });
    const events: unknown[] = [];
    const stop = onModelEvent((event) => events.push(event));
    const listeners = new Set<(event: unknown) => void>();
    Object.assign(stub, {
      subscribe(listener: (event: unknown) => void) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      async prompt() {
        for (const send of listeners) {
          send({ type: "compaction_start", reason: "threshold" });
          send({
            type: "compaction_end",
            reason: "threshold",
            aborted: false,
            result: { tokensBefore: 220_000, usage: { input: 500, output: 30, cacheRead: 0, cacheWrite: 0, cost: { total: 0.01 } } },
          });
        }
      },
    });
    try {
      await ask(stub, "Continue.");
    } finally {
      stop();
    }
    expect(compacted).toEqual([]);
    expect(events).toEqual([
      expect.objectContaining({ kind: "turn" }),
      expect.objectContaining({ kind: "call", usage: expect.objectContaining({ input: 500, output: 30, cost: 0.01 }) }),
      expect.objectContaining({ kind: "compaction" }),
    ]);
  });

  it("sums up the work once the conversation passes the threshold, with what its role has to keep", async () => {
    const { stub, compacted } = session(150_000);
    keepCompacted(stub, { instructions: "Keep every problem raised.", atTokens: 100_000 });
    expect(await compactIfDue(stub)).toBe(true);
    expect(compacted).toEqual(["Keep every problem raised."]);
  });

  it("counts only the conversation: instructions however long are never what makes it compact", async () => {
    // 120k tokens in all, 40k of them the task in the system prompt: 80k of work, under the threshold.
    const { stub, compacted } = session(120_000, "x".repeat(160_000));
    keepCompacted(stub, { instructions: "Keep it.", atTokens: 100_000 });
    expect(await compactIfDue(stub)).toBe(false);
    expect(compacted).toEqual([]);
  });

  it("leaves alone a session under the threshold, one whose size is not known, and one never given a compaction", async () => {
    const under = session(50_000);
    keepCompacted(under.stub, { instructions: "Keep it.", atTokens: 100_000 });
    expect(await compactIfDue(under.stub)).toBe(false);
    const unknown = session(null);
    keepCompacted(unknown.stub, { instructions: "Keep it.", atTokens: 100_000 });
    expect(await compactIfDue(unknown.stub)).toBe(false);
    const fresh = session(900_000);
    expect(await compactIfDue(fresh.stub)).toBe(false);
    expect([...under.compacted, ...unknown.compacted, ...fresh.compacted]).toEqual([]);
  });

  it("goes on as it was when compacting fails", async () => {
    const { stub } = session(150_000);
    (stub as unknown as { compact: () => Promise<never> }).compact = async () => {
      throw new Error("the provider is down");
    };
    keepCompacted(stub, { instructions: "Keep it.", atTokens: 100_000 });
    expect(await compactIfDue(stub)).toBe(false);
  });
});
