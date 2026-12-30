// conformance tests of context:route-job-activity
import assert from "node:assert/strict";
import test from "node:test";
import { loadContext, makeSink } from "./support/context.ts";

// conformance scenario combine-location-and-route-notes of context:route-job-activity
void test("combine-location-and-route-notes: merges sink project with enclosing module across async pause and routes notes in order", async () => {
  const { currentJob, currentPlace, reportLogNote, reportNote, withActivity, withPlace } = await loadContext();

  assert.strictEqual(currentJob(), undefined);
  assert.deepStrictEqual(currentPlace(), {});

  const events: string[] = [];
  const job = { id: "J", kind: "pulse", summary: "test job" };

  await withPlace({ project: "P", module: "M" }, async () => {
    await withActivity(
      makeSink({
        job,
        project: "Q",
        activity(line) {
          events.push(`activity:${line}`);
        },
        note(line) {
          events.push(`log:${line}`);
        },
      }),
      async () => {
        await new Promise((resolve) => setTimeout(resolve, 10));
        assert.deepStrictEqual(currentJob(), job);
        assert.deepStrictEqual(currentPlace(), { job: "J", project: "Q", module: "M" });

        reportNote("ready");
        reportLogNote("done");
      },
    );
  });

  assert.deepStrictEqual(events, ["activity:ready", "log:ready", "log:done"]);
  assert.strictEqual(currentJob(), undefined);
  assert.deepStrictEqual(currentPlace(), {});
});
