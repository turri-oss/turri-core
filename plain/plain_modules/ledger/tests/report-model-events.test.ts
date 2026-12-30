// conformance tests of context:report-model-events
import assert from "node:assert/strict";
import test from "node:test";
import type { ModelEvent } from "../code/src/context/index.ts";
import { loadContext, makeSink } from "./support/context.ts";

// conformance scenario subscribe-once of context:report-model-events
void test("subscribe-once: deduplicates listener subscriptions, attaches job id, stops on one unsubscribe, and formats stall incident", async () => {
  const { describeTurnIncident, onModelEvent, reportModelEvent, withActivity } = await loadContext();

  const received: ModelEvent[] = [];
  const listener = (event: ModelEvent): void => {
    received.push(event);
  };

  const offFirst = onModelEvent(listener);
  const offSecond = onModelEvent(listener);

  const sink = makeSink({
    job: { id: "J", kind: "pulse", summary: "model event test" },
  });

  try {
    await withActivity(sink, async () => {
      reportModelEvent({
        kind: "provider_stall",
        waitMs: 60500,
        role: "writer",
        label: "W",
        model: "m",
      });
    });

    offFirst();

    await withActivity(sink, async () => {
      reportModelEvent({
        kind: "turn",
        role: "writer",
        label: "W",
        model: "m",
      });
    });
  } finally {
    offFirst();
    offSecond();
  }

  assert.strictEqual(received.length, 1);
  const event = received[0];
  assert.ok(event !== undefined, "Expected one received model event");
  assert.deepStrictEqual(event, {
    kind: "provider_stall",
    waitMs: 60500,
    role: "writer",
    label: "W",
    model: "m",
    job: "J",
  });
  assert.strictEqual(describeTurnIncident(event), "The model provider has sent nothing back to writer (m) for 1m 1s - still waiting.");
});
