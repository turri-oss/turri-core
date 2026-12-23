/**
 * Unit tests for concurrency.ts: ConcurrencyGate FIFO grants, resize, abort, and release ownership.
 * Covers system:share-capacity.
 */
import { describe, expect, it } from "vitest";
import { ConcurrencyGate } from "../../src/system/concurrency.ts";

describe("system:share-capacity", () => {
  it("normalizes limits and grants slots in FIFO order", async () => {
    const gate = new ConcurrencyGate(1.9);
    expect(gate.limit).toBe(1);
    expect(gate.full).toBe(false);

    const releaseA = await gate.acquire();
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

    releaseA();
    releaseA(); // second release is a no-op
    const releaseB = await pB;
    expect(gate.active).toBe(1);

    gate.resize(2.5);
    expect(gate.limit).toBe(2);
    const releaseC = await pC;
    expect(gate.active).toBe(2);
    expect(gate.full).toBe(true);
    expect(order).toEqual(["B", "C"]);

    releaseB();
    releaseC();
    expect(gate.active).toBe(0);
  });

  it("rejects aborted waiters with the abort reason", async () => {
    const gate = new ConcurrencyGate(1);
    const rel = await gate.acquire();

    const controller = new AbortController();
    const pending = gate.acquire(controller.signal);
    controller.abort(new Error("cancelled"));

    await expect(pending).rejects.toThrow("cancelled");
    rel();
  });

  it("treats omitted or < 1 limits as unlimited", () => {
    expect(new ConcurrencyGate().limit).toBe(Infinity);
    expect(new ConcurrencyGate(0).limit).toBe(Infinity);
    expect(new ConcurrencyGate(-3).limit).toBe(Infinity);
  });

  it("keeps active grants and queues waiters when resized below active", async () => {
    const gate = new ConcurrencyGate(2);
    const rel1 = await gate.acquire();
    const rel2 = await gate.acquire();
    gate.resize(1);
    expect(gate.limit).toBe(1);
    expect(gate.active).toBe(2);
    expect(gate.full).toBe(true);

    let granted = false;
    const p3 = gate.acquire().then((rel) => {
      granted = true;
      return rel;
    });
    await Promise.resolve();
    expect(granted).toBe(false);

    rel1();
    await Promise.resolve();
    expect(gate.active).toBe(1);
    expect(gate.full).toBe(true);
    expect(granted).toBe(false);

    rel2();
    const rel3 = await p3;
    expect(granted).toBe(true);
    expect(gate.active).toBe(1);
    rel3();
  });

  it("rejects pre-aborted signal and ignores abort after grant", async () => {
    const gate = new ConcurrencyGate(1);
    const preAborted = new AbortController();
    preAborted.abort(new Error("already aborted"));
    await expect(gate.acquire(preAborted.signal)).rejects.toThrow("already aborted");

    const afterGrant = new AbortController();
    const rel = await gate.acquire(afterGrant.signal);
    afterGrant.abort(new Error("too late"));
    expect(gate.active).toBe(1);
    rel();
    expect(gate.active).toBe(0);
  });
});
