import { join, basename, relative } from "node:path";
import { baseOfCodebase, readRecord } from "../codebase/index.ts";
import { TEST_REQUIREMENTS, BASE_FUNCTIONAL_SPECS, FUNCTIONAL_REQUIREMENTS, hasScenarios, testedFuncIds } from "../plain/index.ts";
import { itemKey, pureRenames, renameText, changeDiffInFiles, agentChanges, serializeTree } from "../plan/index.ts";
import { BASE_RECORD_FILE, RECORD_FILE, recordDirOf, conformanceTestsOn, testingGap, slashed, projectDirOf } from "../project/index.ts";
import type { Job } from "./jobs.ts";
import type { ModuleStatus, PlannedJob, MapPlan, MapCodebase, MapPulse } from "./loop-types.ts";
import { UNTIL_IT_PARSES, modifiedAt, whereInFiles } from "./loop-chain.ts";
import { LOOKED_AHEAD_NOTE, casesText, NO_PLAN } from "./loop-describe.ts";
import { pulseCases } from "./loop-runners.ts";
import { type ModuleState, tipEntry, withModuleConfig, testedOf, testsDirOf } from "./loop-state.ts";

const heldUntilItParses = (state: ModuleState) =>
  state.why !== undefined && (state.why.startsWith("its memento does not parse: ") || state.why.startsWith(UNTIL_IT_PARSES));

/**
 * The base folder a codebase started from, as its status says it. Counting the files still there looks at each, and the
 * status is read often: so it is read again only when the base record or the code record moved - a pulse landed.
 */
const baseFolderOfState = (state: ModuleState): ModuleStatus["baseFolder"] => {
  const dir = tipEntry(state).buildDir;
  const at = [BASE_RECORD_FILE, RECORD_FILE].map((name) => modifiedAt(join(recordDirOf(dir), name))).join(":");
  if (state.baseFolder?.at !== at) {
    const started = baseOfCodebase(dir);
    state.baseFolder = { at, baseFolder: started !== undefined ? { folder: started.folder, files: started.files.length } : undefined };
  }
  return state.baseFolder.baseFolder;
};

type PlannedRow = ModuleStatus["planned"][number];

function planningRow(track: PlannedJob["track"]): PlannedRow {
  return {
    title: track === "conformance" ? "the conformance tests" : "the work",
    track,
    planning: true,
    cases: { fresh: false, add: [], patch: [], again: [], delete: [], mechanical: false },
  };
}

/** Scenarios still to cover once the code lands. The tip's suite includes its base modules. */
function testsAfterCode(state: ModuleState): PlannedRow | undefined {
  const tip = tipEntry(state);
  const seen = state.seen?.tree;
  if (state.conformanceHalted || !seen || !conformanceTestsOn(tip.plainFile)) return undefined;
  if (!(seen[TEST_REQUIREMENTS] as unknown[] | undefined)?.length) return undefined;
  if (testingGap({ moduleName: tip.moduleName, plainFile: tip.plainFile, tree: seen, buildDir: tip.buildDir })) return undefined;
  const tested = testedOf(state);
  const sections = [BASE_FUNCTIONAL_SPECS, FUNCTIONAL_REQUIREMENTS];
  // Records can order their keys differently from the parser. Compare canonical item keys.
  const written = new Set(sections.flatMap((section) => ((tested[section] as unknown[] | undefined) ?? []).map(itemKey)));
  const behind = sections.flatMap((section) =>
    ((seen[section] as Array<{ id: string; module?: string }> | undefined) ?? []).filter((item) => hasScenarios(item) && !written.has(itemKey(item))),
  );
  if (!behind.length) return undefined;
  return {
    title: "conformance tests",
    track: "conformance",
    afterCode: true,
    cases: { fresh: false, add: [], patch: [], again: [], delete: [], mechanical: false },
    specs: behind.map((item) => `${item.module ?? tip.moduleName}:${item.id}`),
  };
}

