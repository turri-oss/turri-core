import { followLastModule, newlyBased, readRecord, codeTree } from "../codebase/index.ts";
import { reportActivity } from "../context/index.ts";
import { record, firstLine } from "../ledger/index.ts";
import type { MarshalledPlainSource } from "../plain/index.ts";
import { serializeTree, pureRenames, makeRenames, renameText, codeWork } from "../plan/index.ts";
import { projectRootOf } from "../project/index.ts";
import type { MementoSnapshot } from "../regenerate/index.ts";
import { chainMemento, futureDoesNotParse, mementoToTheEnd, oldCodebases, OLD_RECORDS_WHY } from "./loop-chain.ts";
import { UP_TO_DATE, LOOK_AGAIN, SCRIPT_BEING_WRITTEN, NO_PLAN } from "./loop-describe.ts";
import {
  type LoopOptions,
  type ModuleState,
  tipEntry,
  keyOf,
  codeKeyOf,
  hashResources,
  scriptsKey,
  testsDirOf,
  builtOf,
  conformanceKey,
  testedOf,
  awaitsScript,
  lacksOwnScript,
} from "./loop-state.ts";
import { workOf, conformanceWanted, gapOf } from "./loop-conformance.ts";
import { reconcileRunning, planIdle, waitingOn } from "./loop-planning.ts";
import type { pulseStarter } from "./loop-jobs.ts";

function readMemento(state: ModuleState): MementoSnapshot | undefined {
  let memento: MementoSnapshot;
  try {
    memento = chainMemento(state.chain);
  } catch (error) {
    state.why = `its memento does not parse: ${error instanceof Error ? error.message : String(error)}`;
    // Not planned from a memento that does not parse: what it waited for, and the plan, were the memento's before.
    state.waitsFor = undefined;
    if (state.running === undefined) {
      state.plan = undefined;
      state.conformancePlan = undefined;
    }
    return;
  }
  // The future its coding agents are shown, to the end of the chain: a module to be built on it that does not parse
  // holds it as its own memento would - nothing planned or started here until it parses, a running pulse left to finish.
  // Its plan is kept: the codebase's own memento did not change, and what was planned starts once the module parses.
  try {
    memento = { ...memento, ahead: mementoToTheEnd(memento) };
  } catch (error) {
    state.why = futureDoesNotParse(error instanceof Error ? error.message : String(error));
    return;
  }
  return memento;
}

function heldOrHalted(state: ModuleState, mementoKey: string): boolean {
  if (state.held !== undefined) {
    state.why = state.held.why;
    state.waitsFor = undefined;
    return true;
  }
  if (state.halted !== undefined) {
    // Held while neither the memento nor - for a pulse's halt - the testing scripts it ran have changed: a script fixed after
    // the pulse stopped for it lifts the halt, as a memento change does.
    if (state.halted.mementoKey === mementoKey && (state.halted.scripts === undefined || state.halted.scripts === scriptsKey(state))) {
      state.why = state.halted.why;
      return true;
    }
    state.halted = undefined;
  }
  return false;
}

function needsRestart(state: ModuleState): boolean {
  const tip = tipEntry(state);
  state.startOver = undefined;
  // Built when functional specs were numbered, before func-ids: nothing is built on it - its chain starts over.
  const old = oldCodebases(state.chain);
  if (old.length > 0) {
    state.startOver = { base: [], codebases: old.map((entry) => entry.moduleName), old: true };
    state.why = OLD_RECORDS_WHY(old.map((entry) => entry.moduleName));
    return true;
  }
  const fresh = newlyBased(state.chain);
  if (fresh !== undefined && fresh.rebuild.some((entry) => entry.buildDir === tip.buildDir)) {
    const codebases = fresh.rebuild.map((entry) => entry.moduleName);
    state.startOver = { base: fresh.modules, codebases };
    state.why =
      `it now builds on ${fresh.modules.join(", ")}, which its code was not built on: it is built only once ` +
      `${codebases.join(", ")} ${codebases.length === 1 ? "is" : "are"} started over - code and conformance tests taken out, kept in the history, and built again on ${fresh.modules.join(", ")}`;
    return true;
  }
  return false;
}

/** The starting tree after any pure renames, or no starting point if the rename failed. */
function afterRenames(state: ModuleState, memento: MementoSnapshot, mementoKey: string): MarshalledPlainSource | undefined {
  const tip = tipEntry(state);
  // A func-id or a scenario-id renamed, and nothing else with it: turri renames it in the records and relabels the tests
  // itself, as one unit of work - no pulse, the code untouched. Failing, it is rolled back whole, and the codebase halts
  // rather than build the functional spec anew.
  // Looked ahead, they are not made - a look ahead writes nothing - and the code is planned from as they would leave it.
  const built = readRecord(tip.buildDir);
  const renamed = built === null ? undefined : pureRenames(built, readRecord(testsDirOf(state)), memento.tree, tip.moduleName);
  if (renamed === undefined || renamed.renames.length === 0) return builtOf(state);
  if (state.lookedAhead === true) return renamed.code === null ? builtOf(state) : codeTree(renamed.code);
  const made = makeRenames({
    buildDir: tip.buildDir,
    testsDir: testsDirOf(state),
    moduleName: tip.moduleName,
    renamed,
    place: { project: projectRootOf(tip.buildDir), module: tip.moduleName },
  });
  if (!made) {
    state.halted = {
      why: `renaming ${renamed.renames.map(renameText).join(", ")} failed, and was rolled back - it is tried again once the memento changes, or the module is asked for again`,
      mementoKey,
    };
    state.why = state.halted.why;
    record({ kind: "loop.halted", why: firstLine(state.halted.why, 300), track: "code" }, { project: projectRootOf(tip.buildDir), module: tip.moduleName });
    return;
  }
  return builtOf(state);
}

