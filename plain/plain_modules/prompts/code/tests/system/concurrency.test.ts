import { describe, expect, it } from "vitest";
import { ConcurrencyGate } from "../../src/system/concurrency.ts";

describe("ConcurrencyGate", () => {
  it("normalizes omitted or below-one limits to unlimited and floors fractional limits", () => {
    expect(new ConcurrencyGate().limit).toBe(Infinity);
    expect(new ConcurrencyGate(0).limit).toBe(Infinity);
    expect(new ConcurrencyGate(-3).limit).toBe(Infinity);
    expect(new ConcurrencyGate(0.9).limit).toBe(Infinity);
    expect(new ConcurrencyGate(Number.NaN).limit).toBe(Infinity);
    expect(new ConcurrencyGate(2.8).limit).toBe(2);
    expect(new ConcurrencyGate().full).toBe(false);
  });

  it("enforces FIFO ordering, single owner release, ignore-abort-after-grant and resize", async () => {
    const gate = new ConcurrencyGate(1);
    const controllerA = new AbortController();
    const releaseA = await gate.acquire(controllerA.signal);
    expect(gate.active).toBe(1);
    expect(gate.full).toBe(true);

    const granted: string[] = [];
    const waitB = gate.acquire().then((release) => {
      granted.push("B");
      return release;
    });
    const waitC = gate.acquire().then((release) => {
      granted.push("C");
      return release;
    });

    controllerA.abort(new Error("late cancel"));
    await Promise.resolve();
    expect(granted).toEqual([]);
    expect(gate.active).toBe(1);

    releaseA();
    releaseA();
    const releaseB = await waitB;
    await Promise.resolve();
    expect(granted).toEqual(["B"]);
    expect(gate.active).toBe(1);

    gate.resize(2.8);
    expect(gate.limit).toBe(2);
    const releaseC = await waitC;
    expect(granted).toEqual(["B", "C"]);
    expect(gate.active).toBe(2);
    expect(gate.full).toBe(true);

    gate.resize(1);
    expect(gate.active).toBe(2);
    expect(gate.full).toBe(true);

    releaseB();
    expect(gate.active).toBe(1);
    expect(gate.full).toBe(true);

    releaseC();
    expect(gate.active).toBe(0);
    expect(gate.full).toBe(false);
  });

  it("rejects with the cancellation reason before grant without consuming capacity", async () => {
    const gate = new ConcurrencyGate(1);
    const alreadyAborted = new AbortController();
    alreadyAborted.abort("pre-aborted");
    await expect(gate.acquire(alreadyAborted.signal)).rejects.toBe("pre-aborted");
    expect(gate.active).toBe(0);

    const releaseFirst = await gate.acquire();
    const waiting = new AbortController();
    const pending = gate.acquire(waiting.signal);
    const after = gate.acquire();

    const reason = new Error("cancelled while waiting");
    waiting.abort(reason);
    await expect(pending).rejects.toBe(reason);

    releaseFirst();
    const releaseAfter = await after;
    expect(gate.active).toBe(1);
    releaseAfter();
    expect(gate.active).toBe(0);
  });
});
