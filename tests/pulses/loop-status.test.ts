import { resolve } from "node:path";
import { expect, it } from "vitest";
import type { ModuleState } from "../../src/pulses/loop-state.ts";
import { loopView } from "../../src/pulses/loop-status.ts";
import type { PlannedJob } from "../../src/pulses/loop-types.ts";

function state(moduleName: string): ModuleState {
  return {
    chain: [{ moduleName, plainFile: resolve(`${moduleName}.plain`), buildDir: resolve("plain_modules", moduleName, "code"), base: null, funcIds: [] }],
  };
}

function job(title: string, track: PlannedJob["track"]): PlannedJob {
  return {
    title,
    track,
    reason: "",
    cases: { fresh: false, add: [], patch: [], again: [], delete: [], mechanical: true },
    step: { title, reason: "", changes: [], before: "before", after: "after", tree: {}, diff: "", textDiff: "", sections: [] },
  };
}

it("chains waiting modules behind the last planned pulse and keeps preparation ahead of the queue only", () => {
  const base = state("app");
  const running = job("first", "code");
  base.running = { jobId: "live", number: 4, planned: running, from: {}, after: {} };
  base.plan = { mementoKey: "", from: "", jobs: [running, job("second", "code")], notes: ["split"] };
  base.conformancePlan = { mementoKey: "", from: "", codeKey: "", jobs: [job("suite", "conformance")] };
  const middle = state("app-web");
  middle.waitsFor = "app";
  middle.lookedAhead = true;
  const top = state("top");
  top.waitsFor = "app-web";
  const modules = new Map([
    ["a", base],
    ["b", middle],
    ["c", top],
  ]);
  const preparing = new Map(["app", "app-web", "new"].map((name) => [name, { since: 42, plainFile: resolve(`${name}.plain`) }]));
  const view = loopView([...modules.keys()], modules, preparing);
  expect(view.status().map((entry) => entry.module)).toEqual(["app", "app-web", "top", "new"]);
  expect(view.statusOf(base).planNotes).toEqual(["split"]);
  const rows = view.planned();
  expect(rows.map((row) => [row.id, row.waitingOn, row.pulse, Number.MAX_SAFE_INTEGER - row.sequence])).toEqual([
    ["planned-new-preparing", [], undefined, 0],
    ["planned-app-1", ["live"], 5, 1],
    ["planned-app-2", ["planned-app-1"], 6, 2],
    ["planned-app-web-waiting", ["planned-app-2"], undefined, 3],
    ["planned-top-waiting", ["planned-app-web-waiting"], undefined, 4],
  ]);
  expect(rows[0]).toMatchObject({ queuedAt: 42, startedAt: 42, planning: { since: 42 } });
  expect(rows[3]).toMatchObject({ lookedAhead: true, note: expect.stringMatching(/^Planned by a look ahead:/) });
  expect(view.mapPlan([]).codebases[0]!.pulses.map((p) => [p.rowId, p.number, p.title])).toEqual([
    ["live", 4, "first"],
    ["planned-app-1", 5, "second"],
    ["planned-app-2", 6, "suite"],
  ]);
  expect(view.rowOf("planned-app-web-1")?.state).toBe(middle);
  expect(view.rowOf("planned-app-web-01")).toBeUndefined();
  expect(view.rowOf("planned-app-web-waiting")).toBeUndefined();
});

it("replaces just the track being planned without counting the placeholder as a pulse", () => {
  const app = state("app");
  app.pulses = 2;
  app.plan = { mementoKey: "", from: "", jobs: [job("code", "code")], notes: ["fallback"] };
  app.conformancePlan = { mementoKey: "", from: "", codeKey: "", jobs: [job("tests", "conformance")] };
  const view = loopView(["app"], new Map([["app", app]]), new Map([["app", { since: 10, plainFile: resolve("app.plain") }]]));
  expect(view.statusOf(app).planNotes).toBeUndefined();
  expect(view.planned()).toMatchObject([{ planning: { since: 10 } }, { kind: "conformance", pulse: 3, waitingOn: ["planned-app-1"] }]);
  app.planning = "conformance";
  app.planningSince = 20;
  expect(view.statusOf(app).planNotes).toEqual(["fallback"]);
  expect(view.planned()).toMatchObject([{ planning: { since: 20 } }, { kind: "regenerate", pulse: 3 }]);
  expect(view.mapPlan([]).codebases[0]!.pulses).toEqual([
    { rowId: "planned-app-2", number: 3, title: "code", track: "code", running: false, before: "before", after: "after" },
  ]);
});