function codeBuilt(state: ModuleState, memento: MementoSnapshot) {
  const tip = tipEntry(state);
  state.plan = undefined;
  // Its scenarios untested for a step of adding tests it skipped: no conformance pulse starts - it waits on that step.
  const gap = state.conformanceHalted === undefined && readRecord(tip.buildDir) !== null ? gapOf(state, memento) : undefined;
  state.why =
    state.conformanceHalted?.why ??
    (gap === undefined
      ? UP_TO_DATE
      : gap.step === "conformance testing script" && awaitsScript(state, "conformance")
        ? SCRIPT_BEING_WRITTEN("conformance testing script")
        : `waiting for its ${gap.step}: ${gap.text}`);
}

type NextPulse = { state: ModuleState; memento: MementoSnapshot; mementoKey: string; mayPlan: boolean };
type StartJob = ReturnType<typeof pulseStarter>;

async function planCode(options: LoopOptions, startJob: StartJob, { state, memento, mementoKey, mayPlan }: NextPulse, from: MarshalledPlainSource) {
  const fromKey = serializeTree(from);
  if (state.plan === undefined || state.plan.mementoKey !== mementoKey || state.plan.from !== fromKey || state.plan.jobs.length === 0) {
    if (!mayPlan) {
      state.plan = undefined;
      state.why = LOOK_AGAIN;
      return;
    }
    const { jobs, notes } = await planIdle(options, state, memento, from, "code");
    state.plan = { mementoKey, from: fromKey, jobs, notes };
    if (jobs.length === 0) {
      state.why = NO_PLAN;
      return;
    }
  }
  if (awaitsScript(state, "unit")) {
    state.why = SCRIPT_BEING_WRITTEN("unit testing script");
    return;
  }
  const lacking = lacksOwnScript(state);
  if (lacking !== undefined) {
    state.why = lacking;
    return;
  }
  state.why = undefined;
  startJob(state, memento, from, state.plan.jobs[0]!);
}

async function planConformance(options: LoopOptions, startJob: StartJob, { state, memento, mementoKey, mayPlan }: NextPulse) {
  if (!conformanceWanted(state, memento) || state.conformanceHalted !== undefined) return codeBuilt(state, memento);
  const tested = testedOf(state);
  if (workOf("conformance", tested, state, memento).length === 0) {
    state.conformancePlan = undefined;
    return codeBuilt(state, memento);
  }
  const testedKey = serializeTree(tested);
  const existing = state.conformancePlan;
  // Made again when the memento, the tests or the code it was planned against moved: what the tests are written for
  // follows the code, and a plan made before a code pulse landed would test it as it was.
  if (
    existing === undefined ||
    existing.mementoKey !== mementoKey ||
    existing.from !== testedKey ||
    existing.codeKey !== codeKeyOf(state) ||
    existing.jobs.length === 0
  ) {
    if (!mayPlan) {
      state.conformancePlan = undefined;
      state.why = LOOK_AGAIN;
      return;
    }
    state.conformancePlan = {
      mementoKey,
      from: testedKey,
      codeKey: codeKeyOf(state),
      jobs: (await planIdle(options, state, memento, tested, "conformance")).jobs,
    };
  }
  const next = state.conformancePlan!.jobs[0];
  if (next === undefined) return codeBuilt(state, memento);
  state.why = undefined;
  startJob(state, memento, tested, next);
}

/** Decide the next pulse for one codebase under its pinned config. */
export function moduleLook(options: LoopOptions, modules: ReadonlyMap<string, ModuleState>, planningAhead: ReadonlySet<ModuleState>, startJob: StartJob) {
  return async (state: ModuleState, looking: ReadonlySet<ModuleState>) => {
    const tip = tipEntry(state);
    const memento = readMemento(state);
    if (memento === undefined) return;
    const mementoKey = keyOf(memento);
    state.seen = memento;

    if (state.running !== undefined) return reconcileRunning(options, state, state.running, memento, mementoKey);
    // Built in one folder, its records follow the chain's last module: nothing is regenerated for a module put on top.
    const moved = followLastModule(state.chain);
    if (moved !== undefined)
      reportActivity(`  ${tip.moduleName}: the last module of the chain now, not ${moved.from} - the records say so, nothing regenerated for it`);
    hashResources(state, memento);
    if (heldOrHalted(state, mementoKey) || needsRestart(state)) return;
    const below = waitingOn(state, modules, looking);
    state.waitsFor = below?.module;
    if (below !== undefined) {
      state.why = below.why;
      return;
    }
    const from = afterRenames(state, memento, mementoKey);
    if (from === undefined) return;
    // The module's code first, every job of it; then its conformance tests - once, for the module as built, with one
    // conformance agent and one run of the whole suite - and only then is anything built on it (waitingOn).
    const codeLeft = codeWork(from, memento.tree).length > 0;
    // Held for a look ahead, a codebase is planned by a look ahead alone: a plan that no longer fits is dropped, not made again.
    const mayPlan = state.lookedAhead !== true || planningAhead.has(state);
    if (
      state.conformanceHalted !== undefined &&
      (state.conformanceHalted.key !== conformanceKey(state) || state.conformanceHalted.scripts !== scriptsKey(state))
    )
      state.conformanceHalted = undefined;
    const next = { state, memento, mementoKey, mayPlan };
    return codeLeft ? planCode(options, startJob, next, from) : planConformance(options, startJob, next);
  };
}
