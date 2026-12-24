import { describe, expect, it } from "vitest";
import { ConcurrencyGate } from "../../src/system/concurrency.ts";

describe("share-capacity", () => {
  it("normalizes omitted, invalid and fractional limits", () => {
    expect(new ConcurrencyGate().limit).toBe(Infinity);
    expect(new ConcurrencyGate(0).limit).toBe(Infinity);
    expect(new ConcurrencyGate(-2).limit).toBe(Infinity);
    expect(new ConcurrencyGate(0.9).limit).toBe(Infinity);
    expect(new ConcurrencyGate(Number.NaN).limit).toBe(Infinity);
    expect(new ConcurrencyGate(2.8).limit).toBe(2);
  });

  it("enforces FIFO order, ownership, idempotent release and resizing", async () => {
    const gate = new ConcurrencyGate(1);
    const acA = new AbortController();
    const releaseA = await gate.acquire(acA.signal);
    expect(gate.active).toBe(1);
    expect(gate.full).toBe(true);

    const order: string[] = [];
    const pB = gate.acquire().then((rel) => {
      order.push("B");
      return rel;
    });
    const pC = gate.acquire().then((rel) => {
      order.push("C");
      return rel;
    });

    acA.abort("cancel-A");
    await Promise.resolve();
    expect(order).toEqual([]);
    expect(gate.active).toBe(1);

    releaseA();
    releaseA();
    const releaseB = await pB;
    expect(order).toEqual(["B"]);
    expect(gate.active).toBe(1);
    expect(gate.full).toBe(true);

    gate.resize(2.8);
    expect(gate.limit).toBe(2);
    const releaseC = await pC;
    expect(order).toEqual(["B", "C"]);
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

  it("rejects cancelled waiters and already-aborted signals with the abort reason", async () => {
    const gate = new ConcurrencyGate(1);
    const releaseFirst = await gate.acquire();

    const preAborted = new AbortController();
    preAborted.abort("already-stopped");
    await expect(gate.acquire(preAborted.signal)).rejects.toBe("already-stopped");

    const waitingAc = new AbortController();
    const waitingPromise = gate.acquire(waitingAc.signal);
    const survivorPromise = gate.acquire();
    waitingAc.abort("cancelled-in-queue");
    await expect(waitingPromise).rejects.toBe("cancelled-in-queue");

    releaseFirst();
    const releaseSurvivor = await survivorPromise;
    expect(gate.active).toBe(1);
    releaseSurvivor();
    expect(gate.active).toBe(0);
  });
});