/** Read the live plans without starting, stopping or scheduling work. */
export function loopView(
  order: readonly string[],
  modules: ReadonlyMap<string, ModuleState>,
  preparing: ReadonlyMap<string, { since: number; plainFile: string }>,
) {
  const statusOf = (state: ModuleState): ModuleStatus => describe(state).status;

  /** A planned row's codebase and its place there, from its id - `planned-<module>-N`, the longest module name it starts with, as a name may hold a hyphen. */
  const rowOf = (rowId: string): { state: ModuleState; index: number } | undefined => {
    const state = order
      .map((key) => modules.get(key)!)
      .filter((candidate) => rowId.startsWith(`planned-${tipEntry(candidate).moduleName}-`))
      .sort((a, b) => tipEntry(b).moduleName.length - tipEntry(a).moduleName.length)[0];
    if (state === undefined) return undefined;
    const rest = rowId.slice(`planned-${tipEntry(state).moduleName}-`.length);
    return /^[1-9]\d*$/.test(rest) ? { state, index: Number(rest) } : undefined;
  };

  /** The modules asked for that the loop holds nothing of yet - turri just opened, say: their code being planned all the same. */
  const preparingAlone = (): Array<ModuleStatus & { since: number }> => {
    const held = new Set(order.map((key) => tipEntry(modules.get(key)!).moduleName));
    return [...preparing]
      .filter(([name]) => !held.has(name))
      .map(([name, { since, plainFile }]) => ({
        module: name,
        plainFile,
        planned: [planningRow("code")],
        since,
      }));
  };

  /** A codebase's status, and beside each job it lists as planned, the planned job it is - none for one being planned or scheduled. */
  const describe = (state: ModuleState): ReturnType<typeof describeIn> => withModuleConfig(state, () => describeIn(state));
  const describeIn = (
    state: ModuleState,
  ): { status: ModuleStatus; jobs: Array<PlannedJob | undefined>; ahead: Array<{ title: string; specs: string[] } | undefined> } => {
    // What runs next: the code's jobs, then the conformance tests' - the module's, once its code is built - the running job first.
    const running = state.running?.planned;
    const own = (jobs: PlannedJob[] | undefined) => (jobs ?? []).filter((job) => job !== running);
    // A track being planned again shows as that, not as its plan before - and a module asked for, from that moment, as
    // its code being planned: its code deleted, what is left worked out, before the planner runs.
    // One waiting for a module below it is shown waiting, asked for or not: nothing plans it until that one is built -
    // nor one held until a memento parses.
    const tip = tipEntry(state);
    const seen = state.seen?.tree;
    const preparingCode = preparing.has(tip.moduleName) && state.waitsFor === undefined && !heldUntilItParses(state);
    const planningTrack = running === undefined ? (state.planning ?? (preparingCode ? "code" : undefined)) : undefined;
    const jobs = [...(planningTrack === "code" ? [] : own(state.plan?.jobs)), ...(planningTrack === "conformance" ? [] : own(state.conformancePlan?.jobs))];
    // Running work counts towards what is left to test, but never gets a second row in the plan.
    const tracks = new Set(jobs.map((job) => job.track));
    if (running) tracks.add(running.track);
    const shown: Array<{ entry: PlannedRow; job?: PlannedJob }> = [];
    if (planningTrack) shown.push({ entry: planningRow(planningTrack) });
    for (const job of jobs) shown.push({ entry: { title: job.title, cases: job.cases, track: job.track }, job });
    if ((planningTrack === "code" || tracks.has("code")) && !tracks.has("conformance")) {
      const tests = testsAfterCode(state);
      if (tests) shown.push({ entry: tests });
    }
    // While a pulse runs, the renames made once it ends: shown as renames, never as a functional spec taken out and one added.
    const renames =
      state.running !== undefined && state.running.planned.track === "code" && seen !== undefined
        ? pureRenames(readRecord(tip.buildDir), readRecord(testsDirOf(state)), seen, tip.moduleName).renames
        : [];
    const baseFolder = baseFolderOfState(state);
    const status: ModuleStatus = {
      module: tip.moduleName,
      plainFile: tip.plainFile,
      ...(baseFolder !== undefined ? { baseFolder } : {}),
      ...(renames.length > 0 ? { renames: renames.map(renameText) } : {}),
      ...(state.configModule?.name !== undefined ? { configModule: state.configModule.name } : {}),
      ...(state.running !== undefined
        ? {
            running: {
              jobId: state.running.jobId,
              title: state.running.planned.title,
              ...(state.running.steering !== undefined && state.running.steering.steers > 0 ? { steered: [...state.running.steering.notes] } : {}),
            },
          }
        : {}),
      planned: shown.map((row) => row.entry),
      ...(planningTrack !== "code" && (state.plan?.notes.length ?? 0) > 0 ? { planNotes: [...state.plan!.notes] } : {}),
      ...(state.running === undefined && state.why !== undefined ? { why: state.why } : {}),
      ...(state.running === undefined && state.startOver !== undefined ? { startOver: state.startOver } : {}),
    };
    return {
      status,
      jobs: shown.map((item) => item.job),
      ahead: shown.map((item) => (item.entry.afterCode === true ? { title: item.entry.title, specs: item.entry.specs ?? [] } : undefined)),
    };
  };

  return {
    statusOf,
    describe,
    rowOf,
    status(): ModuleStatus[] {
      return [...order.map((key) => statusOf(modules.get(key)!)), ...preparingAlone().map(({ since: _since, ...status }) => status)];
    },
    planned(): Job[] {
      const now = Date.now();
      let sequence = Number.MAX_SAFE_INTEGER;
      // The last job - running or planned - of each module, by name: what a module waiting for it waits behind.
      const lastOf = new Map<string, string>();
      // A module asked for that the loop holds nothing of yet: being planned, from the moment it was asked for.
      const early = preparingAlone().map(({ module: name, since }): Job => ({
        id: `planned-${name}-preparing`,
        kind: "regenerate",
        summary: `${name}.plain - being planned`,
        module: name,
        note: "Being planned into pulses now. The first starts as soon as the plan is made.",
        status: "queued",
        sequence: sequence--,
        queuedAt: since,
        startedAt: since,
        waitingOn: [],
        tail: "",
        activity: [],
        usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0 },
        agents: [],
        transcript: [],
        planning: { since },
      }));
      return [
        ...early,
        ...order.flatMap((key) => {
          const state = modules.get(key)!;
          const tip = tipEntry(state);
          const { status, jobs } = describe(state);
          let before = status.running?.jobId;
          let next = state.running?.number ?? state.pulses ?? 0;
          if (before !== undefined) lastOf.set(tip.moduleName, before);
          // Looked ahead at: every row of it says it waits for the module to be asked for.
          const held = state.lookedAhead === true && state.running === undefined;
          const row = (id: string, summary: string, note: string, waitingOn: string[], conformance = false): Job => ({
            id,
            kind: conformance ? "conformance" : "regenerate",
            summary,
            module: tip.moduleName,
            note: held ? `${LOOKED_AHEAD_NOTE} ${note}` : note,
            ...(held ? { lookedAhead: true as const } : {}),
            ...(state.model !== undefined ? { model: state.model } : {}),
            status: "queued",
            sequence: sequence--,
            queuedAt: now,
            startedAt: now,
            waitingOn,
            tail: "",
            activity: [],
            usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0 },
            agents: [],
            transcript: [],
          });
          // Waiting for the module below it: not planned yet, but in the queue all the same - behind what it waits for.
          if (state.running === undefined && state.waitsFor !== undefined) {
            const behind = lastOf.get(state.waitsFor);
            const id = `planned-${tip.moduleName}-waiting`;
            lastOf.set(tip.moduleName, id);
            return [
              row(
                id,
                `${basename(tip.plainFile)} - waits for ${state.waitsFor}`,
                `Not planned yet: its work is planned into pulses once ${state.waitsFor} is built - the code it is built on.`,
                behind !== undefined ? [behind] : [],
              ),
            ];
          }
          const moduleFile = slashed(relative(projectDirOf(tip.plainFile), tip.plainFile)) || basename(tip.plainFile);
          return status.planned.map((job, index): Job => {
            const plannedJob = jobs[index];
            const planned = row(
              `planned-${tip.moduleName}-${index + 1}`,
              `${basename(tip.plainFile)} ${job.track === "conformance" ? "conformance: " : ""}${job.title}`,
              job.afterCode === true
                ? `Not planned yet: the conformance tests${job.specs !== undefined && job.specs.length > 0 ? ` of ${job.specs.join(", ")}` : ""} are planned into pulses once the module's code is built.`
                : job.planning === true
                  ? `Being planned into pulses now: ${job.title}. The first starts as soon as the plan is made.`
                  : `Planned, not started: ${casesText(job.cases)}. It is planned again whenever the memento changes or a pulse before it ends.`,
              before !== undefined ? [before] : [],
              job.track === "conformance",
            );
            if (job.planning === true) {
              planned.planning = { since: state.planningSince ?? preparing.get(tip.moduleName)?.since ?? now };
            } else {
              planned.pulse = next += 1;
              if (job.afterCode === true && job.specs !== undefined && job.specs.length > 0) {
                planned.cases = {
                  add: job.specs.map((spec) => {
                    const colon = spec.indexOf(":");
                    return colon === -1 ? { module: tip.moduleName, funcId: spec } : { module: spec.slice(0, colon), funcId: spec.slice(colon + 1) };
                  }),
                  patch: [],
                  again: [],
                  delete: [],
                };
              } else {
                const cases = pulseCases(job.cases, tip.moduleName);
                planned.cases = cases;
                const specCount = cases.add.length + cases.patch.length + cases.again.length + cases.delete.length;
                if (specCount === 0 && plannedJob !== undefined) {
                  const shown = changeDiffInFiles(agentChanges(plannedJob.step.changes, plannedJob.track), moduleFile, (diff) =>
                    whereInFiles(diff, state.chain),
                  );
                  planned.diff = shown.diff;
                  planned.diffWhere = shown.where;
                }
              }
            }
            before = planned.id;
            lastOf.set(tip.moduleName, planned.id);
            return planned;
          });
        }),
      ];
    },
    mapPlan(files: string[]): MapPlan {
      return {
        files,
        codebases: order.map((key): MapCodebase => {
          const state = modules.get(key)!;
          const tip = tipEntry(state);
          const { jobs, ahead } = describe(state);
          const running = state.running;
          let next = running?.number ?? state.pulses ?? 0;
          const pulses: MapPulse[] = [
            ...(running !== undefined
              ? [
                  {
                    number: running.number,
                    title: running.planned.title,
                    track: running.planned.track,
                    running: true,
                    rowId: running.jobId,
                    before: serializeTree(running.from),
                    after: serializeTree(running.after),
                  },
                ]
              : []),
            ...jobs.flatMap((job, index): MapPulse[] => {
              const rowId = `planned-${tip.moduleName}-${index + 1}`;
              // The conformance tests that follow the code still to build: numbered among the rest, their functional specs by name.
              const following = ahead[index];
              if (following !== undefined)
                return [
                  { number: (next += 1), title: following.title, track: "conformance", running: false, rowId, before: "", after: "", specs: following.specs },
                ];
              return job === undefined
                ? []
                : [{ number: (next += 1), title: job.title, track: job.track, running: false, rowId, before: job.step.before, after: job.step.after }];
            }),
          ];
          const gaveUp = running === undefined && state.why === NO_PLAN ? { why: NO_PLAN } : undefined;
          const stuck =
            running === undefined && state.halted !== undefined
              ? {
                  why: state.halted.why,
                  ...(state.halted.pulse !== undefined ? { pulse: state.halted.pulse } : {}),
                  ...(state.halted.cause !== undefined ? { cause: state.halted.cause } : {}),
                }
              : gaveUp;
          return {
            module: tip.moduleName,
            plainFile: tip.plainFile,
            buildDir: tip.buildDir,
            pulses,
            conformance: testedFuncIds(state.seen?.tree).length > 0,
            ...(state.planning !== undefined ? { planning: state.planning } : {}),
            ...(running === undefined && state.waitsFor !== undefined ? { waitsFor: state.waitsFor } : {}),
            ...(running === undefined && state.why !== undefined ? { why: state.why } : {}),
            ...(stuck !== undefined ? { stuck } : {}),
          };
        }),
      };
    },
  };
}
