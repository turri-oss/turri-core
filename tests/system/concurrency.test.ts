import { expect, it } from "vitest";
import { ConcurrencyGate } from "../../src/system/concurrency.ts";

it("cancels a waiting request but holds a running one until its owner finishes cleanup", async () => {
  const gate = new ConcurrencyGate(1);
  const active = new AbortController(),
    waiting = new AbortController();
  const release = await gate.acquire(active.signal);
  const cancelled = gate.acquire(waiting.signal);
  const order: string[] = [];
  const next = gate.acquire().then((done) => {
    order.push("next");
    return done;
  });
  active.abort();
  waiting.abort();
  await expect(cancelled).rejects.toBe(waiting.signal.reason);
  expect(order).toEqual([]);
  order.push("cleanup");
  release();
  release();
  const done = await next;
  expect(order).toEqual(["cleanup", "next"]);
  expect(gate.active).toBe(1);
  done();
  expect(gate.active).toBe(0);
});

it("grants waiting slots in order when capacity increases", async () => {
  const gate = new ConcurrencyGate(1);
  const first = await gate.acquire();
  const second = gate.acquire();
  const third = gate.acquire();
  gate.resize(2);
  const finish = await second;
  expect(gate.active).toBe(2);
  gate.resize();
  const last = await third;
  expect(gate.active).toBe(3);
  first();
  finish();
  last();
});
